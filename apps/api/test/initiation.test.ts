/**
 * Ports of `initiation_test.exs`, `scan_rate_limit_concurrency_test.exs`
 * and the active scan cases of `job_lifecycle_test.exs`.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError, LimitExceeded } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import {
  initiateScans,
  type InitiationSettings,
  ScanCreationFailed,
  ScanWorkflows,
  startWorkflow,
  workflowStartFailed,
} from "../src/scans/initiation.ts";
import { defaultScanLimits, type ScanActor } from "../src/scans/quota.ts";
import {
  makeRecorder,
  type Recorder,
  type TestServices,
  testServices,
  unitsTaken,
} from "./support/harness.ts";

const settings = (limit = 100): InitiationSettings => ({
  limits: { ...defaultScanLimits, scansPerIpPerHour: limit, scansPerSessionPerHour: limit },
  startGraceMs: 60_000,
});

const actor: ScanActor = { kind: "ip", ip: "198.51.100.7" };
const ipBucket = "scan:198.51.100.7";

const scanCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT count(*) AS n FROM scans`;
  return Number(rows[0]?.["n"]);
});

const withRecorder = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, TestServices>,
  options: { readonly failStart?: boolean } = {},
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(Effect.provide(testServices(recorder, options)));
  });

/** A completed scan of a website, through the data layer. */
const completedScanOf = (domain: string) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const website = yield* scanning.findOrCreateWebsite({ url: `https://${domain}/`, domain });
    const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: website.id }], {
      methodologyVersion: "2026-10-30",
    });
    const id = scan?.id ?? "";
    yield* scanning.markRunning(id);
    yield* scanning.completeScan({
      scanId: id,
      overallScore: 50,
      letterGrade: "C",
      stableCoreScore: null,
      categories: [],
      ranking: {
        overallScore: 50,
        letterGrade: "C",
        profileResults: null,
        v1ProfileResults: null,
        projectionVersion: 2,
      },
      documentSha256: new Uint8Array(32),
    });
    return id;
  });

describe("initiateScans", () => {
  it.effect("invalid input consumes no capacity", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(initiateScans(["ftp://example.com"], actor, settings()));
        expect(error).toMatchObject({
          _tag: "@isagentready/api/ScanValidationFailed",
          message: "URL must use http:// or https://",
        });
        expect(unitsTaken(recorder, ipBucket)).toBe(0);
        expect(yield* scanCount).toBe(0);
      }),
    ),
  );

  it.effect("a genuinely new scan consumes one unit and starts its workflow", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const result = yield* initiateScans(["https://new.example.com/x?y"], actor, settings());
        expect(result.unitsConsumed).toBe(1);
        const [first] = result.scans;
        expect(first?.state).toBe("created");
        expect(first?.website.url).toBe("https://new.example.com/");
        expect(first?.scan.status).toBe("pending");
        expect(yield* Ref.get(recorder.started)).toEqual([first?.scan.id]);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("an active scan with a live workflow is reused without consuming capacity", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["active.example.com"], actor, settings());
        const second = yield* initiateScans(["https://www.active.example.com"], actor, settings());
        expect(second.unitsConsumed).toBe(0);
        expect(second.scans[0]?.state).toBe("active");
        expect(second.scans[0]?.scan.id).toBe(first.scans[0]?.scan.id);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("a recent completed scan is reused without consuming capacity", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const existing = yield* completedScanOf("cached.example.com");
        const result = yield* initiateScans(["https://cached.example.com"], actor, settings());
        expect(result).toMatchObject({ unitsConsumed: 0, scans: [{ state: "cooldown" }] });
        expect(result.scans[0]?.scan.id).toBe(existing);
        expect(unitsTaken(recorder, ipBucket)).toBe(0);
      }),
    ),
  );

  it.effect("duplicate normalized domains require and consume one unit", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const result = yield* initiateScans(
          ["dup.example.com", "https://www.DUP.example.com/path", "http://dup.example.com"],
          actor,
          settings(),
        );
        expect(result.unitsConsumed).toBe(1);
        expect(Arr.dedupe(Arr.map(result.scans, (scan) => scan.scan.id))).toHaveLength(1);
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("a comparison consumes units only for new scans", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        yield* completedScanOf("cmp-a.example.com");
        const result = yield* initiateScans(
          ["cmp-a.example.com", "cmp-b.example.com"],
          actor,
          settings(),
        );
        expect(Arr.map(result.scans, (scan) => scan.state)).toEqual(["cooldown", "created"]);
        expect(result.unitsConsumed).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("insufficient comparison capacity consumes nothing and creates nothing", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          initiateScans(["cap-a.example.com", "cap-b.example.com"], actor, settings(1)),
        );
        expect(error).toMatchObject({
          _tag: "@isagentready/api/ScanRateLimited",
          unitsRequired: 2,
        });
        expect(yield* scanCount).toBe(0);
        expect(unitsTaken(recorder, ipBucket)).toBe(0);
      }),
    ),
  );

  it.effect("a workflow that does not start leaves the scan for the cron repair", () =>
    withRecorder(
      (recorder) =>
        Effect.gen(function* () {
          const result = yield* initiateScans(["nostart.example.com"], actor, settings());
          expect(result.scans[0]?.state).toBe("created");
          expect(result.unitsConsumed).toBe(1);
          expect(yield* Ref.get(recorder.started)).toEqual([]);
        }),
      { failStart: true },
    ),
  );
});

