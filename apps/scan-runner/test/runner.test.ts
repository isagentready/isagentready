import { describe, expect, it } from "@effect/vitest";
import { outboundTransportLayer } from "@isagentready/outbound-transport";
import { nodeHttpClientLayer, nodeTcpProbeLayer } from "@isagentready/outbound-transport/node";
import type { Checker, TrainingExposureChecker } from "@isagentready/scanner/checker";
import { Fetcher, fetcherLayer } from "@isagentready/scanner/fetcher";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { checkpoints, methodologyVersion } from "@isagentready/scanner/methodology";
import { defaultCheckers } from "@isagentready/scanner/scanner";
import { ruleRevisionOf } from "@isagentready/scanner/rule-revisions";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  fixtureHttpClientLayer,
  fixtureResolverLayer,
  fixtureTcpProbeLayer,
  loopback,
  startFixtureServer,
} from "../src/fixtures/fixtureSites.ts";
import type { RunnerEvent } from "../src/rpc/protocol.ts";
import { makeScanRunner } from "../src/scan/runner.ts";
import { methodologyScoring } from "../src/scan/scoring.ts";
import { scannerTransportLayer } from "../src/scan/transportAdapter.ts";
import { withTestHooks } from "../src/fixtures/testHooks.ts";

/** A checker that reads robots.txt of the scanned site through the real fetcher. */
const robotsChecker: Checker = {
  category: "discovery",
  check: (input) =>
    Effect.gen(function* () {
      const fetcher = yield* Fetcher;
      const robots = yield* Effect.result(
        fetcher.fetchText(new URL("/robots.txt", input.url).href),
      );
      const found = robots._tag === "Success" && robots.success.status === 200;
      return {
        category: "discovery",
        score: found ? 10 : 0,
        max_score: 10,
        checkpoints: [
          {
            id: "1.2",
            name: "robots.txt",
            status: found ? "pass" : "fail",
            score: found ? 10 : 0,
            max_score: 10,
            details: found ? "found" : "missing",
          },
        ],
      };
    }),
};

const emptyChecker = (category: Checker["category"]): Checker => ({
  category,
  check: () => Effect.succeed({ category, score: 5, max_score: 10, checkpoints: [] }),
});

const checkers: ReadonlyArray<Checker> = [
  robotsChecker,
  emptyChecker("structured_data"),
  emptyChecker("semantics"),
  emptyChecker("agent_protocols"),
  emptyChecker("security"),
];

const trainingExposure: TrainingExposureChecker = {
  check: () => Effect.succeed({ checks: [], summary: "none" }),
};

// Real TCP on the test machine, with the fixture resolver.
const transport = outboundTransportLayer.pipe(
  Layer.provide(Layer.mergeAll(nodeHttpClientLayer, fixtureResolverLayer, nodeTcpProbeLayer)),
);
const layer = Layer.mergeAll(
  fetcherLayer().pipe(Layer.provide(scannerTransportLayer({ trustedAddresses: [loopback] }))),
  methodologyScoring,
).pipe(Layer.provideMerge(transport));

/** The in-memory fixture sites, as the container of the stack lane uses them. */
const memoryLayer = Layer.mergeAll(
  fetcherLayer().pipe(Layer.provide(scannerTransportLayer({ trustedAddresses: [loopback] }))),
  methodologyScoring,
).pipe(
  Layer.provideMerge(
    outboundTransportLayer.pipe(
      Layer.provide(
        Layer.mergeAll(fixtureHttpClientLayer, fixtureResolverLayer, fixtureTcpProbeLayer),
      ),
    ),
  ),
);

/** The checkers with a security checker that reports one CSP checkpoint. */
const withCsp: ReadonlyArray<Checker> = [
  ...Arr.filter(checkers, (checker) => checker.category !== "security"),
  {
    category: "security",
    check: () =>
      Effect.succeed({
        category: "security",
        score: 5,
        max_score: 5,
        checkpoints: [
          { id: "5.4", name: "CSP", status: "pass", score: 5, max_score: 5, details: "found" },
        ],
      }),
  },
];

