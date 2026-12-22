/**
 * The audit workflow on the in-memory workflow engine. The runner gateway
 * runs the engine of the domain package on a fake network and sends each
 * answer through JSON, as the RPC of the container does. A script replaces
 * chosen answers with a runner failure or a hostile answer.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import type { SiteAuditRunRow } from "@isagentready/db/Rows";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import { ownerHash } from "@isagentready/site-audits/access";
import { AuditEngine, localAuditEngine } from "@isagentready/site-audits/engine";
import { AuditReports } from "@isagentready/site-audits/report-storage";
import { claimAuditRun, ReportStore } from "@isagentready/site-audits/runs";
import type { AuditEngineUnavailable, InvalidAuditUrl } from "@isagentready/site-audits/errors";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine } from "effect/workflow";
import {
  fakeCheckers,
  fakeTraining,
  makeNetwork,
} from "../../../packages/site-audits/test/support/network.ts";
import {
  type AdmissionState,
  admit,
  emptyAdmissionState,
  release,
} from "../src/scans/admission.ts";
import { DeadlineExceeded, RunnerCrashed, RunnerNotReady } from "../src/scans/errors.ts";
import {
  AttemptReplaced,
  type AuditRunnerError,
  type AuditAttempt,
  AuditRunnerGateway,
  type AuditStepRequest,
} from "../src/siteAudits/engine.ts";
import { rescueAudits } from "../src/siteAudits/cron.ts";
import { AuditWorkflows, restartPayload, startPayload } from "../src/siteAudits/webhook.ts";
import {
  AuditAdmission,
  auditAdmissionPolicy,
  AuditPipelineConfig,
  type AuditPipelineSettings,
  AuditWorkflow,
  endAttempt,
  auditPipeline,
  defaultAuditPipelineSettings,
} from "../src/siteAudits/workflow.ts";
import {
  type AuditServices,
  baseAuditServices,
  makeAuditRecorder,
  memoryAuditAdmission,
} from "./support/siteAudits.ts";

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const routes = {
  "https://example.com/": html('<a href="/one">one</a> <a href="/two">two</a>'),
  "https://example.com/one": html("<p>one</p>"),
  "https://example.com/two": html("<p>two</p>"),
  "https://example.com/unreachable": "down" as const,
};

const settings: AuditPipelineSettings = {
  ...defaultAuditPipelineSettings,
  queuePollMs: 5,
  notReadyDelayMs: 5,
  maxNotReadyTries: 3,
  limits: { pageDeadlineMs: 1_000, prepareDeadlineMs: 1_000, minIntervalMs: 0 },
};

type Override =
  | "ok"
  | AuditRunnerError
  | { readonly _tag: "Done"; readonly value: unknown }
  | { readonly _tag: "InvalidAuditUrl" };

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

interface Gateway {
  readonly calls: Ref.Ref<ReadonlyArray<AuditStepRequest["step"]["kind"]>>;
  readonly stopped: Ref.Ref<ReadonlyArray<string>>;
  readonly layer: Layer.Layer<AuditRunnerGateway>;
}

/** The gateway: the local engine on the fake network, except where the script says otherwise. */
const makeGateway = (script: ReadonlyArray<Override>) =>
  Effect.gen(function* () {
    const calls = yield* Ref.make<ReadonlyArray<AuditStepRequest["step"]["kind"]>>([]);
    const stopped = yield* Ref.make<ReadonlyArray<string>>([]);
    const engine = yield* Effect.provide(
      Effect.service(AuditEngine),
      localAuditEngine({ checkers: fakeCheckers, trainingExposure: fakeTraining }).pipe(
        Layer.provide(makeNetwork(routes).layer),
      ),
    );
    const local = (request: AuditStepRequest): Effect.Effect<AuditRunnerAnswer> => {
      const step: Effect.Effect<unknown, AuditEngineUnavailable | InvalidAuditUrl> =
        request.step.kind === "prepare"
          ? engine.prepare(request.step.input)
          : engine.nextPage(request.step.input);
      return step.pipe(
        // The RPC of the container sends JSON.
        Effect.flatMap((value) => Effect.orDie(Effect.flatMap(encode(value), decode))),
        Effect.map((value): AuditRunnerAnswer => ({ _tag: "Done", value })),
        Effect.orElseSucceed((): AuditRunnerAnswer => ({ _tag: "InvalidAuditUrl" })),
      );
    };
    const layer = Layer.succeed(AuditRunnerGateway, {
      runStep: (request: AuditStepRequest) =>
        Effect.gen(function* () {
          const index = (yield* Ref.getAndUpdate(calls, (all) => [...all, request.step.kind]))
            .length;
          const override = script[index] ?? "ok";
          if (override === "ok") {
            return yield* local(request);
          }
          return override._tag === "Done" || override._tag === "InvalidAuditUrl"
            ? override
            : yield* override;
        }),
      stop: ({ runId }: AuditAttempt) => Ref.update(stopped, (all) => [...all, runId]),
    });
    return { calls, stopped, layer } satisfies Gateway;
  });