describe("the log lines of a failed workflow start", () => {
  const text = "https://example.com/private?token=secret";

  /** Runs an effect and gives its log lines as one text. */
  const logOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);
      yield* effect.pipe(Effect.provide(capture));
      return Arr.join(lines, "\n");
    });

  it.effect("workflowStartFailed logs and gives the tag of the cause, never its text", () =>
    Effect.gen(function* () {
      const cause = Cause.fail(new DatabaseError({ operation: "test", message: text }));
      const log = yield* logOf(
        Effect.gen(function* () {
          const error = yield* Effect.flip(workflowStartFailed("scan-1", cause));
          expect(error.reason).toBe("workflow_start:@isagentready/db/DatabaseError");
        }),
      );
      expect(log).toContain("scan-1");
      expect(log).toContain("workflow_start:@isagentready/db/DatabaseError");
      expect(log).not.toContain("private");
    }),
  );

  it.effect("startWorkflow logs a fixed reason for any error", () =>
    Effect.gen(function* () {
      const log = yield* logOf(
        startWorkflow(
          {
            isLive: () => Effect.succeed(false),
            start: () => Effect.fail(new ScanCreationFailed({ reason: text })),
          },
          "scan-1",
        ),
      );
      expect(log).toContain("scan-1");
      expect(log).toContain("workflow_start");
      expect(log).not.toContain("private");
    }),
  );
});

