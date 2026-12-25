import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import { ToolRateLimited } from "@isagentready/tools/errors";
import { spendToolQuota } from "@isagentready/tools/quota";
import type { ToolRunOutcome, ToolRunRequest } from "@isagentready/tools/wire";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { consume, refund, ScanQuota } from "../src/scans/quota.ts";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import * as TestClock from "effect/testing/TestClock";
import { releaseWhenGone, ToolRunLeases } from "../src/tools/lease.ts";
import {
  ToolRunDeadlineExceeded,
  ToolRunnerCrashed,
  ToolRunnerUnavailable,
  type ToolRunnerError,
} from "../src/tools/errors.ts";
import {
  bucketLimit,
  refundToolUnits,
  ToolQuotaLimits,
  toolQuotaOnCounters,
} from "../src/tools/quota.ts";
import {
  llmsDraft,
  pasteRun,
  robotsFetch,
  robotsPaste,
  structuredDataFetch,
  structuredDataPaste,
  ToolRunnerGateway,
} from "../src/tools/run.ts";
import {
  makeMemoryToolRunLeases,
  makeRecorder,
  memoryQuota,
  memoryStore,
  memoryToolRunLeases,
  nextTurn,
  unitsTaken,
} from "./support/harness.ts";

const caller = { sessionId: "s1", clientIp: "198.51.100.9" };
const stats = { run_ms: 5, rss_bytes: 1, heap_used_bytes: 1 };

const robotsResult = {
  target: {
    url: "https://example.com/",
    origin: "https://example.com",
    host: "example.com",
    domain: "example.com",
    path: null,
  },
  found: true,
  path: "/",
  verdicts: [],
};

/** A gateway that records each request and answers with `answer`. */
const gateway = (
  calls: Ref.Ref<ReadonlyArray<ToolRunRequest>>,
  answer: Effect.Effect<ToolRunOutcome, ToolRunnerError>,
  // The host of the container, which frees the lease after the destroy.
  onAnswer: (address: string, leaseId: string) => Effect.Effect<void> = () => Effect.void,
) =>
  Layer.succeed(ToolRunnerGateway, {
    run: (request, leaseId) =>
      Effect.andThen(
        Ref.update(calls, (all) => [...all, request]),
        Effect.tap(answer, () => onAnswer(request.caller.clientIp, leaseId)),
      ),
  });

const setup = Effect.gen(function* () {
  const recorder = yield* makeRecorder;
  const quota = yield* memoryQuota(recorder);
  const calls = yield* Ref.make<ReadonlyArray<ToolRunRequest>>([]);
  const services = Layer.mergeAll(
    Layer.succeed(ScanQuota, quota),
    SecureRandom.layerWebCrypto,
    Layer.succeed(ApiRateLimit, { allow: () => Effect.succeed(true) }),
    memoryToolRunLeases,
  );
  return { recorder, calls, services };
});