/** The audit queue in memory, one call at a time as its Durable Object runs them. */
const memoryAdmission = memoryAuditAdmission;

/** A lookup of the host object that fails before it gives an effect. */
const failedLookup = (): Effect.Effect<void> => Effect.runSync(Effect.die(new Error("no host")));

const owner = Str.repeat("w", 43);

const paidRun = (url = "https://example.com/") =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url,
      ownerHash: yield* ownerHash(owner),
      plan: "standard",
      amountCents: 3900,
      currency: "eur",
      maxPages: 100,
    });
    yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/pay/x");
    const event = yield* audits.applyEvent({
      kind: "paid",
      eventId: `evt_${order.id}`,
      checkoutId: `cs_${order.id}`,
      paymentIntentId: `pi_${order.id}`,
    });
    return Option.getOrThrow(event.run);
  });

const runWorkflow = (script: ReadonlyArray<Override>, config: AuditPipelineSettings = settings) =>
  Effect.gen(function* () {
    const run = yield* paidRun();
    const gateway = yield* makeGateway(script);
    const queue = yield* Ref.make(emptyAdmissionState);
    yield* AuditWorkflow.execute(startPayload(run)).pipe(
      Effect.provide(
        AuditWorkflow.toLayer(auditPipeline).pipe(
          Layer.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
        ),
      ),
      Effect.provideService(AuditPipelineConfig, config),
    );
    const audits = yield* SiteAudits;
    const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
    const pages = yield* audits.crawlPages(run.id, after.generation);
    return {
      run: after,
      pages,
      calls: yield* Ref.get(gateway.calls),
      stopped: yield* Ref.get(gateway.stopped),
      queue: yield* Ref.get(queue),
    };
  });

const withWorkflow = <A, E>(
  body: Effect.Effect<A, E, Exclude<AuditServices, AuditAdmission> | WorkflowEngine.WorkflowEngine>,
) =>
  Effect.flatMap(makeAuditRecorder, (recorder) =>
    body.pipe(Effect.provide(Layer.merge(baseAuditServices(recorder), WorkflowEngine.layerMemory))),
  );

const urlOf = (page: unknown): string => String(Reflect.get(Object(page), "url"));
const statusOf = (page: unknown): string => String(Reflect.get(Object(page), "status"));

