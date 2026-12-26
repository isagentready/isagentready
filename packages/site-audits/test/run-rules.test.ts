/**
 * The rules of the run lifecycle. The tests cover the claim of an attempt and
 * the stored crawl between steps. They also cover failed writes, the skip of
 * a page and the times of the rescue pass.
 */
import { describe, expect, it } from "@effect/vitest";
import { BatchConflict, DatabaseError, ScanDocumentError } from "@isagentready/db/Errors";
import { DocumentBucket, memoryBucket } from "@isagentready/db/ScanDocumentStore";
import { MAX_FAILED_RUNS, SiteAudits } from "@isagentready/db/SiteAudits";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { ownerHash } from "../src/Access.ts";
import { AuditEngine, localAuditEngine } from "../src/AuditEngine.ts";
import { hex, sha256, utf8 } from "../src/Crypto.ts";
import { AuditEngineUnavailable } from "../src/Errors.ts";
import { buildReport, toJson } from "../src/Report.ts";
import { AuditReports, auditReportsLayer, reportStoreLayer } from "../src/ReportStorage.ts";
import {
  auditStep,
  claimAuditRun,
  endAuditRun,
  failAuditRun,
  failUnclaimedRun,
  failureMessage,
  memoryReportStore,
  ReportStore,
  type Rescue,
  rescueAuditRuns,
  skipAuditPage,
  type StepOutcome,
} from "../src/Runs.ts";
import { auditLayer, firstAttempt } from "./support/layers.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const text = (body: string) => ({ body, contentType: "text/plain" });

/** The text of a report with `scanned` pages in its coverage. */
const reportText = (scanned: number) =>
  toJson(
    buildReport({
      target: "https://example.com/",
      requested: "https://example.com/",
      pages: [],
      coverage: {
        scanned,
        failed: 0,
        blocked: 0,
        discovered: 1,
        limit: 25,
        truncated: false,
        reasons: [],
        scope: "Same origin",
      },
      version: methodologyVersion,
      auditedAt: "2026-12-02T10:00:00Z",
      infrastructureProbes: [],
    }),
  );

/** A paid order for `url` and the id of its first queued run. */
const purchase = (url = "https://example.com/") =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url,
      ownerHash: yield* ownerHash(Str.repeat("r", 48)),
      plan: "standard",
      amountCents: 3900,
      currency: "eur",
      maxPages: 100,
    });
    yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/1");
    const event = yield* audits.applyEvent({
      kind: "paid",
      eventId: `evt_${order.id}`,
      checkoutId: `cs_${order.id}`,
      paymentIntentId: `pi_${order.id}`,
    });
    return { orderId: order.id, runId: Option.getOrThrow(event.run).id };
  });

const runOf = (runId: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(SiteAudits), (audits) => audits.getRunWithOrder(runId)),
    (found) => Option.getOrThrow(found).run,
  );

/** The outcomes of the steps of a claimed run, up to the first outcome that is not `continue`. */
const stepsToEnd = (runId: string, attempt = 1) =>
  Effect.gen(function* () {
    const outcomes: Array<StepOutcome> = [];
    for (let index = 0; index < 20; index += 1) {
      const outcome = yield* auditStep({ ...firstAttempt(runId), attempt });
      outcomes.push(outcome);
      if (outcome.kind !== "continue") {
        return outcomes;
      }
    }
    return outcomes;
  });

const layerWith = (routes: Routes) =>
  Layer.mergeAll(
    auditLayer(),
    memoryReportStore,
    localAuditEngine(scanOptions).pipe(Layer.provideMerge(makeNetwork(routes).layer)),
  );

/** The write faults of the data layer that a test switches on. */
interface Faults {
  saveCrawlStep: DatabaseError | BatchConflict | null;
  finishRun: DatabaseError | BatchConflict | null;
}

/** The data layer with the faults of `faults`, a report store and a local engine. */
const faultyLayer = (faults: Faults, routes: Routes) =>
  Layer.mergeAll(
    Layer.effect(
      SiteAudits,
      Effect.map(Effect.service(SiteAudits), (audits) =>
        SiteAudits.of({
          ...audits,
          saveCrawlStep: (input) =>
            faults.saveCrawlStep === null
              ? audits.saveCrawlStep(input)
              : Effect.fail(faults.saveCrawlStep),
          finishRun: (runId, outcome, claim) =>
            faults.finishRun === null
              ? audits.finishRun(runId, outcome, claim)
              : Effect.fail(faults.finishRun),
        }),
      ),
    ).pipe(Layer.provide(auditLayer())),
    memoryReportStore,
    localAuditEngine(scanOptions).pipe(Layer.provideMerge(makeNetwork(routes).layer)),
  );

/** The stored crawl of a run, with the fields of its crawl as data. */
const StoredState = Schema.Struct({
  context: Schema.Unknown,
  crawl: Schema.Record(Schema.String, Schema.Unknown),
});

const databaseError = new DatabaseError({ operation: "test", message: "unavailable" });
const conflict = new BatchConflict({ operation: "test" });

describe("the failure message of a run", () => {
  it("names the time limit only for a timeout", () => {
    expect(failureMessage("timeout")).toBe("The audit exceeded its time limit. You can retry it.");
    expect(failureMessage("abandoned")).toBe("The audit could not complete. You can retry it.");
  });
});