describe("toolQuotaOnCounters", () => {
  it.effect("spends the session bucket, then the IP bucket, each hour", () =>
    Effect.gen(function* () {
      const { recorder, services } = yield* setup;
      const spend = (requestId: string) =>
        spendToolQuota("fetch", caller).pipe(
          Effect.provide(toolQuotaOnCounters(requestId).pipe(Layer.provide(services))),
        );
      for (let index = 0; index < 30; index += 1) {
        yield* spend(`r${index}`);
      }
      expect(yield* Effect.flip(spend("r30"))).toEqual(
        new ToolRateLimited({ retryAfterSeconds: 3_600 }),
      );
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(30);
      expect(unitsTaken(recorder, "tools:198.51.100.9")).toBe(30);
    }),
  );

  it.effect("keeps the session unit when the IP bucket refuses, as Hammer did", () =>
    Effect.gen(function* () {
      const { recorder, services } = yield* setup;
      const other = (sessionId: string, requestId: string) =>
        spendToolQuota("paste", { sessionId, clientIp: caller.clientIp }).pipe(
          Effect.provide(toolQuotaOnCounters(requestId).pipe(Layer.provide(services))),
        );
      for (let index = 0; index < 600; index += 1) {
        yield* other(`session-${index % 10}`, `r${index}`);
      }
      yield* Effect.flip(other("late", "r600"));
      expect(unitsTaken(recorder, "tool_pastes_session:late")).toBe(1);
      expect(unitsTaken(recorder, "tool_pastes:198.51.100.9")).toBe(600);
    }),
  );

  it.effect("gives the units of a request back on a refund", () =>
    Effect.gen(function* () {
      const { recorder, services } = yield* setup;
      yield* spendToolQuota("fetch", caller).pipe(
        Effect.provide(toolQuotaOnCounters("a").pipe(Layer.provide(services))),
      );
      yield* refundToolUnits("fetch", caller, "a").pipe(Effect.provide(services));
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(0);
      expect(unitsTaken(recorder, "tools:198.51.100.9")).toBe(0);
    }),
  );

  it.effect("two requests at the same moment never both take the last unit", () =>
    Effect.gen(function* () {
      const { services } = yield* setup;
      const spend = (requestId: string) =>
        spendToolQuota("fetch", { sessionId: null, clientIp: "203.0.113.1" }).pipe(
          Effect.provide(toolQuotaOnCounters(requestId).pipe(Layer.provide(services))),
          Effect.result,
        );
      for (let index = 0; index < 119; index += 1) {
        yield* spend(`warm-${index}`);
      }
      const results = yield* Effect.all([spend("x"), spend("y")], { concurrency: "unbounded" });
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
    }),
  );

  it.effect("the concurrency test fails for counters without a lock", () =>
    Effect.gen(function* () {
      const entries = new Map<string, Map<string, unknown>>();
      const store = (key: string) => {
        const map = entries.get(key) ?? new Map<string, unknown>();
        entries.set(key, map);
        return memoryStore(map);
      };
      const unlocked = ScanQuota.of({
        consume: (bucket, request) =>
          consume(store(bucket.key), { ...request, limit: bucket.limit, now: 0 }),
        refund: (key, requestId) => refund(store(key), requestId),
        refundOnce: (key, requestId) => refund(store(key), requestId),
      });
      const spend = (requestId: string) =>
        spendToolQuota("fetch", { sessionId: null, clientIp: "203.0.113.2" }).pipe(
          Effect.provide(toolQuotaOnCounters(requestId)),
          Effect.provideService(ScanQuota, unlocked),
          Effect.result,
        );
      for (let index = 0; index < 119; index += 1) {
        yield* spend(`warm-${index}`);
      }
      const results = yield* Effect.all([spend("x"), spend("y")], { concurrency: "unbounded" });
      // Without the lock of the Durable Object, both read 119 and both pass.
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(2);
    }),
  );
});

describe("ToolQuotaLimits", () => {
  it("gives each bucket key the limit of its action and kind", () => {
    const limits = { fetch: { perSession: 1, perIp: 2 }, paste: { perSession: 3, perIp: 4 } };
    const bucket = (key: string) => ({ key, limit: 99, windowMillis: 3_600_000 });
    expect(bucketLimit(bucket("tools:1.2.3.4"), limits)).toBe(2);
    expect(bucketLimit(bucket("tools_session:s"), limits)).toBe(1);
    expect(bucketLimit(bucket("tool_pastes:1.2.3.4"), limits)).toBe(4);
    expect(bucketLimit(bucket("tool_pastes_session:s"), limits)).toBe(3);
    expect(bucketLimit(bucket("other:x"), limits)).toBe(99);
  });

  it.effect("lowers a limit when the Worker sets it", () =>
    Effect.gen(function* () {
      const { services } = yield* setup;
      const spend = (requestId: string) =>
        spendToolQuota("fetch", { sessionId: null, clientIp: "203.0.113.3" }).pipe(
          Effect.provide(toolQuotaOnCounters(requestId).pipe(Layer.provide(services))),
          Effect.provideService(ToolQuotaLimits, {
            fetch: { perSession: 30, perIp: 2 },
            paste: { perSession: 120, perIp: 600 },
          }),
          Effect.result,
        );
      const results = [yield* spend("a"), yield* spend("b"), yield* spend("c")];
      expect(Arr.map(results, (result) => result._tag)).toEqual(["Success", "Success", "Failure"]);
    }),
  );
});