const collect = (
  url: string,
  version: string = methodologyVersion,
  scanCheckers: ReadonlyArray<Checker> = checkers,
) =>
  Effect.gen(function* () {
    const runner = yield* makeScanRunner({
      trustedAddresses: [loopback],
      checkers: scanCheckers,
      trainingExposure,
    });
    return yield* Stream.runCollect(
      runner.scan({ scanId: "scan-1", url, methodologyVersion: version }),
    );
  }).pipe(Effect.provide(layer));

/** The last event of a page scan with the real checkers. */
const pageScan = (url: string, version: string = currentMethodologyVersion) =>
  Effect.flatMap(makeScanRunner({ trustedAddresses: [loopback] }), (runner) =>
    Stream.runCollect(
      runner.scan({
        scanId: "page-1",
        url: "http://docs.fixture.test/",
        pageUrl: url,
        methodologyVersion: version,
      }),
    ),
  ).pipe(
    Effect.provide(memoryLayer),
    Effect.map((events) => Option.getOrUndefined(Arr.last(events))),
  );

type CompletedEvent = Extract<RunnerEvent, { readonly _tag: "Completed" }>;

/** The last event of a scan. A scan that does not end with `Completed` fails the test. */
const completedOf = (events: ReadonlyArray<RunnerEvent>): CompletedEvent =>
  Option.getOrThrow(
    Option.filter(Arr.last(events), (event): event is CompletedEvent => event._tag === "Completed"),
  );