describe("the audit workflow", () => {
  it.live("audits a paid run to the stored report, then frees its slot and its runner", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* runWorkflow([]);
        expect([result.run.status, result.run.attempts]).toEqual(["completed", 1]);
        expect(result.run.report_sha256?.length).toBe(32);
        expect(Arr.map(result.pages, urlOf)).toEqual([
          "https://example.com/",
          "https://example.com/one",
          "https://example.com/two",
        ]);
        expect(result.calls[0]).toBe("prepare");
        expect(result.stopped).toEqual([result.run.id]);
        expect(result.queue).toEqual(emptyAdmissionState);
      }),
    ),
  );

  it.live("waits for a runner that is not ready, and fails the run after the last try", () =>
    withWorkflow(
      Effect.gen(function* () {
        const notReady = new RunnerNotReady({ reason: "no instance" });
        const recovered = yield* runWorkflow([notReady, notReady]);
        expect(recovered.run.status).toBe("completed");
        const lost = yield* runWorkflow([notReady, notReady, notReady, notReady]);
        expect([lost.run.status, lost.run.error]).toEqual([
          "failed",
          "The audit could not complete. You can retry it.",
        ]);
        expect(lost.stopped).toEqual([lost.run.id]);
      }),
    ),
  );

  it.live("skips a page that stops the runner two times, and keeps the crawl going", () =>
    withWorkflow(
      Effect.gen(function* () {
        const crash = new RunnerCrashed({ reason: "hostile page" });
        const deadline = new DeadlineExceeded({ deadlineMs: 1_000 });
        // Call 1 prepares, call 2 scans the home page, calls 3 and 4 are the page `/one`.
        const result = yield* runWorkflow(["ok", "ok", crash, deadline]);
        expect(result.run.status).toBe("completed");
        expect(Arr.map(result.pages, (page) => [urlOf(page), statusOf(page)])).toEqual([
          ["https://example.com/", "completed"],
          ["https://example.com/one", "failed"],
          ["https://example.com/two", "completed"],
        ]);
      }),
    ),
  );

  it.live("refuses an answer that raises the page limit, as a page that stopped the runner", () =>
    withWorkflow(
      Effect.gen(function* () {
        const hostile = {
          _tag: "Done" as const,
          value: {
            crawl: {
              target: "https://example.com/",
              limit: 100_000,
              discoveredLimit: 500_000,
              queue: [],
              seen: ["https://example.com/"],
              rules: [],
              robotsState: "missing",
              reasons: [],
              truncated: false,
              scanned: 0,
              failed: 0,
              blocked: 0,
              sitemapCount: 0,
              excluded: 0,
            },
            page: null,
            done: true,
          },
        };
        const result = yield* runWorkflow(["ok", "ok", hostile, hostile]);
        expect(result.run.status).toBe("completed");
        expect(Arr.map(result.pages, statusOf)).toEqual(["completed", "failed", "completed"]);
      }),
    ),
  );

  it.live("fails a run that needs more steps than the step limit", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* runWorkflow([], { ...settings, maxSteps: 2 });
        expect(result.run.status).toBe("failed");
        expect(result.stopped).toEqual([result.run.id]);
      }),
    ),
  );

  it.live("fails a run that passes the time limit of the audit", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* runWorkflow([], { ...settings, auditDeadlineMs: -1 });
        expect([result.run.status, result.run.error]).toEqual([
          "failed",
          "The audit exceeded its time limit. You can retry it.",
        ]);
        expect(result.calls).toEqual([]);
      }),
    ),
  );

  it.live("stores one report when two instances of one run step at the same time", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const layer = AuditWorkflow.toLayer(auditPipeline).pipe(
          Layer.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
        );
        const first = startPayload(run);
        // A rescue of a run that looks abandoned starts the next attempt next to the first.
        const second = { ...first, attempt: 2, instanceId: `${run.id}-0-2` };
        yield* Effect.all([AuditWorkflow.execute(first), AuditWorkflow.execute(second)], {
          concurrency: 2,
        }).pipe(
          Effect.provide(layer),
          Effect.provideService(AuditPipelineConfig, { ...settings, capacity: 2 }),
        );
        const audits = yield* SiteAudits;
        const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
        const pages = yield* audits.crawlPages(run.id, after.generation);
        expect(after.status).toBe("completed");
        expect(Arr.map(pages, urlOf)).toEqual([
          "https://example.com/",
          "https://example.com/one",
          "https://example.com/two",
        ]);
      }),
    ),
  );

  it.live("keeps a second audit in the queue while the only slot is taken", () =>
    withWorkflow(
      Effect.gen(function* () {
        const queue = yield* Ref.make(emptyAdmissionState);
        const now = yield* Clock.currentTimeMillis;
        const policy = { capacity: 1, leaseMs: 60_000, staleMs: 60_000, maxQueued: 10 };
        yield* Ref.update(
          queue,
          (state) => admit(state, { scanId: "other-run", policy, resume: false, now }).state,
        );
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const layer = AuditWorkflow.toLayer(auditPipeline).pipe(
          Layer.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
        );
        const fiber = yield* Effect.forkChild(
          AuditWorkflow.execute(startPayload(run)).pipe(
            Effect.provide(layer),
            Effect.provideService(AuditPipelineConfig, settings),
          ),
        );
        yield* Effect.sleep("50 millis");
        const waiting = Option.getOrThrow(yield* (yield* SiteAudits).getRunWithOrder(run.id)).run;
        expect([waiting.status, (yield* Ref.get(gateway.calls)).length]).toEqual(["queued", 0]);
        yield* Ref.update(queue, (state) => release(state, "other-run"));
        yield* Fiber.join(fiber);
        const done = Option.getOrThrow(yield* (yield* SiteAudits).getRunWithOrder(run.id)).run;
        expect(done.status).toBe("completed");
      }),
    ),
  );
});

/** The next attempt of a run after a rescue: the generation stays. */
const rescued = (run: SiteAuditRunRow) => claimAuditRun(run.id, 2, run.generation);

/** The next attempt of a run after its owner retried it: a new generation. */
const retried = (run: SiteAuditRunRow) =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    yield* audits.finishRun(run.id, { status: "failed", error: "x", reportSha256: null });
    const again = Option.getOrThrow(yield* audits.retryRun(run.order_id, yield* ownerHash(owner)));
    yield* claimAuditRun(run.id, 2, again.generation);
  });