describe("the claim of an attempt", () => {
  it.effect("stops a stale generation and keeps the running run of the current generation", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* claimAuditRun(runId, 1, 7)).toEqual({
        kind: "stop",
        reason: "stale_generation",
      });
      expect((yield* runOf(runId)).status).toBe("running");
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("stops a repeated claim after a refund of the order", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* (yield* SiteAudits).applyEvent({
        kind: "refunded",
        eventId: "evt_refund",
        paymentIntentId: `pi_${orderId}`,
      });
      expect(yield* claimAuditRun(runId, 1, 0)).toEqual({ kind: "stop", reason: "not_paid" });
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("stops when another change wins and the run can be claimed again", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const audits = yield* SiteAudits;
      const lost = claimAuditRun(runId, 1, 0).pipe(
        Effect.provideService(
          SiteAudits,
          SiteAudits.of({ ...audits, claimRun: () => Effect.succeedNone }),
        ),
      );
      expect(yield* lost).toEqual({ kind: "stop", reason: "not_claimable" });
      expect((yield* runOf(runId)).status).toBe("queued");
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("counts one attempt when two instances of the attempt claim at the same time", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const audits = yield* SiteAudits;
      yield* claimAuditRun(runId, 1, 0);
      const second = claimAuditRun(runId, 2, 0).pipe(
        Effect.provideService(
          SiteAudits,
          SiteAudits.of({
            ...audits,
            // The other instance claims the run between the read and the claim of this one.
            claimRun: (...claim) =>
              Effect.andThen(audits.claimRun(...claim), audits.claimRun(...claim)),
          }),
        ),
      );
      // The other instance runs the attempt. This one stops, so its queue timeout cannot fail the run.
      expect(yield* second).toEqual({ kind: "stop", reason: "attempt_replaced" });
      expect((yield* runOf(runId)).attempts).toBe(2);
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("fails the run when a claim passes the attempt limit", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      for (const attempt of [1, 2, 3]) {
        expect((yield* claimAuditRun(runId, attempt, 0)).kind).toBe("claimed");
      }
      expect(yield* claimAuditRun(runId, 4, 0)).toEqual({ kind: "stop", reason: "retry_limit" });
      const run = yield* runOf(runId);
      expect([run.status, run.error]).toEqual(["failed", failureMessage("retry_limit")]);
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("the report of an attempt that loses the run after its last read", () => {
  /** The data layer, a site that answers, and the report store of the Worker on a memory bucket. */
  const layer = Layer.mergeAll(
    auditLayer(),
    Layer.mergeAll(reportStoreLayer, auditReportsLayer).pipe(
      Layer.provide(Layer.succeed(DocumentBucket, memoryBucket(new Map()))),
    ),
    localAuditEngine(scanOptions).pipe(
      Layer.provideMerge(makeNetwork({ "https://example.com/": html("<p>home</p>") }).layer),
    ),
  );
  const unreachable = localAuditEngine(scanOptions).pipe(
    Layer.provideMerge(makeNetwork({ "https://example.com/": "down" }).layer),
  );
  type Put = ReturnType<(typeof ReportStore)["Service"]["putOnce"]>;

  /** Attempt 1 finds no site and stores the report of a failed start through `put`. */
  const failedStart = (runId: string, put: (store: Put) => Put) =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      yield* claimAuditRun(runId, 1, 0);
      return yield* auditStep(firstAttempt(runId)).pipe(
        Effect.provideService(ReportStore, {
          ...store,
          putOnce: (...report) => put(store.putOnce(...report)),
        }),
        Effect.provide(unreachable),
        Effect.exit,
      );
    });

  /** The run is completed with the report of attempt 2, and D1 has the digest of that report. */
  const expectSecondReport = (runId: string) =>
    Effect.gen(function* () {
      const run = yield* runOf(runId);
      const report = Option.getOrThrow(yield* (yield* AuditReports).read(runId, 0));
      expect([run.status, run.attempts, report.coverage.scanned]).toEqual(["completed", 2, 1]);
      const digest = hex(yield* sha256(utf8(yield* toJson(report))));
      expect(Option.map(Option.fromNullishOr(run.report_sha256), hex)).toEqual(Option.some(digest));
    });

  it.effect("is replaced when it comes before the report of the next attempt", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const services = yield* Effect.context<SiteAudits>();
      const late = yield* failedStart(runId, (put) =>
        Effect.andThen(
          claimAuditRun(runId, 2, 0).pipe(Effect.provideContext(services), Effect.orDie),
          put,
        ),
      );
      expect(late).toEqual(Exit.succeed({ kind: "finished", status: "failed" }));
      expect((yield* stepsToEnd(runId, 2)).at(-1)).toEqual({
        kind: "finished",
        status: "completed",
      });
      yield* expectSecondReport(runId);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("is replaced when the attempt stopped before it finished the run", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* failedStart(runId, (put) => Effect.andThen(put, Effect.die("the Worker stopped")));
      expect((yield* runOf(runId)).status).toBe("running");
      const left = yield* (yield* AuditReports).read(runId, 0);
      expect(Option.map(left, (report) => report.coverage.scanned)).toEqual(Option.some(0));
      yield* claimAuditRun(runId, 2, 0);
      yield* stepsToEnd(runId, 2);
      yield* expectSecondReport(runId);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("decides the status when the same attempt runs its last step again", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* purchase();
      yield* failedStart(runId, (put) => Effect.andThen(put, Effect.die("the Worker stopped")));
      // The site answers now, but the store keeps the first report of the attempt.
      const outcomes = yield* stepsToEnd(runId);
      expect(outcomes.at(-1)).toEqual({ kind: "finished", status: "failed" });
      const run = yield* runOf(runId);
      const report = Option.getOrThrow(yield* (yield* AuditReports).read(runId, 0));
      expect([run.status, run.error, report.coverage.scanned]).toEqual([
        "failed",
        failureMessage("no_pages"),
        0,
      ]);
      const order = yield* (yield* SiteAudits).getOwnedOrder(
        orderId,
        yield* ownerHash(Str.repeat("r", 48)),
      );
      expect(Option.getOrThrow(order).order.recheck_deadline).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails the run without a digest when the owner cannot read the stored report", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const store = yield* ReportStore;
      yield* claimAuditRun(runId, 1, 0);
      yield* store.putOnce(runId, { generation: 0, attempt: 1 }, '{"coverage":{"scanned":1}}');
      expect((yield* stepsToEnd(runId)).at(-1)).toEqual({ kind: "finished", status: "failed" });
      const run = yield* runOf(runId);
      expect([run.status, run.report_sha256]).toEqual(["failed", null]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not replace the report of the next attempt", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const services = yield* Effect.context<SiteAudits | ReportStore | AuditEngine>();
      const late = yield* failedStart(runId, (put) =>
        Effect.andThen(
          Effect.andThen(claimAuditRun(runId, 2, 0), stepsToEnd(runId, 2)).pipe(
            Effect.provideContext(services),
            Effect.orDie,
          ),
          put,
        ),
      );
      // The late step gives the status of the report that the store has.
      expect(late).toEqual(Exit.succeed({ kind: "finished", status: "completed" }));
      yield* expectSecondReport(runId);
    }).pipe(Effect.provide(layer)),
  );
});

describe("the first step of a run", () => {
  it.effect("fails the run of an order whose URL is not an audit page", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase("https://example.com/logout");
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "finished", status: "failed" });
      expect((yield* runOf(runId)).status).toBe("failed");
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("returns an unavailable engine as an error and keeps the run for a retry", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* Effect.flip(auditStep(firstAttempt(runId)))).toEqual(
        new AuditEngineUnavailable({ reason: "not_ready" }),
      );
      const run = yield* runOf(runId);
      expect([run.status, run.crawl_position]).toEqual(["running", 0]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          auditLayer(),
          memoryReportStore,
          Layer.succeed(
            AuditEngine,
            AuditEngine.of({
              prepare: () => Effect.fail(new AuditEngineUnavailable({ reason: "not_ready" })),
              nextPage: () => Effect.fail(new AuditEngineUnavailable({ reason: "page_failed" })),
            }),
          ),
        ),
      ),
    ),
  );
});

describe("the stored crawl between steps", () => {
  it.effect("stores each page of a crawl and finishes after the last page", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* stepsToEnd(runId)).toEqual([
        { kind: "continue" },
        { kind: "continue" },
        { kind: "continue" },
        { kind: "finished", status: "completed" },
      ]);
      const pages = yield* (yield* SiteAudits).crawlPages(runId, 0);
      expect(pages).toMatchObject([
        { url: "https://example.com/", status: "completed" },
        { url: "https://example.com/one", status: "completed" },
      ]);
    }).pipe(
      Effect.provide(
        layerWith({
          "https://example.com/": html('<a href="/one">one</a>'),
          "https://example.com/one": html("<p>one</p>"),
        }),
      ),
    ),
  );

  it.effect("keeps a robots rule that does not start with a slash", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* stepsToEnd(runId);
      const pages = yield* (yield* SiteAudits).crawlPages(runId, 0);
      expect(pages[1]).toMatchObject({ url: "https://example.com/x/deny", status: "blocked" });
    }).pipe(
      Effect.provide(
        layerWith({
          "https://example.com/": html('<a href="/x/deny">deny</a>'),
          "https://example.com/x/deny": html("<p>deny</p>"),
          "https://example.com/robots.txt": text("User-agent: *\nDisallow: *deny"),
        }),
      ),
    ),
  );

  it.effect(
    "keeps an allow rule of robots.txt between two steps without calling nextPage on blocked URLs",
    () =>
      Effect.gen(function* () {
        const { runId } = yield* purchase();
        yield* claimAuditRun(runId, 1, 0);
        const engine = yield* AuditEngine;
        const calledUrls: Array<string> = [];
        const tracking = AuditEngine.of({
          prepare: engine.prepare,
          nextPage: (input) => {
            calledUrls.push(input.crawl.queue[0] ?? "");
            return engine.nextPage(input);
          },
        });
        yield* stepsToEnd(runId).pipe(Effect.provideService(AuditEngine, tracking));
        const pages = yield* (yield* SiteAudits).crawlPages(runId, 0);
        expect(pages).toMatchObject([
          { url: "https://example.com/", status: "completed" },
          { url: "https://example.com/one", status: "blocked" },
        ]);
        expect(calledUrls).not.toContain("https://example.com/one");
      }).pipe(
        Effect.provide(
          layerWith({
            "https://example.com/": html('<a href="/one">one</a>'),
            "https://example.com/one": html("<p>one</p>"),
            "https://example.com/robots.txt": text("User-agent: *\nDisallow: /\nAllow: /$"),
          }),
        ),
      ),
  );

  it.effect("honors the crawl deadline before short-circuiting a robots-excluded URL", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      // Prepare and scan the home page so `/one` (robots-excluded) is next in the queue.
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      // Advance past the crawl deadline; the step must finish with time_limit without saving `/one`.
      yield* TestClock.adjust("2 hours");
      expect(yield* auditStep(firstAttempt(runId))).toEqual({
        kind: "finished",
        status: "completed",
      });
      const pages = yield* (yield* SiteAudits).crawlPages(runId, 0);
      expect(pages).toMatchObject([{ url: "https://example.com/", status: "completed" }]);
    }).pipe(
      Effect.provide(
        layerWith({
          "https://example.com/": html('<a href="/one">one</a>'),
          "https://example.com/one": html("<p>one</p>"),
          "https://example.com/robots.txt": text("User-agent: *\nDisallow: /\nAllow: /$"),
        }),
      ),
    ),
  );

  it.effect("stores a page that the engine marks as the last one", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      const engine = yield* AuditEngine;
      const outcome = yield* auditStep(firstAttempt(runId)).pipe(
        Effect.andThen(auditStep(firstAttempt(runId))),
        Effect.provideService(
          AuditEngine,
          AuditEngine.of({
            ...engine,
            nextPage: (input) =>
              Effect.map(engine.nextPage(input), (step) => ({ ...step, done: true })),
          }),
        ),
      );
      expect(outcome).toEqual({ kind: "continue" });
      expect(yield* (yield* SiteAudits).crawlPages(runId, 0)).toHaveLength(1);
    }).pipe(Effect.provide(layerWith({ "https://example.com/": html("<p>home</p>") }))),
  );

  it.effect("continues a stored crawl whose robots.txt is unavailable", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      // The first step stored the crawl. The test stores it again with robots.txt unavailable.
      const stored = yield* Schema.decodeUnknownEffect(StoredState)(
        (yield* runOf(runId)).crawl_state,
      );
      yield* audits.saveCrawlStep({
        ...firstAttempt(runId),
        position: 1,
        state: { ...stored, crawl: { ...stored.crawl, robotsState: "unavailable" } },
        progress: {},
        page: null,
        newUrls: [],
      });
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      const pages = yield* audits.crawlPages(runId, 0);
      expect(pages[0]).toMatchObject({ url: "https://example.com/", status: "blocked" });
    }).pipe(Effect.provide(layerWith({ "https://example.com/": html("<p>home</p>") }))),
  );

  it.effect("fails the run when the stored crawl does not decode", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* (yield* SiteAudits).saveCrawlStep({
        ...firstAttempt(runId),
        position: 0,
        state: { context: "broken" },
        progress: {},
        page: null,
        newUrls: [],
      });
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "finished", status: "failed" });
      expect((yield* runOf(runId)).status).toBe("failed");
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("a failed write of a step", () => {
  const routes = { "https://example.com/": html("<p>home</p>") };

  it.effect("returns a database error of a step write and continues after a conflict", () => {
    const faults: Faults = { saveCrawlStep: null, finishRun: null };
    return Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      faults.saveCrawlStep = databaseError;
      expect(yield* Effect.flip(auditStep(firstAttempt(runId)))).toEqual(databaseError);
      faults.saveCrawlStep = conflict;
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
    }).pipe(Effect.provide(faultyLayer(faults, routes)));
  });

  it.effect("returns a database error of the last write and finishes after a conflict", () => {
    const faults: Faults = { saveCrawlStep: null, finishRun: null };
    return Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      expect(yield* auditStep(firstAttempt(runId))).toEqual({ kind: "continue" });
      faults.finishRun = databaseError;
      expect(yield* Effect.flip(auditStep(firstAttempt(runId)))).toEqual(databaseError);
      faults.finishRun = conflict;
      expect(yield* auditStep(firstAttempt(runId))).toEqual({
        kind: "finished",
        status: "completed",
      });
    }).pipe(Effect.provide(faultyLayer(faults, routes)));
  });
});