describe("makeScanRunner", () => {
  it.live("scans a local fixture site and streams progress, then the result", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const events = yield* collect(`http://ready.fixture.test:${port}/`);
        const progress = Arr.filter(events, (event) => event._tag === "Progress");
        expect(Arr.map(progress, (event) => event.message)).toContain("Fetching page...");
        expect(Arr.map(progress, (event) => event.message)).toContain("Scan complete");
        const completed = completedOf(events);
        const { result } = completed;
        expect(result.page_status).toBe(200);
        expect(result.categories).toHaveLength(5);
        const discovery = Option.getOrThrow(
          Arr.findFirst(result.categories, (c) => c.category === "discovery"),
        );
        expect(discovery.checkpoints[0]?.status).toBe("pass");
        expect(result.scores.category_weights).toMatchObject({ discovery: 0.3, security: 0.15 });
        const rule = Option.getOrThrow(Option.fromNullishOr(checkpoints().get("1.2")));
        expect(result.scores.checkpoint_roles["1.2"]).toEqual({
          evidence_tier: rule.evidence_tier,
          score_role: rule.score_role,
          profile_applicability: rule.profiles,
          surface_applicability: rule.surfaces,
        });
        expect(completed.stats.rss_bytes).toBeGreaterThan(0);
      }),
    ),
  );

  it.live("writes the evidence tier of the 2027-01 score role for each checkpoint", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const events = yield* collect(`http://ready.fixture.test:${port}/`, "2027-01", withCsp);
        expect(completedOf(events).result.rule_revision).toBe(ruleRevisionOf("2027-01"));
        const last = Arr.last(events);
        const roles =
          last._tag === "Some" && last.value._tag === "Completed"
            ? last.value.result.scores.checkpoint_roles
            : {};
        // A headline checkpoint is standard; a hygiene checkpoint is outside the
        // score and stays out of the benchmark rates.
        expect([roles["1.2"]?.evidence_tier, roles["5.4"]?.evidence_tier]).toEqual([
          "standard",
          "experimental",
        ]);
      }),
    ),
  );

  it.live("fails with nxdomain for a fixture host that does not exist", () =>
    Effect.gen(function* () {
      const events = yield* collect("http://missing.fixture.test/");
      expect(Arr.last(events)).toMatchObject({
        _tag: "Some",
        value: { _tag: "Failed", reason: "nxdomain" },
      });
    }),
  );

  it.live("refuses a URL that resolves to a private address before the scan", () =>
    Effect.gen(function* () {
      const runner = yield* makeScanRunner({ checkers, trainingExposure }).pipe(
        Effect.provide(
          Layer.mergeAll(
            fetcherLayer().pipe(Layer.provide(scannerTransportLayer({ trustedAddresses: [] }))),
            methodologyScoring,
          ).pipe(Layer.provideMerge(transport)),
        ),
      );
      const events = yield* Stream.runCollect(
        runner.scan({ scanId: "s", url: "http://ready.fixture.test/", methodologyVersion }),
      );
      expect(events).toEqual([{ _tag: "Failed", reason: "private_ip" }]);
    }),
  );

  it.live("answers Busy to a second scan while one runs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const runner = yield* makeScanRunner({
          trustedAddresses: [loopback],
          checkers,
          trainingExposure,
        });
        const first = yield* Effect.forkChild(
          Stream.runCollect(
            runner.scan({
              scanId: "a",
              url: `http://slow.fixture.test:${port}/`,
              methodologyVersion,
            }),
          ),
        );
        yield* Effect.sleep("200 millis");
        const second: ReadonlyArray<RunnerEvent> = yield* Stream.runCollect(
          runner.scan({
            scanId: "b",
            url: `http://ready.fixture.test:${port}/`,
            methodologyVersion,
          }),
        );
        expect(second).toEqual([{ _tag: "Busy" }]);
        yield* Fiber.interrupt(first);
      }).pipe(Effect.provide(layer)),
    ),
  );

  it.live("scans a fixture site in memory, as the container of the stack lane does", () =>
    Effect.gen(function* () {
      const memory = outboundTransportLayer.pipe(
        Layer.provide(
          Layer.mergeAll(fixtureHttpClientLayer, fixtureResolverLayer, fixtureTcpProbeLayer),
        ),
      );
      const runner = yield* makeScanRunner({
        trustedAddresses: [loopback],
        checkers,
        trainingExposure,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            fetcherLayer().pipe(
              Layer.provide(scannerTransportLayer({ trustedAddresses: [loopback] })),
            ),
            methodologyScoring,
          ).pipe(Layer.provideMerge(memory)),
        ),
      );
      const scan = (url: string) =>
        Effect.map(
          Stream.runCollect(runner.scan({ scanId: "m", url, methodologyVersion })),
          Arr.last,
        );
      const ready = yield* scan("http://ready.fixture.test/");
      expect(ready._tag === "Some" && ready.value._tag).toBe("Completed");
      const secure = yield* scan("https://site-17.fixture.test/");
      expect(secure._tag === "Some" && secure.value._tag).toBe("Completed");
      expect(yield* scan("http://elsewhere.example.com/")).toMatchObject({
        value: { _tag: "Failed", reason: "nxdomain" },
      });
    }),
  );

  it.live("refuses an unsupported methodology version before it fetches the page", () =>
    Effect.gen(function* () {
      const seen: Array<RunnerEvent> = [];
      const exit = yield* Effect.exit(
        Effect.flatMap(
          makeScanRunner({ trustedAddresses: [loopback], checkers, trainingExposure }),
          (runner) =>
            Stream.runForEach(
              runner.scan({
                scanId: "v",
                url: "http://ready.fixture.test/",
                methodologyVersion: "1999-01-01",
              }),
              (event) => Effect.sync(() => seen.push(event)),
            ),
        ).pipe(Effect.provide(memoryLayer)),
      );
      // A defect in the runner ends the stream without a result. The host
      // then reports a crash, so the workflow tries again and fails the scan.
      expect(Exit.isSuccess(exit)).toBe(true);
      expect(seen).toEqual([]);
    }),
  );

  it.live("writes only the kind of a runner defect to the log, not its message", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const capture = Logger.layer([Logger.map(Logger.formatJson, (line) => lines.push(line))]);
      yield* Effect.flatMap(
        makeScanRunner({ trustedAddresses: [loopback], checkers, trainingExposure }),
        (runner) =>
          Stream.runDrain(
            runner.scan({
              scanId: "v",
              url: "http://ready.fixture.test/?token=secret-runner-4",
              methodologyVersion: "1999-01-01",
            }),
          ),
      ).pipe(Effect.provide(Layer.merge(memoryLayer, capture)));
      expect(Arr.some(lines, Str.includes("Scan failed in the runner"))).toBe(true);
      // The message of the defect names the refused methodology version.
      expect(Arr.filter(lines, (line) => /1999-01-01|secret-runner-4/u.test(line))).toEqual([]);
    }),
  );

  it.live("scans the page of `pageUrl` and gives the page score", () =>
    Effect.gen(function* () {
      const last = yield* pageScan("http://docs.fixture.test/docs/start");
      expect(last).toMatchObject({
        _tag: "PageCompleted",
        result: {
          methodology_version: currentMethodologyVersion,
          final_url: "http://docs.fixture.test/docs/start",
          scores: { outcome: { status: "scored", reason: null } },
        },
      });
      if (last?._tag !== "PageCompleted") {
        return;
      }
      const { categories, scores } = last.result;
      expect(scores.page_score).toBeTypeOf("number");
      const ids = Arr.flatMap(categories, ({ checkpoints: rows }) => Arr.map(rows, ({ id }) => id));
      const pageIds = Arr.map(
        Arr.filter(version202701.checkpoints, ({ scope }) => scope === "page"),
        ({ id }) => id,
      );
      expect(Arr.filter(ids, (id) => !Arr.contains(pageIds, id))).toEqual([]);
      expect(Record.keys(scores.checkpoint_roles).sort()).toEqual([...new Set(ids)].sort());
    }),
  );

  it.live("gives a blocked page no page score", () =>
    Effect.gen(function* () {
      expect(yield* pageScan("http://docs.fixture.test/docs/blocked")).toMatchObject({
        _tag: "PageCompleted",
        result: { scores: { outcome: { status: "not_measurable" }, page_score: null } },
      });
    }),
  );

  it.live("marks the failure of a page scan", () =>
    Effect.gen(function* () {
      expect(yield* pageScan("http://elsewhere.example.com/docs")).toEqual({
        _tag: "Failed",
        reason: "nxdomain",
        target: "page",
      });
    }),
  );

  it.live("refuses a page scan under a version without a page score", () =>
    Effect.gen(function* () {
      expect(yield* pageScan("http://docs.fixture.test/", methodologyVersion)).toBeUndefined();
    }),
  );

  it.live("scores a scan with the real checkers: every category is available", () =>
    Effect.gen(function* () {
      const events = yield* Effect.flatMap(
        makeScanRunner({ trustedAddresses: [loopback], trainingExposure }),
        (runner) =>
          Stream.runCollect(
            runner.scan({ scanId: "r", url: "http://ready.fixture.test/", methodologyVersion }),
          ),
      ).pipe(Effect.provide(memoryLayer));
      const last = Arr.last(events);
      expect(last._tag === "Some" && last.value._tag).toBe("Completed");
      if (last._tag === "Some" && last.value._tag === "Completed") {
        const { result } = last.value;
        expect(Arr.map(result.categories, (category) => category.category)).toEqual([
          "discovery",
          "structured_data",
          "semantics",
          "agent_protocols",
          "security",
        ]);
        expect(result.methodology_version).toBe(methodologyVersion);
        expect(result.scores.overall_score).toBeTypeOf("number");
        expect(result.scores.letter_grade).toMatch(/^(A\+|A|B|C|D|F)$/);
        expect(result.scores.stable_core_score).toBe(result.scores.overall_score);
        expect(result.scores.profile_results).toBeTypeOf("object");
        const ids = Arr.flatMap(result.categories, (category) =>
          Arr.map(category.checkpoints, (checkpoint) => checkpoint.id),
        );
        expect(Record.keys(result.scores.checkpoint_roles).sort()).toEqual(
          [...new Set(ids)].sort(),
        );
      }
    }),
  );

  it.live("completes with an informational diagnostic for each failed 2027 checker", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const failures = Arr.map(defaultCheckers, (checker): Checker => ({
          category: checker.category,
          check: () => Effect.die("fixture checker failure"),
        }));
        const events = yield* collect(`http://ready.fixture.test:${port}/`, "2027-01", failures);
        const last = Arr.last(events);
        expect(last).toMatchObject({
          _tag: "Some",
          value: {
            _tag: "Completed",
            result: {
              scores: {
                overall_score: null,
                letter_grade: null,
              },
            },
          },
        });
        if (last._tag === "Some" && last.value._tag === "Completed") {
          const roles = last.value.result.scores.checkpoint_roles;
          expect(Record.keys(roles).sort()).toEqual([
            "1.error",
            "2.error",
            "3.error",
            "4.error",
            "5.error",
          ]);
          for (const role of Record.values(roles)) {
            expect(role).toMatchObject({
              evidence_tier: "experimental",
              score_role: "informational",
            });
          }
        }
      }),
    ),
  );

  it.live("rejects an unknown diagnostic id from a checker", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const invalid = Arr.map(withCsp, (checker): Checker => ({
          ...checker,
          check: (input) =>
            Effect.map(checker.check(input), (category) => ({
              ...category,
              checkpoints: Arr.map(category.checkpoints, (cp) =>
                cp.id === "5.4" ? { ...cp, id: "6.error" } : cp,
              ),
            })),
        }));
        const events = yield* collect(`http://ready.fixture.test:${port}/`, "2027-01", invalid);
        expect(Arr.some(events, (event) => event._tag === "Progress")).toBe(true);
        expect(Arr.some(events, (event) => event._tag === "Completed")).toBe(false);
      }),
    ),
  );

  it.live("a checker that fails makes its category unavailable, so the scan has no score", () =>
    Effect.gen(function* () {
      const events = yield* Effect.flatMap(
        makeScanRunner({
          trustedAddresses: [loopback],
          trainingExposure,
          checkers: withTestHooks(defaultCheckers),
        }),
        (runner) =>
          Stream.runCollect(
            runner.scan({ scanId: "f", url: "http://broken.fixture.test/", methodologyVersion }),
          ),
      ).pipe(Effect.provide(memoryLayer));
      const last = Arr.last(events);
      expect(last._tag === "Some" && last.value._tag).toBe("Completed");
      if (last._tag === "Some" && last.value._tag === "Completed") {
        const { scores, categories } = last.value.result;
        expect(scores.overall_score).toBeNull();
        expect(scores.letter_grade).toBeNull();
        expect(scores.score_components).toMatchObject({
          stable_core: { score: null, complete: false, failed_categories: ["security"] },
        });
        const security = Arr.findFirst(categories, (category) => category.category === "security");
        expect(security._tag === "Some" && security.value.checkpoints[0]?.id).toBe("5.error");
      }
    }),
  );

  it.live("the memory test hooks act only on their own fixture hosts", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const runner = yield* makeScanRunner({
        trustedAddresses: [loopback],
        trainingExposure,
        checkers: withTestHooks(checkers, 300, (kind) => {
          calls.push(kind);
        }),
      }).pipe(Effect.provide(memoryLayer));
      for (const url of [
        "http://ready.fixture.test/",
        "http://oom-heap.fixture.test/",
        "http://oom-instance.fixture.test/",
      ]) {
        yield* Stream.runDrain(runner.scan({ scanId: "m", url, methodologyVersion }));
      }
      expect(calls).toEqual(["heap", "instance"]);
    }),
  );

  it.live("the test hook blocks the thread on block.fixture.test, and only there", () =>
    Effect.gen(function* () {
      const runner = yield* makeScanRunner({
        trustedAddresses: [loopback],
        trainingExposure,
        checkers: withTestHooks(checkers, 300),
      }).pipe(Effect.provide(memoryLayer));
      const scanMs = (url: string) =>
        Effect.map(
          Stream.runCollect(runner.scan({ scanId: "b", url, methodologyVersion })),
          (events) => {
            const last = Arr.last(events);
            return last._tag === "Some" && last.value._tag === "Completed"
              ? last.value.stats.scan_ms
              : -1;
          },
        );
      expect(yield* scanMs("http://block.fixture.test/")).toBeGreaterThanOrEqual(300);
      expect(yield* scanMs("http://ready.fixture.test/")).toBeLessThan(300);
    }),
  );

  it.live("runs work hooks inside the scan permit, one time each, and skips them for Busy", () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const trace: Array<string> = [];
      const gatedChecker: Checker = {
        category: "discovery",
        check: (input) =>
          Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(robotsChecker.check(input)),
          ),
      };
      const runner = yield* makeScanRunner({
        trustedAddresses: [loopback],
        checkers: [gatedChecker],
        trainingExposure,
        onWorkStart: Effect.sync(() => {
          trace.push("start");
        }),
        onWorkFinish: Effect.sync(() => {
          trace.push("finish");
        }),
      }).pipe(Effect.provide(memoryLayer));
      const first = yield* Effect.forkChild(
        Stream.runCollect(
          runner
            .scan({
              scanId: "gated-1",
              url: "http://ready.fixture.test/",
              methodologyVersion,
            })
            .pipe(
              Stream.tap((event) =>
                event._tag === "Progress"
                  ? Effect.void
                  : Effect.sync(() => {
                      trace.push(`event:${event._tag}`);
                    }),
              ),
            ),
        ),
      );
      yield* Deferred.await(entered);
      const second = yield* Stream.runCollect(
        runner.scan({
          scanId: "busy-2",
          url: "http://ready.fixture.test/",
          methodologyVersion,
        }),
      );
      expect(second).toEqual([{ _tag: "Busy" }]);
      // The Busy request did not start or finish the active scan's window.
      expect(trace).toEqual(["start"]);
      yield* Deferred.succeed(release, undefined);
      const firstEvents = yield* Fiber.join(first);
      const last = Arr.last(firstEvents);
      expect(last._tag === "Some" && last.value._tag).toBe("Completed");
      // Finish ran one time, and the stream ended after it.
      expect([...trace].sort()).toEqual(["event:Completed", "finish", "start"]);
      expect(trace[0]).toBe("start");
    }),
  );

  it.live(
    "sends the terminal event while onWorkFinish still runs, and ends the stream after it",
    () =>
      Effect.gen(function* () {
        const allowFlush = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<string>();
        const ended = yield* Deferred.make<void>();
        const runner = yield* makeScanRunner({
          trustedAddresses: [loopback],
          checkers,
          trainingExposure,
          onWorkFinish: Deferred.await(allowFlush),
        }).pipe(Effect.provide(memoryLayer));
        const reading = yield* Effect.forkChild(
          runner
            .scan({ scanId: "early", url: "http://ready.fixture.test/", methodologyVersion })
            .pipe(
              Stream.runForEach((event) =>
                event._tag === "Progress" ? Effect.void : Deferred.succeed(answered, event._tag),
              ),
              Effect.andThen(Deferred.succeed(ended, undefined)),
            ),
        );
        expect(yield* Deferred.await(answered).pipe(Effect.timeout("5 seconds"))).toBe("Completed");
        expect(yield* Deferred.isDone(ended)).toBe(false);
        yield* Deferred.succeed(allowFlush, undefined);
        yield* Fiber.join(reading);
      }),
  );

  it.live(
    "runs onWorkFinish once when a scan exits with a defect and emits no terminal event",
    () =>
      Effect.gen(function* () {
        const trace: Array<string> = [];
        const runner = yield* makeScanRunner({
          trustedAddresses: [loopback],
          checkers,
          trainingExposure,
          onWorkStart: Effect.sync(() => {
            trace.push("start");
          }),
          onWorkFinish: Effect.sync(() => {
            trace.push("finish");
          }),
        }).pipe(Effect.provide(memoryLayer));
        const events = yield* Stream.runCollect(
          runner.scan({
            scanId: "defect-1",
            url: "http://ready.fixture.test/",
            methodologyVersion: "9999-99",
          }),
        );
        expect(events).toEqual([]);
        expect(trace).toEqual(["start", "finish"]);
      }),
  );

  it.live(
    "completes onWorkFinish uninterruptibly when the scan stream is cancelled mid-flush",
    () =>
      Effect.gen(function* () {
        const flushStarted = yield* Deferred.make<void>();
        const allowFlush = yield* Deferred.make<void>();
        const trace: Array<string> = [];
        const runner = yield* makeScanRunner({
          trustedAddresses: [loopback],
          checkers,
          trainingExposure,
          onWorkStart: Effect.sync(() => {
            trace.push("start");
          }),
          onWorkFinish: Effect.sync(() => {
            trace.push("flush:start");
          }).pipe(
            Effect.andThen(Deferred.succeed(flushStarted, undefined)),
            Effect.andThen(Deferred.await(allowFlush)),
            Effect.andThen(
              Effect.sync(() => {
                trace.push("flush:done");
              }),
            ),
          ),
        }).pipe(Effect.provide(memoryLayer));
        const running = yield* Effect.forkChild(
          Stream.runCollect(
            runner.scan({
              scanId: "cancel-mid-flush",
              url: "http://ready.fixture.test/",
              methodologyVersion,
            }),
          ),
        );
        yield* Deferred.await(flushStarted);
        const cancelling = yield* Effect.forkChild(Fiber.interrupt(running));
        yield* Effect.sleep("20 millis");
        // The pending flush is still running while cancellation waits for it.
        expect(trace).toEqual(["start", "flush:start"]);
        yield* Deferred.succeed(allowFlush, undefined);
        yield* Fiber.join(cancelling);
        expect(trace).toEqual(["start", "flush:start", "flush:done"]);
      }),
  );
});
