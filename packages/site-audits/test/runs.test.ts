/**
 * Port of `audit_job_test.exs` and `lifeline_test.exs`: the run lifecycle on
 * the data layer, step by step, as the audit workflow calls it.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { ownerHash } from "../src/Access.ts";
import {
  auditStep,
  claimAuditRun,
  failureMessage,
  memoryReportStore,
  type StepOutcome,
  rescueAuditRuns,
} from "../src/Runs.ts";
import { auditLayer, firstAttempt } from "./support/layers.ts";
import { localAuditEngine } from "../src/AuditEngine.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const owner = Str.repeat("r", 48);
const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

const page = {
  body: "<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>One page</h1><p>Visible content.</p></main></body></html>",
  contentType: "text/html",
};

/** A paid order for `url` with its first queued run. */
const purchase = (url: string, status: "paid" | "pending" = "paid") =>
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
    yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/1");
    if (status === "pending") {
      return { order, runId: null };
    }
    const event = yield* audits.applyEvent({
      kind: "paid",
      eventId: `evt_${order.id}`,
      checkoutId: `cs_${order.id}`,
      paymentIntentId: `pi_${order.id}`,
    });
    return { order, runId: Option.getOrThrow(event.run).id };
  });

/** Calls `auditStep` until the run finishes, as the workflow does. */
const runToEnd = (runId: string) =>
  Effect.gen(function* () {
    for (let index = 0; index < 50; index += 1) {
      const outcome: StepOutcome = yield* auditStep(firstAttempt(runId));
      if (outcome.kind !== "continue") {
        return outcome;
      }
    }
    return { kind: "stop", reason: "too_many_steps" } as const;
  });

const layerWith = (routes: Routes) =>
  Layer.mergeAll(
    auditLayer(),
    memoryReportStore,
    localAuditEngine(scanOptions).pipe(Layer.provideMerge(makeNetwork(routes).layer)),
  );

describe("the run lifecycle", () => {
  it.effect("audits a paid order, stores the report and opens the recheck window once", () =>
    Effect.gen(function* () {
      const { order, runId } = yield* purchase("https://example.com/");
      const id = runId ?? "";
      expect((yield* claimAuditRun(id, 1, 0)).kind).toBe("claimed");
      expect(yield* runToEnd(id)).toEqual({ kind: "finished", status: "completed" });
      const audits = yield* SiteAudits;
      const owned = Option.getOrThrow(
        yield* audits.getOwnedOrder(order.id, yield* ownerHash(owner)),
      );
      expect(owned.order.recheck_deadline).not.toBeNull();
      expect([owned.runs[0]?.status, owned.runs[0]?.attempts]).toEqual(["completed", 1]);
      expect(owned.runs[0]?.report_sha256).toHaveLength(32);
      expect(owned.runs[0]?.progress).toMatchObject({ scanned: 1 });
      expect(yield* claimAuditRun(id, 1, 0)).toEqual({ kind: "stop", reason: "already_completed" });
      expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "stop", reason: "not_running" });
    }).pipe(Effect.provide(layerWith({ "https://example.com/": page }))),
  );

  it.effect("fails a run without one audited page, and never runs an unpaid order", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase("https://example.com/broken");
      const id = runId ?? "";
      yield* claimAuditRun(id, 1, 0);
      expect(yield* runToEnd(id)).toEqual({ kind: "finished", status: "failed" });
      const audits = yield* SiteAudits;
      const run = Option.getOrThrow(yield* audits.getRunWithOrder(id)).run;
      expect([run.status, run.error, run.report_sha256?.length]).toEqual([
        "failed",
        failureMessage("no_pages"),
        32,
      ]);
      const unpaid = yield* purchase("https://example.com/", "pending");
      expect(unpaid.runId).toBeNull();
    }).pipe(Effect.provide(layerWith({ "https://example.com/broken": "down" }))),
  );

  it.effect("continues after a repeated step and gives the same result", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase("https://example.com/");
      const id = runId ?? "";
      yield* claimAuditRun(id, 1, 0);
      expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "continue" });
      // Two attempts of the same page step: one stores the page, the other stores nothing new.
      const both = yield* Effect.all([auditStep(firstAttempt(id)), auditStep(firstAttempt(id))], {
        concurrency: "unbounded",
      });
      expect(both[0]).toEqual({ kind: "continue" });
      yield* runToEnd(id);
      const audits = yield* SiteAudits;
      expect(yield* audits.crawlPages(id, 0)).toHaveLength(1);
      expect(Option.getOrThrow(yield* audits.getRunWithOrder(id)).run.status).toBe("completed");
    }).pipe(Effect.provide(layerWith({ "https://example.com/": page }))),
  );

  it.effect("stops a claim of a stale generation, and claims one attempt once", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase("https://example.com/");
      const id = runId ?? "";
      expect(yield* claimAuditRun(id, 1, 7)).toEqual({ kind: "stop", reason: "stale_generation" });
      yield* claimAuditRun(id, 1, 0);
      expect((yield* claimAuditRun(id, 1, 0)).kind).toBe("claimed");
      expect((yield* claimAuditRun(id, 2, 0)).kind).toBe("claimed");
      expect(yield* claimAuditRun("00000000-0000-4000-8000-000000000000", 1, 0)).toEqual({
        kind: "stop",
        reason: "not_found",
      });
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("rescueAuditRuns", () => {
  it.effect("fails an abandoned run with spent attempts and restarts the others", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const fresh = yield* purchase("https://example.com/");
      const idle = yield* purchase("https://idle.example/");
      const spent = yield* purchase("https://spent.example/");
      const freshId = fresh.runId ?? "";
      const idleId = idle.runId ?? "";
      const spentId = spent.runId ?? "";
      yield* audits.claimRun(idleId, 1, 0);
      for (const attempt of [1, 2, 3]) {
        yield* audits.claimRun(spentId, attempt, 0);
      }
      yield* TestClock.adjust("66 minutes");
      yield* audits.claimRun(freshId, 1, 0);
      const rescued = yield* rescueAuditRuns;
      expect(rescued.failed).toEqual([spentId]);
      expect(Arr.map(rescued.restart, (start) => start.run.id)).toEqual([idleId]);
      const spentRun = Option.getOrThrow(yield* audits.getRunWithOrder(spentId)).run;
      expect([spentRun.status, spentRun.error]).toEqual(["failed", failureMessage("abandoned")]);
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("restarts a queued run that waited 5 minutes for its claim", () =>
    Effect.gen(function* () {
      const { runId } = yield* purchase("https://example.com/");
      expect((yield* rescueAuditRuns).restart).toEqual([]);
      yield* TestClock.adjust("5 minutes");
      expect(Arr.map((yield* rescueAuditRuns).restart, (start) => start.run.id)).toEqual([runId]);
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("does not restart a queued run of an order that a refund ended before the claim", () =>
    Effect.gen(function* () {
      const { order, runId } = yield* purchase("https://example.com/");
      yield* (yield* SiteAudits).applyEvent({
        kind: "refunded",
        eventId: `evt_refund_${order.id}`,
        paymentIntentId: `pi_${order.id}`,
      });
      yield* TestClock.adjust("10 minutes");
      expect(runId).not.toBeNull();
      expect((yield* rescueAuditRuns).restart).toEqual([]);
    }).pipe(Effect.provide(layerWith({}))),
  );
});