describe("a database error while a run fails", () => {
  /** Runs `step` while the write of the failure fails, and then one more time. */
  const repeated = <E, R>(
    faults: Faults,
    runId: string,
    step: Effect.Effect<{ readonly kind: string }, E, R>,
  ) =>
    Effect.gen(function* () {
      faults.finishRun = databaseError;
      expect(yield* Effect.flip(step)).toEqual(databaseError);
      expect((yield* runOf(runId)).status).toBe("running");
      faults.finishRun = null;
      yield* step;
      expect((yield* runOf(runId)).status).toBe("failed");
    });

  it.effect.each([
    { name: "an order whose URL is not an audit page", url: "https://example.com/logout" },
    { name: "a skip of the first step", url: "https://example.com/" },
  ])("reaches the workflow for $name", ({ url }) => {
    const faults: Faults = { saveCrawlStep: null, finishRun: null };
    return Effect.gen(function* () {
      const { runId } = yield* purchase(url);
      yield* claimAuditRun(runId, 1, 0);
      const claimed = firstAttempt(runId);
      yield* repeated(
        faults,
        runId,
        url === "https://example.com/" ? skipAuditPage(claimed, "timeout") : auditStep(claimed),
      );
    }).pipe(Effect.provide(faultyLayer(faults, {})));
  });

  it.effect("reaches the workflow for a stored crawl that does not decode", () => {
    const faults: Faults = { saveCrawlStep: null, finishRun: null };
    return Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* (yield* SiteAudits).saveCrawlStep({
        ...firstAttempt(runId),
        position: 0,
        state: { context: "broken" },
        progress: {},
        page: null,
        newUrls: [],
      });
      yield* repeated(faults, runId, auditStep(firstAttempt(runId)));
    }).pipe(Effect.provide(faultyLayer(faults, {})));
  });

  it.effect("reaches the workflow for a claim that passes the attempt limit", () => {
    const faults: Faults = { saveCrawlStep: null, finishRun: null };
    return Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* Effect.forEach([1, 2, 3], (attempt) => claimAuditRun(runId, attempt, 0));
      yield* repeated(faults, runId, claimAuditRun(runId, 4, 0));
    }).pipe(Effect.provide(faultyLayer(faults, {})));
  });

  it.effect("does not stop the rescue pass, which reports only the runs that it failed", () => {
    const spent = Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* Effect.forEach([1, 2, 3], (attempt) => claimAuditRun(runId, attempt, 0));
      return runId;
    });
    return Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const broken = yield* spent;
      // The pass takes the oldest run first, so it continues after the failed write.
      yield* TestClock.adjust("1 millis");
      const other = yield* spent;
      yield* TestClock.adjust("65 minutes");
      const pass = rescueAuditRuns.pipe(
        Effect.provideService(
          SiteAudits,
          SiteAudits.of({
            ...audits,
            finishRun: (runId, ...rest) =>
              runId === broken ? Effect.fail(databaseError) : audits.finishRun(runId, ...rest),
          }),
        ),
      );
      const first = yield* pass;
      expect(first.failed).toEqual([other]);
      // The write can also commit without an answer, so both runs free their slot and container.
      expect(first.abandoned).toEqual([broken, other]);
      expect((yield* runOf(broken)).status).toBe("running");
      expect((yield* rescueAuditRuns).failed).toEqual([broken]);
      expect((yield* runOf(broken)).status).toBe("failed");
    }).pipe(Effect.provide(layerWith({})));
  });
});