describe("active scan integrity", () => {
  it.effect("an active scan without a live workflow is replaced after the start grace", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["orphan.example.com"], actor, settings());
        const orphanId = first.scans[0]?.scan.id ?? "";
        yield* Ref.set(recorder.live, new Set());
        yield* TestClock.adjust("2 minutes");
        const second = yield* initiateScans(["orphan.example.com"], actor, settings());
        expect(second.scans[0]?.state).toBe("created");
        expect(second.scans[0]?.scan.id).not.toBe(orphanId);
        const scanning = yield* Scanning;
        const orphan = yield* scanning.getScan(orphanId);
        expect(Option.map(orphan, (scan) => [scan.status, scan.error_message])).toEqual(
          Option.some(["failed", "Scan had no executable background job and was replaced."]),
        );
        // `broadcast_replacement/2`: the replaced scan fails one time for its subscribers.
        const updates = yield* Ref.get(recorder.updates);
        expect(Arr.filter(updates, (entry) => entry.scanId === orphanId)).toEqual([
          {
            scanId: orphanId,
            update: {
              _tag: "Failed",
              error: "Scan had no executable background job and was replaced.",
            },
          },
        ]);
        expect(unitsTaken(recorder, ipBucket)).toBe(2);
      }),
    ),
  );

  // The workflow resumes after the request read the scan and its workflow status.
  it.effect("a scan that resumes before the replacement stays active", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["resumed.example.com"], actor, settings());
        const scanId = first.scans[0]?.scan.id ?? "";
        yield* TestClock.adjust("2 minutes");
        const scanning = yield* Scanning;
        const workflows = yield* ScanWorkflows;
        const second = yield* initiateScans(["resumed.example.com"], actor, settings()).pipe(
          Effect.provideService(ScanWorkflows, {
            ...workflows,
            isLive: (id) => scanning.markRunning(id).pipe(Effect.orDie, Effect.as(false)),
          }),
        );
        expect(second.unitsConsumed).toBe(0);
        expect(second.scans[0]?.state).toBe("active");
        expect(second.scans[0]?.scan.id).toBe(scanId);
        expect(second.scans[0]?.scan.status).toBe("running");
        expect(Option.map(yield* scanning.getScan(scanId), (scan) => scan.status)).toEqual(
          Option.some("running"),
        );
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
        const updates = yield* Ref.get(recorder.updates);
        expect(Arr.filter(updates, (entry) => entry.update._tag === "Failed")).toEqual([]);
      }),
    ),
  );

  it.effect("a young pending scan counts as live before its workflow starts", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["young.example.com"], actor, settings());
        yield* Ref.set(recorder.live, new Set());
        const second = yield* initiateScans(["young.example.com"], actor, settings());
        expect(second.scans[0]?.state).toBe("active");
        expect(second.scans[0]?.scan.id).toBe(first.scans[0]?.scan.id);
      }),
    ),
  );

  it.effect("a young running scan counts as live while its workflow status lags", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["lagging.example.com"], actor, settings());
        const scanId = first.scans[0]?.scan.id ?? "";
        const scanning = yield* Scanning;
        yield* scanning.markRunning(scanId);
        // The workflow runs, but its status lookup does not show it yet.
        yield* Ref.set(recorder.live, new Set());
        const second = yield* initiateScans(["lagging.example.com"], actor, settings());
        expect(second.scans[0]?.state).toBe("active");
        expect(second.scans[0]?.scan.id).toBe(scanId);
        expect(Option.map(yield* scanning.getScan(scanId), (scan) => scan.status)).toEqual(
          Option.some("running"),
        );
      }),
    ),
  );

  it.effect("capacity denial leaves a jobless active scan unchanged", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiateScans(["deny.example.com"], actor, settings(1));
        const orphanId = first.scans[0]?.scan.id ?? "";
        yield* Ref.set(recorder.live, new Set());
        yield* TestClock.adjust("2 minutes");
        const error = yield* Effect.flip(initiateScans(["deny.example.com"], actor, settings(1)));
        expect(error._tag).toBe("@isagentready/api/ScanRateLimited");
        const scanning = yield* Scanning;
        const orphan = yield* scanning.getScan(orphanId);
        expect(Option.map(orphan, (scan) => scan.status)).toEqual(Option.some("pending"));
      }),
    ),
  );
});