describe("an attempt that writes after the next attempt claimed the run", () => {
  const notReady = new RunnerNotReady({ reason: "no instance" });
  const crash = new RunnerCrashed({ reason: "hostile page" });

  /** Runs attempt 1. The next attempt claims the run during runner call `call`, before its answer. */
  const runLate = (
    url: string,
    script: ReadonlyArray<Override>,
    call: number,
    claimNext: typeof rescued | typeof retried,
  ) =>
    Effect.gen(function* () {
      const run = yield* paidRun(url);
      const gateway = yield* makeGateway(script);
      const inner = yield* Effect.provide(Effect.service(AuditRunnerGateway), gateway.layer);
      const services = yield* Effect.context<Exclude<AuditServices, AuditAdmission>>();
      const stored = yield* Ref.make(0);
      const reports = yield* ReportStore;
      const layer = Layer.succeed(AuditRunnerGateway, {
        ...inner,
        runStep: (request: AuditStepRequest) =>
          Effect.gen(function* () {
            if ((yield* Ref.get(gateway.calls)).length === call - 1) {
              yield* claimNext(run).pipe(Effect.provideContext(services), Effect.orDie);
            }
            return yield* inner.runStep(request);
          }),
      });
      yield* AuditWorkflow.execute(startPayload(run)).pipe(
        Effect.provide(
          AuditWorkflow.toLayer(auditPipeline).pipe(
            Layer.provide(
              Layer.merge(layer, memoryAdmission(yield* Ref.make(emptyAdmissionState))),
            ),
          ),
        ),
        Effect.provideService(ReportStore, {
          readOwn: () => Effect.succeedNone,
          putOnce: (...report) =>
            Effect.andThen(
              Ref.update(stored, (count) => count + 1),
              reports.putOnce(...report),
            ),
        }),
        Effect.provideService(AuditPipelineConfig, settings),
      );
      const audits = yield* SiteAudits;
      const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
      return {
        run: [after.status, after.error, after.attempts],
        position: after.crawl_position,
        pages: yield* audits.crawlPages(run.id, after.generation),
        calls: (yield* Ref.get(gateway.calls)).length,
        reports: yield* Ref.get(stored),
      };
    });

  const home = "https://example.com/";
  it.live.each([
    {
      name: "an invalid URL answer",
      url: home,
      script: [{ _tag: "InvalidAuditUrl" as const }],
      call: 1,
      claimNext: rescued,
      position: 0,
    },
    {
      name: "the skip of the first step, after a retry of the owner",
      url: home,
      script: [crash, crash],
      call: 2,
      claimNext: retried,
      position: 0,
    },
    {
      name: "the skip of a page",
      url: home,
      script: ["ok" as const, crash, crash],
      call: 3,
      claimNext: rescued,
      position: 1,
    },
    {
      name: "the failure after the last try without a runner",
      url: home,
      script: [notReady, notReady, notReady],
      call: 3,
      claimNext: rescued,
      position: 0,
    },
    {
      name: "a page",
      url: home,
      script: [],
      call: 2,
      claimNext: rescued,
      position: 1,
    },
    {
      name: "the report of a start that failed",
      url: "https://example.com/unreachable",
      script: [],
      call: 1,
      claimNext: rescued,
      position: 0,
    },
  ])("does not write $name", ({ url, script, call, claimNext, position }) =>
    withWorkflow(
      Effect.gen(function* () {
        expect(yield* runLate(url, script, call, claimNext)).toEqual({
          run: ["running", null, 2],
          position,
          pages: [],
          calls: call,
          reports: 0,
        });
      }),
    ),
  );

  it.live("writes the report of a start that failed when no later attempt has the run", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* runLate("https://example.com/unreachable", [], 0, rescued);
        expect([result.run[0], result.run[2], result.reports]).toEqual(["failed", 1, 1]);
      }),
    ),
  );

  it.live("does not fail a run at the attempt limit with a late claim", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const audits = yield* SiteAudits;
        yield* claimAuditRun(run.id, 1, 0);
        yield* claimAuditRun(run.id, 2, 0);
        yield* claimAuditRun(run.id, 3, 0);
        expect(yield* claimAuditRun(run.id, 2, 0)).toEqual({
          kind: "stop",
          reason: "attempt_replaced",
        });
        const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
        expect([after.status, after.error, after.attempts]).toEqual(["running", null, 3]);
      }),
    ),
  );
});