describe("fetch runs", () => {
  it.effect("refuses an invalid target before the quota and the runner", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const reply = yield* robotsFetch(caller, { url: "localhost", path: null }).pipe(
        Effect.provide(Layer.merge(services, gateway(calls, Effect.die("not called")))),
      );
      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "InvalidTarget" } });
      expect(yield* Ref.get(calls)).toEqual([]);
      expect(unitsTaken(recorder, "tools:198.51.100.9")).toBe(0);
    }),
  );

  it.effect("spends one unit and sends the run to the container", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const reply = yield* robotsFetch(caller, { url: "example.com", path: "/a" }).pipe(
        Effect.provide(
          Layer.merge(
            services,
            gateway(calls, Effect.succeed({ _tag: "Robots", result: robotsResult, stats })),
          ),
        ),
      );
      expect(reply).toEqual({ _tag: "Completed", result: robotsResult });
      expect(yield* Ref.get(calls)).toEqual([
        { _tag: "RobotsFetch", caller, url: "example.com", path: "/a" },
      ]);
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(1);
    }),
  );

  it.effect("gives the unit back when no runner is ready, and says the tools are busy", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const reply = yield* llmsDraft(caller, { url: "example.com", pagesLabel: "Pages" }).pipe(
        Effect.provide(
          Layer.merge(
            services,
            gateway(calls, Effect.fail(new ToolRunnerUnavailable({ reason: "provisioning" }))),
          ),
        ),
      );
      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(0);
      expect(unitsTaken(recorder, "tools:198.51.100.9")).toBe(0);
    }),
  );

  it.effect("keeps the unit after the deadline: the site may have seen requests", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const reply = yield* structuredDataFetch(caller, { url: "example.com" }).pipe(
        Effect.provide(
          Layer.merge(
            services,
            gateway(calls, Effect.fail(new ToolRunDeadlineExceeded({ deadlineMs: 40_000 }))),
          ),
        ),
      );
      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "ToolTimeout" } });
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(1);
    }),
  );

  it.effect("passes a failure of the site through", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const reply = yield* structuredDataFetch(caller, { url: "example.com" }).pipe(
        Effect.provide(
          Layer.merge(
            services,
            gateway(calls, Effect.succeed({ _tag: "Failed", failure: { _tag: "NotHtml" }, stats })),
          ),
        ),
      );
      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "NotHtml" } });
    }),
  );

  it.effect("does not start a run over the quota", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const layer = Layer.merge(
        services,
        gateway(calls, Effect.succeed({ _tag: "Robots", result: robotsResult, stats })),
      );
      for (let index = 0; index < 30; index += 1) {
        yield* robotsFetch(caller, { url: "example.com", path: null }).pipe(Effect.provide(layer));
      }
      const reply = yield* robotsFetch(caller, { url: "example.com", path: null }).pipe(
        Effect.provide(layer),
      );
      expect(reply).toEqual({
        _tag: "Failed",
        failure: { _tag: "ToolRateLimited", retryAfterSeconds: 3_600 },
      });
      expect(yield* Ref.get(calls)).toHaveLength(30);
    }),
  );
});

describe("paste runs", () => {
  it.effect("evaluate in the Worker and spend one paste unit", () =>
    Effect.gen(function* () {
      const { recorder, services } = yield* setup;
      const reply = yield* robotsPaste(caller, {
        body: "User-agent: GPTBot\nDisallow: /",
        path: "/x",
      }).pipe(Effect.provide(services));
      expect(reply._tag).toBe("Completed");
      expect(unitsTaken(recorder, "tool_pastes_session:s1")).toBe(1);
      expect(unitsTaken(recorder, "tools_session:s1")).toBe(0);
    }),
  );

  it.effect("refuse empty and oversized input before the quota", () =>
    Effect.gen(function* () {
      const { recorder, services } = yield* setup;
      expect(
        yield* structuredDataPaste(caller, { body: "  \n" }).pipe(Effect.provide(services)),
      ).toEqual({ _tag: "Failed", failure: { _tag: "EmptyInput" } });
      expect(
        yield* robotsPaste(caller, { body: Str.repeat("a", 64 * 1024 + 1), path: null }).pipe(
          Effect.provide(services),
        ),
      ).toEqual({ _tag: "Failed", failure: { _tag: "InputTooLarge", maxBytes: 65_536 } });
      expect(unitsTaken(recorder, "tool_pastes:198.51.100.9")).toBe(0);
    }),
  );
});