describe("scan creation faults", () => {
  const lost = new DatabaseError({ operation: "batch", message: "Network connection lost" });
  const readFailed = new DatabaseError({ operation: "read", message: "Network connection lost" });
  const other: ScanActor = { kind: "ip", ip: "203.0.113.9" };
  const A = "a.example.com";
  const B = "b.example.com";

  /** Runs an initiation whose batch commits, but whose answer is lost. */
  const lostAnswer = (urls: ReadonlyArray<string>, overrides: Partial<Scanning["Service"]> = {}) =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      return yield* initiateScans(urls, actor, settings()).pipe(
        Effect.provideService(Scanning, {
          ...scanning,
          createScans: (plans, options) =>
            Effect.andThen(scanning.createScans(plans, options), Effect.fail(lost)),
          ...overrides,
        }),
      );
    });

  it.effect("a lost answer of a committed batch gives the scans and keeps their units", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const result = yield* lostAnswer([A, B]);
        expect(result.unitsConsumed).toBe(2);
        expect(Arr.map(result.scans, ({ state, website }) => [state, website.domain])).toEqual([
          ["created", A],
          ["created", B],
        ]);
        expect(Arr.map(result.scans, ({ scan }) => scan.website_id)).toEqual(
          Arr.map(result.scans, ({ website }) => website.id),
        );
        expect(result.createdIds).toEqual(Arr.map(result.scans, ({ scan }) => scan.id));
        expect(yield* Ref.get(recorder.started)).toEqual(
          Arr.map(result.scans, ({ scan }) => scan.id),
        );
        expect(yield* scanCount).toBe(2);
        expect(unitsTaken(recorder, ipBucket)).toBe(2);
      }),
    ),
  );

  it.effect("the units stay taken when the result of the batch stays unknown", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          lostAnswer([A], { getScans: () => Effect.fail(readFailed) }),
        );
        expect(error).toEqual(lost);
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("a batch that did not commit gives the units back", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          lostAnswer([A, B], { createScans: () => Effect.fail(lost) }),
        );
        expect(error).toEqual(lost);
        expect(yield* scanCount).toBe(0);
        expect(unitsTaken(recorder, ipBucket)).toBe(0);
      }),
    ),
  );

  // The limit check runs before the batch, so the read is not necessary.
  it.effect("a batch over a D1 limit gives the units back without a read", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const limit = new LimitExceeded({ operation: "batch", limit: "value_bytes", actual: 1 });
        const error = yield* Effect.flip(
          lostAnswer([A], {
            createScans: () => Effect.fail(limit),
            getScans: () => Effect.fail(readFailed),
          }),
        );
        expect(error).toEqual(limit);
        expect(unitsTaken(recorder, ipBucket)).toBe(0);
      }),
    ),
  );

  /** Another client replaces the scan of `A` before the read of the lost answer. */
  const replacedBeforeRead = (urls: ReadonlyArray<string>, cancelReplacement: boolean) =>
    Effect.gen(function* () {
      const services = yield* Effect.context<TestServices>();
      const scanning = yield* Scanning;
      const replacement = yield* Ref.make("");
      const replace = Effect.gen(function* () {
        yield* TestClock.adjust("61 seconds");
        const next = yield* initiateScans([A], other, settings());
        const id = next.scans[0]?.scan.id ?? "";
        yield* Ref.set(replacement, id);
        if (cancelReplacement) {
          yield* scanning.cancelScan(id);
        }
      }).pipe(Effect.provide(services), Effect.orDie);
      const result = yield* Effect.result(
        lostAnswer(urls, {
          getScans: (scanIds) => Effect.andThen(replace, scanning.getScans(scanIds)),
        }),
      );
      return { result, replacementId: yield* Ref.get(replacement) };
    });

  it.effect("a scan that another request replaced before the read is not started", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const { result, replacementId } = yield* replacedBeforeRead([A, B], false);
        const { createdIds, scans } = yield* Effect.fromResult(result);
        expect(Arr.map(scans, ({ state, website }) => [state, website.domain])).toEqual([
          ["active", A],
          ["created", B],
        ]);
        expect(scans[0]?.scan.id).toBe(replacementId);
        expect(scans[1]?.scan.website_id).toBe(scans[1]?.website.id);
        expect(createdIds).toContain(scans[1]?.scan.id);
        expect(createdIds).not.toContain(replacementId);
        expect(yield* Ref.get(recorder.started)).toEqual([replacementId, scans[1]?.scan.id]);
        // The replaced scan, its replacement and the scan of the other website.
        expect(yield* scanCount).toBe(3);
        expect(unitsTaken(recorder, ipBucket)).toBe(2);
      }),
    ),
  );

  it.effect("a request whose scan was replaced and ended creates no second scan", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const { result, replacementId } = yield* replacedBeforeRead([A, B], true);
        const error = yield* Effect.flip(Effect.fromResult(result));
        // The replaced scan, its replacement and the scan of the other website, which starts.
        expect(yield* scanCount).toBe(3);
        const scanning = yield* Scanning;
        const siteB = Option.getOrThrow(yield* scanning.getWebsiteByDomain(B));
        const scanB = Option.getOrThrow(yield* scanning.activeOrRecentScan(siteB.id));
        expect(yield* Ref.get(recorder.started)).toEqual([replacementId, scanB.id]);
        const siteA = Option.getOrThrow(yield* scanning.getWebsiteByDomain(A));
        expect(error).toMatchObject({
          _tag: "@isagentready/api/PaidScanEnded",
          websiteId: siteA.id,
        });
        expect(error).not.toMatchObject({ scanId: replacementId });
        expect(unitsTaken(recorder, ipBucket)).toBe(2);
      }),
    ),
  );
});