describe("a step that two events can decide", () => {
  /** The data layer that commits the write of the page `/one`, and loses the answer one time. */
  const losesAnswer = (audits: (typeof SiteAudits)["Service"], lost: Ref.Ref<number>) =>
    SiteAudits.of({
      ...audits,
      saveCrawlStep: (step) =>
        Effect.gen(function* () {
          const saved = yield* audits.saveCrawlStep(step);
          if (step.position === 2 && (yield* Ref.getAndUpdate(lost, (n) => n + 1)) === 0) {
            return yield* new DatabaseError({ operation: "test", message: "lost" });
          }
          return saved;
        }),
    });

  it.live("skips one page when the answer of the skip gets lost", () =>
    withWorkflow(
      Effect.gen(function* () {
        const crash = new RunnerCrashed({ reason: "hostile page" });
        const audits = yield* SiteAudits;
        const lost = yield* Ref.make(0);
        // Call 1 prepares, call 2 scans the home page, calls 3 and 4 are the page `/one`.
        const result = yield* runWorkflow(["ok", "ok", crash, crash]).pipe(
          Effect.provideService(SiteAudits, losesAnswer(audits, lost)),
        );
        expect(yield* Ref.get(lost)).toBeGreaterThan(0);
        expect(Arr.map(result.pages, (page) => [urlOf(page), statusOf(page)])).toEqual([
          ["https://example.com/", "completed"],
          ["https://example.com/one", "failed"],
          ["https://example.com/two", "completed"],
        ]);
      }),
    ),
  );

  it.live("counts the stops of the runner for each page", () =>
    withWorkflow(
      Effect.gen(function* () {
        const crash = new RunnerCrashed({ reason: "container restarted" });
        const audits = yield* SiteAudits;
        const lost = yield* Ref.make(0);
        // Call 3 stops on `/one` and call 4 scans it. The answer of D1 gets lost, so the same
        // step runs again. Call 5 then stops on `/two` for the first time.
        const result = yield* runWorkflow(["ok", "ok", crash, "ok", crash]).pipe(
          Effect.provideService(SiteAudits, losesAnswer(audits, lost)),
        );
        expect(yield* Ref.get(lost)).toBeGreaterThan(0);
        expect(Arr.map(result.pages, statusOf)).toEqual(["completed", "completed", "completed"]);
      }),
    ),
  );

  /** The last attempt stores its report, but the first result does not reach D1. `then` comes next. */
  const lostResult = (then: "time limit" | "no runner") =>
    withWorkflow(
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const queued = yield* paidRun();
        yield* claimAuditRun(queued.id, 1, 0);
        yield* claimAuditRun(queued.id, 2, 0);
        const run = Option.getOrThrow(yield* audits.getRunWithOrder(queued.id)).run;
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const late = yield* Ref.make(false);
        const lateCalls = yield* Ref.make(0);
        const inner = yield* Effect.provide(Effect.service(AuditRunnerGateway), gateway.layer);
        const runner = Layer.succeed(AuditRunnerGateway, {
          ...inner,
          runStep: (request: AuditStepRequest) =>
            Effect.flatMap(Ref.get(late), (isLate) =>
              isLate
                ? Effect.andThen(
                    Ref.update(lateCalls, (count) => count + 1),
                    Effect.fail(new RunnerNotReady({ reason: "no instance" })),
                  )
                : inner.runStep(request),
            ),
        });
        yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(runner, memoryAdmission(queue))),
            ),
          ),
          Effect.provideService(AuditPipelineConfig, settings),
          Effect.provideService(
            SiteAudits,
            SiteAudits.of({
              ...audits,
              finishRun: (...finish) =>
                Effect.flatMap(Ref.getAndSet(late, true), (again) =>
                  again
                    ? audits.finishRun(...finish)
                    : Effect.fail(new DatabaseError({ operation: "test", message: "down" })),
                ),
              getRunWithOrder: (runId) =>
                Effect.gen(function* () {
                  const found = yield* audits.getRunWithOrder(runId);
                  const isLate = then === "time limit" && (yield* Ref.get(late));
                  return Option.map(found, (value) =>
                    isLate ? { ...value, run: { ...value.run, started_at: 0 } } : value,
                  );
                }),
            }),
          ),
        );
        const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
        expect([after.status, after.error, after.attempts]).toEqual(["completed", null, 3]);
        // The time limit ends the run before the step asks for a runner.
        expect((yield* Ref.get(lateCalls)) === 0).toBe(then === "time limit");
        expect(after.report_sha256?.length).toBe(32);
        const report = yield* (yield* AuditReports).read(run.id, after.generation);
        expect(Option.map(report, ({ coverage }) => coverage.scanned)).toEqual(Option.some(3));
      }),
    );

  it.live("finishes the last attempt with its stored report when the time limit passes", () =>
    lostResult("time limit"),
  );

  it.live("finishes the last attempt with its stored report when no runner is ready", () =>
    lostResult("no runner"),
  );

  const oneSlot = { capacity: 1, leaseMs: 60_000, staleMs: 60_000, maxQueued: 10 };

  /** Runs an instance that reaches the longest queue wait. `meanwhile` runs after its last question. */
  const timeOut = (
    meanwhile: (
      run: SiteAuditRunRow,
      queue: Ref.Ref<AdmissionState>,
    ) => Effect.Effect<void, never, SiteAudits>,
  ) =>
    Effect.gen(function* () {
      const run = yield* paidRun();
      const audits = yield* SiteAudits;
      const gateway = yield* makeGateway([]);
      const now = yield* Clock.currentTimeMillis;
      const other = { scanId: "other-run", policy: oneSlot, resume: false, now };
      const queue = yield* Ref.make(admit(emptyAdmissionState, other).state);
      const admission = yield* Effect.provide(
        Effect.service(AuditAdmission),
        memoryAdmission(queue),
      );
      const waiting = Layer.succeed(AuditAdmission, {
        ...admission,
        acquire: (...request) =>
          Effect.tap(admission.acquire(...request), () =>
            meanwhile(run, queue).pipe(Effect.provideService(SiteAudits, audits)),
          ),
      });
      yield* AuditWorkflow.execute(startPayload(run)).pipe(
        Effect.provide(
          AuditWorkflow.toLayer(auditPipeline).pipe(
            Layer.provide(Layer.merge(gateway.layer, waiting)),
          ),
        ),
        Effect.provideService(AuditPipelineConfig, { ...settings, maxQueueWaitMs: 0 }),
      );
      const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
      return {
        run: [after.status, after.error, after.attempts],
        stopped: yield* Ref.get(gateway.stopped),
        slots: Arr.map((yield* Ref.get(queue)).slots, (slot) => slot.scanId === run.id),
        waiting: (yield* Ref.get(queue)).queue.length,
      };
    });

  it.live("fails a run that waited the longest wait for a slot, and counts its attempt", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* timeOut(() => Effect.void);
        expect(result.run).toEqual([
          "failed",
          "The audit could not complete. You can retry it.",
          1,
        ]);
        expect([result.slots, result.waiting]).toEqual([[false], 0]);
      }),
    ),
  );

  it.live("leaves the queue when the answer of its timeout gets lost", () =>
    withWorkflow(
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const calls = yield* Ref.make(0);
        const result = yield* timeOut(() => Effect.void).pipe(
          Effect.provideService(
            SiteAudits,
            SiteAudits.of({
              ...audits,
              failUnclaimed: (...claim) =>
                Effect.gen(function* () {
                  const failed = yield* audits.failUnclaimed(...claim);
                  return (yield* Ref.getAndUpdate(calls, (n) => n + 1)) === 0
                    ? yield* new DatabaseError({ operation: "test", message: "lost" })
                    : failed;
                }),
            }),
          ),
        );
        expect(yield* Ref.get(calls)).toBe(2);
        // A retry of the owner must not inherit the wait of this attempt.
        expect([result.run[0], result.run[2], result.waiting]).toEqual(["failed", 1, 0]);
      }),
    ),
  );

  it.live("leaves the queue when a refund ended the run", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* timeOut((run) =>
          Effect.flatMap(SiteAudits, (audits) =>
            audits.applyEvent({
              kind: "refunded",
              eventId: "evt_refund",
              paymentIntentId: `pi_${run.order_id}`,
            }),
          ).pipe(Effect.orDie, Effect.asVoid),
        );
        expect([result.run[2], result.waiting]).toEqual([0, 0]);
      }),
    ),
  );

  it.live("keeps the run, the slot and the runner of an instance that got the slot first", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* timeOut((run, queue) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const winner = { scanId: run.id, policy: oneSlot, resume: false, now };
            yield* Ref.update(queue, (state) => admit(release(state, "other-run"), winner).state);
            yield* Effect.orDie(claimAuditRun(run.id, 1, 0));
          }),
        );
        expect(result).toEqual({
          run: ["running", null, 1],
          stopped: [],
          slots: [true],
          waiting: 0,
        });
      }),
    ),
  );
});

