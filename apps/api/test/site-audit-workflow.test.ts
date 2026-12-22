/**
 * The audit workflow on the in-memory workflow engine. The runner gateway
 * runs the engine of the domain package on a fake network and sends each
 * answer through JSON, as the RPC of the container does. A script replaces
 * chosen answers with a runner failure or a hostile answer.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import { ownerHash } from "@isagentready/site-audits/access";
import { AuditEngine, localAuditEngine } from "@isagentready/site-audits/engine";
import { ReportStore } from "@isagentready/site-audits/runs";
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
import { admit, emptyAdmissionState, release } from "../src/scans/admission.ts";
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
};

const settings: AuditPipelineSettings = {
  ...defaultAuditPipelineSettings,
  queuePollMs: 5,
  notReadyDelayMs: 5,
  maxNotReadyTries: 3,
  limits: { pageDeadlineMs: 1_000, prepareDeadlineMs: 1_000, minIntervalMs: 0 },
};

type Override = "ok" | AuditRunnerError | { readonly _tag: "Done"; readonly value: unknown };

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
          return override._tag === "Done" ? override : yield* override;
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