describe("the end of a run that must stop", () => {
  const layer = Layer.mergeAll(
    auditLayer(),
    reportStoreLayer.pipe(Layer.provide(Layer.succeed(DocumentBucket, memoryBucket(new Map())))),
  );
  const attempt = (runId: string, number: number) => ({ runId, generation: 0, attempt: number });
  const claims = (runId: string, last: number) =>
    Effect.forEach(Arr.range(1, last), (number) => claimAuditRun(runId, number, 0));
  const put = (runId: string, number: number, report: string) =>
    Effect.flatMap(ReportStore, (store) =>
      store.putOnce(runId, { generation: 0, attempt: number }, report),
    );
  /** The run after its end: the status, the error, and if D1 has a digest. */
  const result = (runId: string) =>
    Effect.map(runOf(runId), (run) => [run.status, run.error, run.report_sha256 !== null]);
  const timedOut = ["failed", failureMessage("timeout"), false];

  it.effect("finishes with the report of the attempt, also of the last one", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claims(runId, 3);
      yield* put(runId, 3, yield* reportText(1));
      expect(yield* endAuditRun(attempt(runId, 3), "timeout")).toEqual(Option.some("completed"));
      expect(yield* result(runId)).toEqual(["completed", null, true]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails without a report, or with the report of an earlier attempt", () =>
    Effect.gen(function* () {
      const without = yield* purchase();
      yield* claims(without.runId, 1);
      expect(yield* endAuditRun(attempt(without.runId, 1), "timeout")).toEqual(
        Option.some("failed"),
      );
      expect(yield* result(without.runId)).toEqual(timedOut);
      const earlier = yield* purchase();
      yield* claims(earlier.runId, 2);
      yield* put(earlier.runId, 1, yield* reportText(1));
      yield* endAuditRun(attempt(earlier.runId, 2), "timeout");
      expect(yield* result(earlier.runId)).toEqual(timedOut);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails with a report that its owner cannot read, or that has no scanned page", () =>
    Effect.gen(function* () {
      for (const report of ["broken", '{"coverage":{"scanned":1}}', yield* reportText(0)]) {
        const { runId } = yield* purchase();
        yield* claims(runId, 1);
        yield* put(runId, 1, report);
        yield* endAuditRun(attempt(runId, 1), "timeout");
        expect(yield* result(runId)).toEqual(timedOut);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finishes an abandoned run with its stored report in the rescue pass", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claims(runId, 3);
      yield* put(runId, 3, yield* reportText(1));
      yield* TestClock.adjust("65 minutes");
      const rescue = yield* rescueAuditRuns;
      expect(yield* result(runId)).toEqual(["completed", null, true]);
      expect([rescue.abandoned, rescue.completed, rescue.failed]).toEqual([[runId], [runId], []]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps an abandoned run for the next pass when the store does not answer", () =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      const kept = yield* purchase();
      yield* claims(kept.runId, 3);
      yield* put(kept.runId, 3, yield* reportText(1));
      yield* TestClock.adjust("1 millis");
      const other = yield* purchase();
      yield* claims(other.runId, 3);
      yield* TestClock.adjust("65 minutes");
      const down = new ScanDocumentError({ scanId: "key", reason: "storage", message: "down" });
      const first = yield* rescueAuditRuns.pipe(
        Effect.provideService(ReportStore, {
          ...store,
          readOwn: (runId, claim) =>
            runId === kept.runId ? Effect.fail(down) : store.readOwn(runId, claim),
        }),
      );
      expect([first.completed, first.failed]).toEqual([[], [other.runId]]);
      expect(yield* result(kept.runId)).toEqual(["running", null, false]);
      expect((yield* rescueAuditRuns).completed).toEqual([kept.runId]);
    }).pipe(Effect.provide(layer)),
  );

  const noAnswer = (readOwn: ReportStore["Service"]["readOwn"]) =>
    Effect.flatMap(ReportStore, (store) =>
      Effect.provideService(rescueAuditRuns, ReportStore, { ...store, readOwn }),
    );
  const storageDown = noAnswer(() =>
    Effect.fail(new ScanDocumentError({ scanId: "key", reason: "storage", message: "down" })),
  );

  it.effect("fails an abandoned run when the store does not answer for a day", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claims(runId, 3);
      yield* TestClock.adjust("1439 minutes");
      const early = yield* storageDown;
      expect([early.abandoned, early.failed]).toEqual([[runId], []]);
      yield* TestClock.adjust("1 minute");
      expect((yield* storageDown).failed).toEqual([runId]);
      expect(yield* result(runId)).toEqual(["failed", failureMessage("abandoned"), false]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads no more reports after two minutes without an answer, and handles each run", () =>
    Effect.gen(function* () {
      const runs = yield* Effect.replicateEffect(purchase(), 6);
      yield* Effect.forEach(runs, ({ runId }) => claims(runId, 1));
      yield* TestClock.adjust("65 minutes");
      const reads = yield* Ref.make(0);
      const rescue = yield* noAnswer(() =>
        Ref.update(reads, (count) => count + 1).pipe(
          Effect.andThen(TestClock.adjust("30 seconds")),
          Effect.andThen(
            Effect.fail(new ScanDocumentError({ scanId: "key", reason: "storage", message: "" })),
          ),
        ),
      );
      expect(yield* Ref.get(reads)).toBe(4);
      expect(rescue.restart).toHaveLength(6);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves a run alone that stores a page while the rescue looks at it", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claims(runId, 3);
      yield* TestClock.adjust("65 minutes");
      const services = yield* Effect.context<SiteAudits | ReportStore | AuditEngine>();
      const rescue = yield* noAnswer(() =>
        auditStep(attempt(runId, 3)).pipe(
          Effect.provideContext(services),
          Effect.orDie,
          Effect.as(Option.none()),
        ),
      );
      expect([rescue.abandoned, rescue.failed, rescue.restart]).toEqual([[], [], []]);
      const run = yield* runOf(runId);
      expect([run.status, run.crawl_position]).toEqual(["running", 1]);
    }).pipe(Effect.provide(layerWith({ "https://example.com/": html("<p>home</p>") }))),
  );

  it.effect("finishes an abandoned run with its stored report when attempts are left", () =>
    Effect.gen(function* () {
      const stored = yield* purchase();
      yield* claims(stored.runId, 2);
      yield* put(stored.runId, 2, yield* reportText(1));
      yield* TestClock.adjust("1 millis");
      const earlier = yield* purchase();
      yield* claims(earlier.runId, 2);
      yield* put(earlier.runId, 1, yield* reportText(1));
      yield* TestClock.adjust("65 minutes");
      const restarts = (rescue: Rescue) => Arr.map(rescue.restart, (start) => start.run.id);
      expect(restarts(yield* storageDown)).toEqual([stored.runId, earlier.runId]);
      const rescue = yield* rescueAuditRuns;
      expect([rescue.abandoned, rescue.completed, restarts(rescue)]).toEqual([
        [stored.runId],
        [stored.runId],
        [earlier.runId],
      ]);
      expect(yield* result(stored.runId)).toEqual(["completed", null, true]);
      expect(yield* result(earlier.runId)).toEqual(["running", null, false]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not wait longer than 30 seconds for a store that gives no answer", () => {
    const silent = { ...memoryBucket(new Map()), version: () => Effect.never };
    return Effect.gen(function* () {
      const read = yield* Effect.forkChild(
        Effect.flatMap(ReportStore, (store) =>
          Effect.flip(store.readOwn("run", { generation: 0, attempt: 1 })),
        ),
      );
      yield* TestClock.adjust("30 seconds");
      expect(read.pollUnsafe()).toMatchObject({ value: { reason: "storage" } });
    }).pipe(
      Effect.provide(reportStoreLayer.pipe(Layer.provide(Layer.succeed(DocumentBucket, silent)))),
    );
  });

  it.effect("ends an abandoned run of a refunded order, which cannot start again", () =>
    Effect.gen(function* () {
      const refunded = Effect.gen(function* () {
        const { orderId, runId } = yield* purchase();
        yield* claims(runId, 1);
        yield* (yield* SiteAudits).applyEvent({
          kind: "refunded",
          eventId: `evt_refund_${runId}`,
          paymentIntentId: `pi_${orderId}`,
        });
        return runId;
      });
      const stored = yield* refunded;
      yield* put(stored, 1, yield* reportText(1));
      yield* TestClock.adjust("1 millis");
      const empty = yield* refunded;
      yield* TestClock.adjust("65 minutes");
      const rescue = yield* rescueAuditRuns;
      expect(rescue).toEqual({
        abandoned: [stored, empty],
        completed: [stored],
        failed: [empty],
        restart: [],
      });
      expect((yield* rescueAuditRuns).abandoned).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("changes nothing for a late attempt that lost the run", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claims(runId, 1);
      yield* put(runId, 1, yield* reportText(1));
      yield* claimAuditRun(runId, 2, 0);
      expect(yield* endAuditRun(attempt(runId, 1), "timeout")).toEqual(Option.none());
      expect(yield* result(runId)).toEqual(["running", null, false]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("a report that is stored while another instance fails the run", () => {
  const layer = Layer.mergeAll(
    auditLayer(),
    Layer.mergeAll(reportStoreLayer, auditReportsLayer).pipe(
      Layer.provide(Layer.succeed(DocumentBucket, memoryBucket(new Map()))),
    ),
    localAuditEngine(scanOptions).pipe(
      Layer.provideMerge(makeNetwork({ "https://example.com/": html("<p>home</p>") }).layer),
    ),
  );
  type Services = SiteAudits | ReportStore | AuditEngine;
  const last = (runId: string) => ({ runId, generation: 0, attempt: 3 });
  const state = (runId: string) =>
    Effect.map(runOf(runId), (run) => [run.status, run.error, run.report_sha256 !== null]);
  const failed = ["failed", failureMessage("timeout"), false];

  /** The last attempt of a paid run. */
  const lastAttempt = Effect.gen(function* () {
    const bought = yield* purchase();
    yield* Effect.forEach([1, 2, 3], (number) => claimAuditRun(bought.runId, number, 0));
    return bought;
  });

  /** Ends the run of `claimed`. `meanwhile` runs after the first look in the store. */
  const endWhile = (
    claimed: ReturnType<typeof last>,
    meanwhile: Effect.Effect<unknown, unknown, Services>,
  ) =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      const services = yield* Effect.context<Services>();
      const reads = yield* Ref.make(0);
      return yield* endAuditRun(claimed, "timeout").pipe(
        Effect.provideService(ReportStore, {
          ...store,
          readOwn: (...own) =>
            Effect.gen(function* () {
              const found = yield* store.readOwn(...own);
              if ((yield* Ref.getAndUpdate(reads, (count) => count + 1)) === 0) {
                yield* meanwhile.pipe(Effect.provideContext(services), Effect.orDie);
              }
              return found;
            }),
        }),
      );
    });

  const put = (claimed: ReturnType<typeof last>, scanned: number) =>
    Effect.gen(function* () {
      const text = yield* reportText(scanned);
      yield* (yield* ReportStore).putOnce(claimed.runId, claimed, text);
    });

  it.effect("completes the run when the report comes before the failure", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      expect(yield* endWhile(last(runId), put(last(runId), 1))).toEqual(Option.some("completed"));
      expect(yield* state(runId)).toEqual(["completed", null, true]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("completes the run when the report comes after the failure", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      const store = yield* ReportStore;
      const services = yield* Effect.context<Services>();
      const outcomes = yield* stepsToEnd(runId, 3).pipe(
        Effect.provideService(ReportStore, {
          ...store,
          putOnce: (...report) =>
            Effect.andThen(
              endAuditRun(last(runId), "timeout").pipe(
                Effect.provideContext(services),
                Effect.orDie,
              ),
              store.putOnce(...report),
            ),
        }),
      );
      expect(Arr.last(outcomes)).toEqual(Option.some({ kind: "finished", status: "completed" }));
      const run = yield* runOf(runId);
      const report = Option.getOrThrow(yield* (yield* AuditReports).read(runId, 0));
      expect([run.status, run.error]).toEqual(["completed", null]);
      expect(Option.map(Option.fromNullishOr(run.report_sha256), hex)).toEqual(
        Option.some(hex(yield* sha256(utf8(yield* toJson(report))))),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("completes the run in the rescue when the two instances stopped", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      yield* endAuditRun(last(runId), "timeout");
      yield* put(last(runId), 1);
      yield* TestClock.adjust("59 minutes");
      const rescue = yield* rescueAuditRuns;
      expect([rescue.completed, rescue.abandoned, rescue.restart]).toEqual([[runId], [], []]);
      expect(yield* state(runId)).toEqual(["completed", null, true]);
      expect((yield* rescueAuditRuns).completed).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds the report of a run behind many other failed runs", () =>
    Effect.gen(function* () {
      yield* Effect.replicateEffect(
        Effect.gen(function* () {
          const { runId } = yield* lastAttempt;
          yield* endAuditRun(last(runId), "timeout");
        }),
        MAX_FAILED_RUNS,
      );
      yield* TestClock.adjust("1 minute");
      const { runId } = yield* lastAttempt;
      yield* endAuditRun(last(runId), "timeout");
      yield* put(last(runId), 1);
      const pass = Effect.andThen(TestClock.adjust("5 minutes"), rescueAuditRuns);
      const passes = [yield* pass, yield* pass];
      expect(Arr.flatMap(passes, ({ completed }) => completed)).toEqual([runId]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not look at a run that failed more than an hour ago, or without a report", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      yield* endAuditRun(last(runId), "timeout");
      expect((yield* rescueAuditRuns).completed).toEqual([]);
      yield* put(last(runId), 1);
      yield* TestClock.adjust("61 minutes");
      expect((yield* rescueAuditRuns).completed).toEqual([]);
      expect(yield* state(runId)).toEqual(failed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the failure for a report without a scanned page", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      expect(yield* endWhile(last(runId), put(last(runId), 0))).toEqual(Option.some("failed"));
      expect(yield* state(runId)).toEqual(failed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the failure when the order gets a refund", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* lastAttempt;
      const refund = Effect.flatMap(SiteAudits, (audits) =>
        audits.applyEvent({
          kind: "refunded",
          eventId: "evt_refund",
          paymentIntentId: `pi_${orderId}`,
        }),
      );
      const end = endWhile(last(runId), Effect.andThen(put(last(runId), 1), refund));
      expect(yield* end).toEqual(Option.some("failed"));
      expect(yield* state(runId)).toEqual(failed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves a run that its owner started again alone", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      const audits = yield* SiteAudits;
      const owner = yield* ownerHash(Str.repeat("r", 48));
      const ended = yield* endWhile(firstAttempt(runId), put(firstAttempt(runId), 1)).pipe(
        Effect.provideService(
          SiteAudits,
          SiteAudits.of({
            ...audits,
            finishRun: (...finish) =>
              Effect.tap(audits.finishRun(...finish), () => audits.retryRun(orderId, owner)),
          }),
        ),
      );
      expect(ended).toEqual(Option.some("failed"));
      const run = yield* runOf(runId);
      expect([run.status, run.generation, run.report_sha256]).toEqual(["queued", 1, null]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the failure when the store does not answer the second time", () =>
    Effect.gen(function* () {
      const { runId } = yield* lastAttempt;
      const store = yield* ReportStore;
      const down = new ScanDocumentError({ scanId: "key", reason: "storage", message: "down" });
      const ended = yield* Effect.flatMap(Ref.make(false), (asked) =>
        endAuditRun(last(runId), "timeout").pipe(
          Effect.provideService(ReportStore, {
            ...store,
            readOwn: () =>
              Effect.flatMap(Ref.getAndSet(asked, true), (again) =>
                again ? Effect.fail(down) : Effect.succeedNone,
              ),
          }),
        ),
      );
      expect(ended).toEqual(Option.some("failed"));
    }).pipe(Effect.provide(layer)),
  );
});

describe("the end of an instance that got no slot", () => {
  const timeOut = (runId: string, attempt: number) =>
    failUnclaimedRun({ runId, generation: 0, attempt }, "queue_timeout");

  it.effect("leaves the place to the same attempt number of a retry by the owner", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* purchase();
      const audits = yield* SiteAudits;
      yield* claimAuditRun(runId, 1, 0);
      yield* failAuditRun(firstAttempt(runId), "abandoned");
      yield* audits.retryRun(orderId, yield* ownerHash(Str.repeat("r", 48)));
      // A late rescue and the retry both have attempt 2, in another generation.
      expect(yield* timeOut(runId, 2)).toBe(false);
      expect((yield* runOf(runId)).status).toBe("queued");
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("frees the place of a rescue when a refund ended the order of a running run", () =>
    Effect.gen(function* () {
      const { orderId, runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* (yield* SiteAudits).applyEvent({
        kind: "refunded",
        eventId: "evt_refund",
        paymentIntentId: `pi_${orderId}`,
      });
      expect(yield* timeOut(runId, 2)).toBe(true);
      expect((yield* runOf(runId)).attempts).toBe(1);
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("the skip of a page", () => {
  it.effect("does not fail a run whose first step another instance stored", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      const audits = yield* SiteAudits;
      const services = yield* Effect.context<SiteAudits | ReportStore | AuditEngine>();
      yield* claimAuditRun(runId, 1, 0);
      const skipped = yield* skipAuditPage(firstAttempt(runId), "runner_stopped", 0).pipe(
        Effect.provideService(
          SiteAudits,
          SiteAudits.of({
            ...audits,
            // The other instance stores its first step between the read and the write of the skip.
            finishRun: (...finish) =>
              Effect.andThen(
                auditStep(firstAttempt(runId)).pipe(Effect.provideContext(services), Effect.orDie),
                audits.finishRun(...finish),
              ),
          }),
        ),
      );
      expect(skipped).toEqual({ kind: "continue" });
      const run = yield* runOf(runId);
      expect([run.status, run.crawl_position]).toEqual(["running", 1]);
    }).pipe(Effect.provide(layerWith({ "https://example.com/": html("<p>home</p>") }))),
  );

  it.effect("stops for a run that is not running or does not exist", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* stepsToEnd(runId);
      const pagesBefore = yield* (yield* SiteAudits).crawlPages(runId, 0);
      for (const id of [runId, "00000000-0000-4000-8000-000000000000"]) {
        expect(yield* skipAuditPage(firstAttempt(id), "runner_stopped")).toEqual({
          kind: "stop",
          reason: "not_running",
        });
      }
      expect(yield* (yield* SiteAudits).crawlPages(runId, 0)).toEqual(pagesBefore);
    }).pipe(Effect.provide(layerWith({ "https://example.com/": html("<p>home</p>") }))),
  );

  it.effect("fails the run with the reason of the skip on the first step", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      expect(yield* skipAuditPage(firstAttempt(runId), "timeout")).toEqual({
        kind: "finished",
        status: "failed",
      });
      expect((yield* runOf(runId)).error).toBe(failureMessage("timeout"));
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("the times of the rescue pass", () => {
  const restarted = Effect.map(rescueAuditRuns, (rescue) =>
    Arr.map(rescue.restart, (start) => start.run.id),
  );

  it.effect("restarts a running run after exactly 65 minutes without a step", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* claimAuditRun(runId, 1, 0);
      yield* TestClock.adjust("10 minutes");
      expect(yield* restarted).toEqual([]);
      yield* TestClock.adjust("54 minutes");
      expect(yield* restarted).toEqual([]);
      yield* TestClock.adjust("1 minute");
      expect(yield* restarted).toEqual([runId]);
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("restarts a queued run after exactly 5 minutes without a claim", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase();
      yield* TestClock.adjust("4 minutes");
      expect(yield* restarted).toEqual([]);
      yield* TestClock.adjust("1 minute");
      expect(yield* restarted).toEqual([runId]);
    }).pipe(Effect.provide(layerWith({}))),
  );
});