describe("review findings", () => {
  /** A burst limit that refuses each call. */
  const closedBurst = Layer.succeed(ApiRateLimit, { allow: () => Effect.succeed(false) });
  const openBurst = Layer.succeed(ApiRateLimit, { allow: () => Effect.succeed(true) });

  it.effect("B3: a paste and an invalid target do not depend on the burst limit", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const layer = Layer.mergeAll(
        services,
        closedBurst,
        memoryToolRunLeases,
        gateway(calls, Effect.die("not called")),
      );
      const pasted = yield* robotsPaste(caller, {
        body: "User-agent: *\nAllow: /",
        path: null,
      }).pipe(Effect.provide(layer));
      expect(pasted._tag).toBe("Completed");
      const invalid = yield* robotsFetch(caller, { url: "localhost", path: null }).pipe(
        Effect.provide(layer),
      );
      expect(invalid).toEqual({ _tag: "Failed", failure: { _tag: "InvalidTarget" } });
    }),
  );

  it.effect("B3: a fetch over the burst limit spends no unit and starts no run", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const reply = yield* structuredDataFetch(caller, { url: "example.com" }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            closedBurst,
            memoryToolRunLeases,
            gateway(calls, Effect.die("not called")),
          ),
        ),
      );
      expect(reply).toEqual({
        _tag: "Failed",
        failure: { _tag: "ToolRateLimited", retryAfterSeconds: 60 },
      });
      expect(yield* Ref.get(calls)).toEqual([]);
      expect(unitsTaken(recorder, "tools:198.51.100.9")).toBe(0);
    }),
  );

  it.effect("B4: a crash of the runner reads as a failed request, not as the site", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const reply = yield* llmsDraft(caller, { url: "example.com", pagesLabel: "Pages" }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            openBurst,
            memoryToolRunLeases,
            gateway(calls, Effect.fail(new ToolRunnerCrashed({ reason: "exit" }))),
          ),
        ),
      );
      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "RunFailed" } });
    }),
  );

  it.effect("S2: one address runs one fetch at a time; the others wait for no instance", () =>
    Effect.gen(function* () {
      const { recorder, calls, services } = yield* setup;
      const release = yield* Deferred.make<void>();
      // One lease store for all runs of the test, as one Durable Object per address.
      const leases = yield* makeMemoryToolRunLeases;
      const layer = Layer.mergeAll(
        services,
        openBurst,
        Layer.succeed(ToolRunLeases, leases),
        gateway(
          calls,
          Effect.as(Deferred.await(release), {
            _tag: "Robots" as const,
            result: robotsResult,
            stats,
          }),
          leases.release,
        ),
      );
      const run = (clientIp: string) =>
        robotsFetch({ sessionId: null, clientIp }, { url: "example.com", path: null }).pipe(
          Effect.provide(layer),
        );
      const first = yield* Effect.forkChild(run("203.0.113.40"));
      // Wait until the first run reaches the runner: it holds the lease from then on.
      while ((yield* Ref.get(calls)).length === 0) {
        yield* nextTurn;
      }
      const second = yield* run("203.0.113.40");
      expect(second).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });
      // The refused run spent no unit: only the first run counts.
      expect(unitsTaken(recorder, "tools:203.0.113.40")).toBe(1);
      const other = yield* Effect.forkChild(run("203.0.113.41"));
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(first))._tag).toBe("Completed");
      expect((yield* Fiber.join(other))._tag).toBe("Completed");
      // The lease ends with the run.
      expect((yield* run("203.0.113.40"))._tag).toBe("Completed");
      expect(yield* Ref.get(calls)).toHaveLength(3);
    }),
  );

  it.effect("S2: a next run of the address waits until the container of the last run is gone", () =>
    Effect.gen(function* () {
      const { calls, recorder, services } = yield* setup;
      const leases = yield* makeMemoryToolRunLeases;
      const lastLease = yield* Ref.make("");
      const layer = Layer.mergeAll(
        services,
        openBurst,
        Layer.succeed(ToolRunLeases, leases),
        gateway(
          calls,
          Effect.succeed({ _tag: "Robots", result: robotsResult, stats }),
          // The container still runs after the answer.
          (_address, leaseId) => Ref.set(lastLease, leaseId),
        ),
      );
      const address = "203.0.113.42";
      const run = robotsFetch(
        { sessionId: null, clientIp: address },
        { url: "example.com", path: null },
      ).pipe(Effect.provide(layer));
      expect((yield* run)._tag).toBe("Completed");

      const next = yield* Effect.forkChild(run);
      yield* TestClock.adjust("2 seconds");
      expect(next.pollUnsafe()).toBeUndefined();
      expect(yield* Ref.get(calls)).toHaveLength(1);
      yield* leases.release(address, yield* Ref.get(lastLease));
      yield* TestClock.adjust("250 millis");
      expect((yield* Fiber.join(next))._tag).toBe("Completed");
      expect(yield* Ref.get(calls)).toHaveLength(2);

      // A container that does not end gives "busy" after about 6 seconds, without a unit.
      const refused = yield* Effect.forkChild(run);
      yield* TestClock.adjust("7 seconds");
      expect(yield* Fiber.join(refused)).toEqual({
        _tag: "Failed",
        failure: { _tag: "ToolsBusy" },
      });
      expect(unitsTaken(recorder, `tools:${address}`)).toBe(2);

      // The lease of a host that stopped ends by its time limit.
      yield* TestClock.adjust("40 seconds");
      expect((yield* run)._tag).toBe("Completed");
    }),
  );

  it.effect("S2: a failed lease call keeps the answer, and the lease stays with the host", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const leases = yield* makeMemoryToolRunLeases;
      const address = "203.0.113.43";
      const run = (answer: Effect.Effect<ToolRunOutcome, ToolRunnerError>) =>
        robotsFetch(
          { sessionId: null, clientIp: address },
          { url: "example.com", path: null },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              services,
              openBurst,
              Layer.succeed(ToolRunLeases, {
                acquire: leases.acquire,
                end: () => Effect.die("no connection"),
                release: () => Effect.die("no connection"),
              }),
              gateway(calls, answer),
            ),
          ),
        );
      const outcome = { _tag: "Robots" as const, result: robotsResult, stats };
      expect((yield* run(Effect.succeed(outcome)))._tag).toBe("Completed");
      // The container can still run, so the address does not get a second one.
      expect(yield* leases.acquire(address, "next")).toBe("held");
      yield* TestClock.adjust("70 seconds");
      expect(yield* run(Effect.fail(new ToolRunnerCrashed({ reason: "exit" })))).toEqual({
        _tag: "Failed",
        failure: { _tag: "RunFailed" },
      });
    }),
  );

  it.effect(
    "F08: a quota defect on fetch answers ToolsBusy, releases the lease, and hides the error text",
    () =>
      Effect.gen(function* () {
        const { calls, services } = yield* setup;
        const leases = yield* makeMemoryToolRunLeases;
        const secretMessage =
          "quota counter failed at https://internal.example/do?token=secret-value";
        const failingQuota = Layer.succeed(ScanQuota, {
          consume: () =>
            Effect.die(new DatabaseError({ operation: "quota.consume", message: secretMessage })),
          refund: () => Effect.void,
          refundOnce: () => Effect.void,
        });
        const lines: Array<string> = [];
        const capture = Logger.layer([
          Logger.map(Logger.formatJson, (line) => {
            lines.push(line);
          }),
        ]);
        const address = "203.0.113.44";
        const targetCaller = { sessionId: "s-f08", clientIp: address };
        const failingLayer = Layer.mergeAll(
          services,
          failingQuota,
          Layer.succeed(ToolRunLeases, leases),
          gateway(calls, Effect.die("not called")),
          capture,
        );

        const first = yield* robotsFetch(targetCaller, { url: "example.com", path: null }).pipe(
          Effect.provide(failingLayer),
        );
        expect(first).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });
        expect(yield* Ref.get(calls)).toEqual([]);
        const log = Arr.join(lines, "\n");
        expect(log).toContain("Tools quota failed");
        expect(log).toContain("@isagentready/db/DatabaseError");
        expect(log).not.toContain("secret-value");

        const workingLayer = Layer.mergeAll(
          services,
          Layer.succeed(ToolRunLeases, leases),
          gateway(
            calls,
            Effect.succeed({ _tag: "Robots" as const, result: robotsResult, stats }),
            leases.release,
          ),
        );
        const second = yield* robotsFetch(targetCaller, { url: "example.com", path: null }).pipe(
          Effect.provide(workingLayer),
        );
        expect(second).toEqual({ _tag: "Completed", result: robotsResult });
        expect(yield* Ref.get(calls)).toHaveLength(1);
      }),
  );

  it.effect("F08: a quota defect on paste answers ToolsBusy and hides the error text", () =>
    Effect.gen(function* () {
      const { services } = yield* setup;
      const secretMessage =
        "quota counter failed at https://internal.example/do?token=secret-value";
      const failingQuota = Layer.succeed(ScanQuota, {
        consume: () =>
          Effect.die(new DatabaseError({ operation: "quota.consume", message: secretMessage })),
        refund: () => Effect.void,
        refundOnce: () => Effect.void,
      });
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);

      const reply = yield* robotsPaste(caller, {
        body: "User-agent: GPTBot\nDisallow: /",
        path: "/x",
      }).pipe(Effect.provide(Layer.mergeAll(services, failingQuota, capture)));

      expect(reply).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });
      const log = Arr.join(lines, "\n");
      expect(log).toContain("Tools quota failed");
      expect(log).toContain("@isagentready/db/DatabaseError");
      expect(log).not.toContain("secret-value");
    }),
  );

  it.effect("F08: a defect inside a paste tool after spending quota is not ToolsBusy", () =>
    Effect.gen(function* () {
      const { services } = yield* setup;
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);
      const bug = new Error("parser bug");
      const exit = yield* Effect.exit(
        pasteRun(Effect.andThen(spendToolQuota("paste", caller), Effect.die(bug))).pipe(
          Effect.provide(Layer.mergeAll(services, capture)),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        expect(Cause.squash(exit.cause)).toBe(bug);
      }
      expect(Arr.join(lines, "\n")).not.toContain("Tools quota failed");
    }),
  );

  it.effect("F08: a failing quota refund keeps ToolsBusy and hides the error text", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const secretMessage = "quota refund failed at https://internal.example/do?token=secret-value";
      const failingRefundQuota = Layer.succeed(ScanQuota, {
        consume: () => Effect.succeed({ _tag: "Allowed" as const }),
        refund: () =>
          Effect.die(new DatabaseError({ operation: "quota.refund", message: secretMessage })),
        refundOnce: () => Effect.void,
      });
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);

      const unavailableReply = yield* llmsDraft(caller, {
        url: "example.com",
        pagesLabel: "Pages",
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            failingRefundQuota,
            gateway(calls, Effect.fail(new ToolRunnerUnavailable({ reason: "provisioning" }))),
            capture,
          ),
        ),
      );
      expect(unavailableReply).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });

      const busyReply = yield* robotsFetch(caller, { url: "example.com", path: null }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            failingRefundQuota,
            gateway(calls, Effect.succeed({ _tag: "Busy" as const, stats })),
            capture,
          ),
        ),
      );
      expect(busyReply).toEqual({ _tag: "Failed", failure: { _tag: "ToolsBusy" } });

      const log = Arr.join(lines, "\n");
      expect(log).toContain("Tools quota refund failed");
      expect(log).toContain("@isagentready/db/DatabaseError");
      expect(log).not.toContain("secret-value");
    }),
  );

  it.effect("F08: an interrupt in quota consume propagates without logging", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const leases = yield* makeMemoryToolRunLeases;
      const interruptingQuota = Layer.succeed(ScanQuota, {
        consume: () => Effect.interrupt,
        refund: () => Effect.void,
        refundOnce: () => Effect.void,
      });
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);
      const address = "203.0.113.45";
      const targetCaller = { sessionId: "s-f08-int", clientIp: address };

      const fetchExit = yield* Effect.exit(
        robotsFetch(targetCaller, { url: "example.com", path: null }).pipe(
          Effect.provide(
            Layer.mergeAll(
              services,
              interruptingQuota,
              Layer.succeed(ToolRunLeases, leases),
              gateway(calls, Effect.die("not called")),
              capture,
            ),
          ),
        ),
      );
      expect(Exit.isFailure(fetchExit)).toBe(true);
      if (Exit.isFailure(fetchExit)) {
        expect(Cause.hasInterruptsOnly(fetchExit.cause)).toBe(true);
      }

      const pasteExit = yield* Effect.exit(
        robotsPaste(targetCaller, {
          body: "User-agent: GPTBot\nDisallow: /",
          path: "/x",
        }).pipe(Effect.provide(Layer.mergeAll(services, interruptingQuota, capture))),
      );
      expect(Exit.isFailure(pasteExit)).toBe(true);
      if (Exit.isFailure(pasteExit)) {
        expect(Cause.hasInterruptsOnly(pasteExit.cause)).toBe(true);
      }
      expect(lines).toEqual([]);

      const after = yield* robotsFetch(targetCaller, { url: "example.com", path: null }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            Layer.succeed(ToolRunLeases, leases),
            gateway(
              calls,
              Effect.succeed({ _tag: "Robots" as const, result: robotsResult, stats }),
              leases.release,
            ),
          ),
        ),
      );
      expect(after).toEqual({ _tag: "Completed", result: robotsResult });
    }),
  );

  it.effect("logs only defectLogFields without raw crash reason when tool runner crashes", () =>
    Effect.gen(function* () {
      const { calls, services } = yield* setup;
      const secretReason = "container stderr: https://internal.example/?token=secret-crash-token";
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);
      const outcome = yield* robotsFetch(caller, { url: "example.com", path: null }).pipe(
        Effect.provide(
          Layer.mergeAll(
            services,
            gateway(calls, Effect.fail(new ToolRunnerCrashed({ reason: secretReason }))),
            capture,
          ),
        ),
      );
      expect(outcome).toEqual({ _tag: "Failed", failure: { _tag: "RunFailed" } });
      const joined = Arr.join(lines, "\n");
      expect(joined).toContain("Tool run crashed");
      expect(joined).toContain("@isagentready/api/ToolRunnerCrashed");
      expect(joined).not.toContain(secretReason);
      expect(joined).not.toContain("secret-crash-token");
    }),
  );
});

describe("releaseWhenGone", () => {
  /** The number of releases and destroy checks for a container that is gone at check `goneAt`. */
  const counted = (goneAt: number, failures: number) =>
    Effect.gen(function* () {
      let checks = 0;
      let releases = 0;
      const fiber = yield* Effect.forkChild(
        releaseWhenGone(
          Effect.sync(() => {
            checks += 1;
            return checks >= goneAt;
          }),
          Effect.suspend(() => {
            releases += 1;
            return releases <= failures ? Effect.die("no connection") : Effect.void;
          }),
        ),
      );
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(fiber);
      return { checks, releases };
    });

  it.effect("frees the lease only when the container is gone", () =>
    Effect.gen(function* () {
      expect(yield* counted(1, 0)).toEqual({ checks: 1, releases: 1 });
      expect(yield* counted(2, 0)).toEqual({ checks: 2, releases: 1 });
      expect(yield* counted(9, 0)).toEqual({ checks: 2, releases: 0 });
    }),
  );

  it.effect("releases again after a failure", () =>
    Effect.gen(function* () {
      expect(yield* counted(1, 1)).toEqual({ checks: 1, releases: 2 });
      expect(yield* counted(1, 99)).toEqual({ checks: 1, releases: 5 });
    }),
  );
});