describe("review findings of the audit workflow", () => {
  it.live("runs a step again after a runner stop that follows a not-ready wait", () =>
    withWorkflow(
      Effect.gen(function* () {
        const notReady = new RunnerNotReady({ reason: "no instance" });
        const crash = new RunnerCrashed({ reason: "container restarted" });
        const first = yield* runWorkflow([notReady, crash]);
        expect(first.run.status).toBe("completed");
        const page = yield* runWorkflow(["ok", notReady, crash]);
        expect(page.run.status).toBe("completed");
        expect(statusOf(page.pages[0])).toBe("completed");
      }),
    ),
  );

  it.live("frees the slot and stops the runner when a step fails after its retries", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const exit = yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
            ),
          ),
          // The report store fails: the last step dies after the crawl.
          Effect.provideService(ReportStore, {
            readOwn: () => Effect.succeedNone,
            putOnce: () => Effect.die(new Error("R2 unavailable")),
          }),
          Effect.provideService(AuditPipelineConfig, settings),
          Effect.exit,
        );
        expect(exit._tag).toBe("Failure");
        expect(yield* Ref.get(gateway.stopped)).toEqual([run.id]);
        expect(yield* Ref.get(queue)).toEqual(emptyAdmissionState);
      }),
    ),
  );

  it.live("leaves the slot to the next attempt that asked for it before the end of this one", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const admission = yield* Effect.provide(
          Effect.service(AuditAdmission),
          memoryAdmission(queue),
        );
        const nextAttempt = { runId: run.id, attempt: startPayload(run).attempt + 1 };
        const policy = auditAdmissionPolicy(settings);
        yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
            ),
          ),
          // The last step fails. The next attempt asks for the slot before this attempt ends.
          Effect.provideService(ReportStore, {
            readOwn: () => Effect.succeedNone,
            putOnce: () =>
              Effect.andThen(
                admission.acquire(nextAttempt, policy, false),
                Effect.die(new Error("R2 unavailable")),
              ),
          }),
          Effect.provideService(AuditPipelineConfig, settings),
          Effect.exit,
        );
        expect(yield* Ref.get(gateway.stopped)).toEqual([run.id]);
        expect(yield* admission.holds(run.id, policy.staleMs)).toBe(true);
        yield* admission.release(nextAttempt);
        expect(yield* admission.holds(run.id, policy.staleMs)).toBe(false);
      }),
    ),
  );

  it.live("ends without a failure of the run when a later attempt uses the runner", () =>
    withWorkflow(
      Effect.gen(function* () {
        const result = yield* runWorkflow(["ok", new AttemptReplaced()]);
        expect(result.calls.length).toBe(2);
        expect([result.run.status, result.run.error]).toEqual(["running", null]);
        expect(result.pages).toEqual([]);
      }),
    ),
  );

  it.live("ends before a step when a later attempt has the slot", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const memory = yield* Effect.provide(
          Effect.service(AuditAdmission),
          memoryAdmission(queue),
        );
        const later = { runId: run.id, attempt: startPayload(run).attempt + 1 };
        const admission = Layer.succeed(AuditAdmission, {
          ...memory,
          // The later attempt takes the slot before each step of this one.
          acquire: (attempt, policy, resume) =>
            resume
              ? Effect.andThen(
                  memory.acquire(later, policy, true),
                  memory.acquire(attempt, policy, true),
                )
              : memory.acquire(attempt, policy, resume),
        });
        yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(gateway.layer, admission)),
            ),
          ),
          Effect.provideService(AuditPipelineConfig, settings),
        );
        const after = Option.getOrThrow(yield* (yield* SiteAudits).getRunWithOrder(run.id)).run;
        expect([after.status, after.error]).toEqual(["running", null]);
        expect(yield* Ref.get(gateway.calls)).toEqual([]);
        expect(yield* memory.holds(run.id, 0)).toBe(true);
      }),
    ),
  );

  it.effect("frees the slot also when the lookup of the runner host fails at once", () =>
    Effect.gen(function* () {
      const queue = yield* Ref.make(emptyAdmissionState);
      const run = { runId: "run-1", attempt: 1 };
      yield* Effect.gen(function* () {
        const admission = yield* AuditAdmission;
        yield* admission.acquire(run, auditAdmissionPolicy(settings), false);
        yield* endAttempt(run);
      }).pipe(
        Effect.provide(memoryAdmission(queue)),
        Effect.provideService(AuditRunnerGateway, {
          runStep: () => Effect.die(new Error("no step")),
          stop: failedLookup,
        }),
      );
      expect(yield* Ref.get(queue)).toEqual(emptyAdmissionState);
    }),
  );

  it.live("stops the runner also when the audit queue does not answer the release", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const memory = yield* Effect.provide(
          Effect.service(AuditAdmission),
          memoryAdmission(yield* Ref.make(emptyAdmissionState)),
        );
        const admission = Layer.succeed(AuditAdmission, {
          ...memory,
          release: () => Effect.die(new Error("queue unavailable")),
        });
        yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(gateway.layer, admission)),
            ),
          ),
          Effect.provideService(AuditPipelineConfig, settings),
        );
        expect(yield* Ref.get(gateway.stopped)).toEqual([run.id]);
      }),
    ),
  );

  it.effect("starts a new instance for a queued run whose workflow ended before the claim", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const broken = yield* Ref.make(true);
        const memory = yield* Effect.provide(
          Effect.service(AuditAdmission),
          memoryAdmission(queue),
        );
        // The audit queue fails while `broken` is set, as in an outage of its object.
        const admission = Layer.succeed(AuditAdmission, {
          ...memory,
          acquire: (attempt, policy, resume) =>
            Effect.flatMap(Ref.get(broken), (isBroken) =>
              isBroken
                ? Effect.die(new Error("queue unavailable"))
                : memory.acquire(attempt, policy, resume),
            ),
        });
        const execute = (payload: ReturnType<typeof startPayload>) =>
          AuditWorkflow.execute(payload).pipe(
            Effect.provide(
              AuditWorkflow.toLayer(auditPipeline).pipe(
                Layer.provide(Layer.merge(gateway.layer, admission)),
              ),
            ),
            Effect.provideService(AuditPipelineConfig, settings),
            Effect.exit,
          );
        expect((yield* execute(startPayload(run)))._tag).toBe("Failure");
        yield* Ref.set(broken, false);
        yield* TestClock.adjust("10 minutes");
        const restarts = yield* Ref.make<ReadonlyArray<ReturnType<typeof startPayload>>>([]);
        yield* rescueAudits.pipe(
          Effect.provideService(AuditWorkflows, {
            start: () => Effect.void,
            restart: (queued, now) =>
              Ref.update(restarts, (all) => [...all, restartPayload(queued, now)]),
          }),
          Effect.provide(Layer.merge(gateway.layer, admission)),
        );
        const restarted = yield* Ref.get(restarts);
        expect(Arr.map(restarted, (payload) => payload.runId)).toEqual([run.id]);
        expect(restarted[0]?.instanceId).not.toBe(startPayload(run).instanceId);
        yield* execute(restarted[0] ?? startPayload(run));
        const after = Option.getOrThrow(yield* (yield* SiteAudits).getRunWithOrder(run.id)).run;
        expect(after.status).toBe("completed");
      }),
    ),
  );

  it.effect("frees the slot and the runner of a failed run when the answer of D1 gets lost", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const audits = yield* SiteAudits;
        const gateway = yield* makeGateway([]);
        yield* Effect.forEach([1, 2, 3], (attempt) => claimAuditRun(run.id, attempt, 0));
        yield* TestClock.adjust("66 minutes");
        const now = yield* Clock.currentTimeMillis;
        const policy = { capacity: 1, leaseMs: 60_000, staleMs: 60_000, maxQueued: 10 };
        const place = { scanId: run.id, attempt: 3, policy, resume: false, now };
        const queue = yield* Ref.make(admit(emptyAdmissionState, place).state);
        yield* rescueAudits.pipe(
          Effect.provideService(
            SiteAudits,
            SiteAudits.of({
              ...audits,
              finishRun: (...finish) =>
                Effect.andThen(
                  audits.finishRun(...finish),
                  Effect.fail(new DatabaseError({ operation: "test", message: "lost" })),
                ),
            }),
          ),
          Effect.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
        );
        const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
        expect(after.status).toBe("failed");
        expect(yield* Ref.get(queue)).toEqual(emptyAdmissionState);
        expect(yield* Ref.get(gateway.stopped)).toEqual([run.id]);
      }),
    ),
  );

  it.effect("does not start a second instance for a run that holds a place in the queue", () =>
    withWorkflow(
      Effect.gen(function* () {
        const run = yield* paidRun();
        const gateway = yield* makeGateway([]);
        const queue = yield* Ref.make(emptyAdmissionState);
        const policy = { capacity: 0, leaseMs: 60_000, staleMs: 600_000, maxQueued: 10 };
        yield* TestClock.adjust("10 minutes");
        const now = yield* Clock.currentTimeMillis;
        yield* Ref.update(
          queue,
          (state) => admit(state, { scanId: run.id, policy, resume: false, now }).state,
        );
        const restarts = yield* Ref.make(0);
        yield* rescueAudits.pipe(
          Effect.provideService(AuditWorkflows, {
            start: () => Effect.void,
            restart: () => Ref.update(restarts, (n) => n + 1),
          }),
          Effect.provide(Layer.merge(gateway.layer, memoryAdmission(queue))),
        );
        expect(yield* Ref.get(restarts)).toBe(0);
      }),
    ),
  );
});