describe("scan quota concurrency", () => {
  it.effect("concurrent requests for one domain create and charge exactly one scan", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.all(
          Arr.makeBy(8, () => initiateScans(["https://concurrent.example.com"], actor, settings())),
          { concurrency: "unbounded" },
        );
        expect(Arr.dedupe(Arr.map(results, (result) => result.scans[0]?.scan.id))).toHaveLength(1);
        expect(Arr.reduce(results, 0, (sum, result) => sum + result.unitsConsumed)).toBe(1);
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("concurrent distinct domains cannot exceed shared capacity", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.all(
          Arr.map(["capacity-a.example.com", "capacity-b.example.com"], (domain) =>
            Effect.result(initiateScans([domain], actor, settings(1))),
          ),
          { concurrency: "unbounded" },
        );
        const created = Arr.filter(results, (result) => result._tag === "Success");
        const limited = Arr.filter(
          results,
          (result) =>
            result._tag === "Failure" &&
            result.failure._tag === "@isagentready/api/ScanRateLimited",
        );
        expect([created.length, limited.length]).toEqual([1, 1]);
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("separate requests cannot exceed one shared unit", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.all(
          Arr.makeBy(6, (index) =>
            Effect.result(initiateScans([`unit-${index}.example.com`], actor, settings(1))),
          ),
          { concurrency: "unbounded" },
        );
        expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
        expect(yield* scanCount).toBe(1);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("different actors racing for one website plan again as reuse", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const other: ScanActor = { kind: "ip", ip: "203.0.113.9" };
        const [a, b] = yield* Effect.all(
          [
            initiateScans(["race.example.com"], actor, settings()),
            initiateScans(["race.example.com"], other, settings()),
          ],
          { concurrency: "unbounded" },
        );
        expect(a.scans[0]?.scan.id).toBe(b.scans[0]?.scan.id);
        expect(a.unitsConsumed + b.unitsConsumed).toBe(1);
        expect(unitsTaken(recorder, ipBucket) + unitsTaken(recorder, "scan:203.0.113.9")).toBe(1);
      }),
    ),
  );
});

describe("scan quota windows", () => {
  it.effect("a new hour window gives the units back", () =>
    withRecorder(() =>
      Effect.gen(function* () {
        yield* initiateScans(["hour-a.example.com"], actor, settings(1));
        const denied = yield* Effect.flip(
          initiateScans(["hour-b.example.com"], actor, settings(1)),
        );
        expect(denied._tag).toBe("@isagentready/api/ScanRateLimited");
        if (denied._tag === "@isagentready/api/ScanRateLimited") {
          expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
          expect(denied.retryAfterSeconds).toBeLessThanOrEqual(3600);
        }
        yield* TestClock.adjust("1 hour");
        const later = yield* initiateScans(["hour-b.example.com"], actor, settings(1));
        expect(later.scans[0]?.state).toBe("created");
      }),
    ),
  );
});
