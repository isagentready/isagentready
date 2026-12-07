import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { containerShell, runningContainers } from "./support/docker.ts";
import { startGate } from "./support/gate.ts";
import { postScan, recordProgress, request, waitForResult } from "./support/scanClient.ts";

/**
 * Scan runner container resilience and failure modes in local workerd and
 * Docker: not-ready container retries, blocked container teardown, runner
 * heap limit, and checker failures. Split from `scan.test.ts` so the slow
 * deadline tests run in parallel across stack workers.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, gate };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.ensuring(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

const stringField = (body: Readonly<Record<string, unknown>>, key: string): string => {
  const value = body[key];
  expect(typeof value).toBe("string");
  return typeof value === "string" ? value : "";
};

test(
  "a container that is not ready yet delays the scan without a failure, and the step runs again",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    yield* gate.close;
    const created = yield* postScan(apiUrl, "gate.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    // The first try found no ready container. The workflow waits and tries again.
    const waiting = yield* progress.seen(
      (state) => state.phase === "starting" && state.message === "Waiting for a free scanner...",
    );
    expect(waiting.error).toBeNull();
    yield* gate.open;
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last.phase).toBe("completed");
    expect(Arr.some(progress.states, (state) => state.phase === "failed")).toBe(false);
    const result = yield* waitForResult(apiUrl, "gate.fixture.test");
    expect(result.status).toBe(200);
    expect(result.body["id"]).toBe(created.body["id"]);
  }).pipe(Effect.ensuring(Effect.flatMap(context, ({ gate }) => gate.open))),
);

test(
  "a checker that blocks past the deadline: the host destroys the container, the scan ends as a timeout, and the next scan runs on a fresh instance",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const before = yield* runningContainers;
    const created = yield* postScan(apiUrl, "block.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    // The blocked container cannot send its progress, so the test watches Docker.
    const during = yield* runningContainers.pipe(
      Effect.map((now) => Arr.filter([...now], (id) => !before.has(id))),
      Effect.filterOrFail(Arr.isReadonlyArrayNonEmpty, () => new Error("no new container")),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 120 }),
      Effect.orDie,
    );
    // The lane deploys without a Fallow Cloud key: the image has no coverage counters, and the
    // container has no key, so the runner sends nothing (docs/operations/fallow-cloud.md). Each
    // instrumented file declares `coverageData`; the beacon code alone does not.
    const coverage = yield* containerShell(
      during[0] ?? "",
      "if grep -q 'var coverageData = {' /app/*.mjs /app/*.js; then echo counters; else echo none; fi; env | grep -c '^FALLOW_' || true",
    );
    expect(Str.split(Str.trim(coverage), "\n")).toEqual(["none", "0"]);
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last).toMatchObject({
      phase: "failed",
      error: "The scan took too long and was stopped. Try again later.",
    });
    // A blocked container would spin for 10 minutes. The host destroyed it.
    const after = yield* runningContainers;
    expect(Arr.filter(during, (id) => after.has(id))).toEqual([]);

    const next = yield* postScan(apiUrl, "site-801.fixture.test");
    expect(next.status).toBe(202);
    const nextProgress = yield* recordProgress(apiUrl, stringField(next.body, "id"));
    const nextLast = yield* nextProgress.finished;
    yield* nextProgress.close;
    expect(nextLast.phase).toBe("completed");
  }),
);

test(
  "the runner container starts with its heap limit",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    // The security checker of the heap fixture fails with a defect that names
    // the heap limit of the runner process: `heap_limit_mb_<n>`.
    const created = yield* postScan(apiUrl, "heap.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    expect((yield* progress.finished).phase).toBe("completed");
    yield* progress.close;
    const result = yield* waitForResult(apiUrl, "heap.fixture.test");
    expect(result.status).toBe(200);
    const text = yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(
      result.body,
    );
    const limit = /heap_limit_mb_(\d+)/.exec(text)?.[1];
    // `--max-old-space-size=256` gives a heap limit of 256 MB plus the young
    // generation. Without the flag, V8 sizes the heap from the host memory.
    expect(Number(limit)).toBeGreaterThanOrEqual(256);
    expect(Number(limit)).toBeLessThan(320);
  }),
);

test(
  "a checker that fails makes its category unavailable: the scan completes without a score",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const created = yield* postScan(apiUrl, "broken.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    expect((yield* progress.finished).phase).toBe("completed");
    yield* progress.close;
    const result = yield* waitForResult(apiUrl, "broken.fixture.test");
    expect(result.status).toBe(200);
    const report = yield* request("GET", `${apiUrl}/api/v2/scans/broken.fixture.test/report`);
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({
      outcome: { status: "incomplete", reason: "checker_failed" },
      overall_score: null,
      letter_grade: null,
    });
    // Without an overall score, the D1 triggers keep the scan out of the ranking.
    expect(result.body).toMatchObject({
      status: "completed",
      overall_score: null,
      letter_grade: null,
    });
  }),
);
