import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import {
  claimRefusal,
  MAX_FAILED_RUNS,
  RECHECK_MS,
  recheckRefusal,
  retryRefusal,
  SiteAudits,
} from "../src/SiteAudits.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(SiteAudits.layer);
const owner = Str.repeat(64)("a");
const report = new Uint8Array(32).fill(3);

/** A paid order with its first queued run. */
const paidOrder = (checkoutId = "cs_1", intent = "pi_1") =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url: "https://a.example/",
      ownerHash: owner,
      plan: "standard",
      amountCents: 3_900,
      currency: "eur",
      maxPages: 100,
    });
    yield* audits.attachCheckout(order.id, checkoutId, "https://checkout.stripe.com/c/1");
    const event = yield* audits.applyEvent({
      kind: "paid",
      eventId: `evt_${checkoutId}`,
      checkoutId,
      paymentIntentId: intent,
    });
    return { order, run: Option.getOrThrow(event.run) };
  });

describe("SiteAudits orders and events", () => {
  it.effect("returns an order only to its owner", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order } = yield* paidOrder();
      expect(Option.isSome(yield* audits.getOwnedOrder(order.id, owner))).toBe(true);
      expect(Option.isNone(yield* audits.getOwnedOrder(order.id, Str.repeat(64)("b")))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "queues the first run once for a paid event, and a repeated event changes nothing",
    () =>
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const { order, run } = yield* paidOrder();
        expect(run.sequence).toBe(1);
        const repeat = yield* audits.applyEvent({
          kind: "paid",
          eventId: "evt_cs_1",
          checkoutId: "cs_1",
          paymentIntentId: "pi_1",
        });
        expect(repeat.duplicate).toBe(true);
        const other = yield* audits.applyEvent({
          kind: "paid",
          eventId: "evt_other",
          checkoutId: "cs_1",
          paymentIntentId: "pi_1",
        });
        expect([other.duplicate, Option.isNone(other.run)]).toEqual([false, true]);
        const owned = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
        expect(owned.order.status).toBe("paid");
        expect(owned.runs).toHaveLength(1);
      }).pipe(Effect.provide(layer)),
  );

  // Two deliveries of one payment event race: one batch applies it, the other is a duplicate.
  it.effect("applies one of two racing deliveries of an event", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const order = yield* audits.createOrder({
        url: "https://a.example/",
        ownerHash: owner,
        plan: "standard",
        amountCents: 3_900,
        currency: "eur",
        maxPages: 100,
      });
      yield* audits.attachCheckout(order.id, "cs_1", "https://checkout.stripe.com/c/1");
      const event = {
        kind: "paid",
        eventId: "evt_1",
        checkoutId: "cs_1",
        paymentIntentId: "pi_1",
      } as const;
      const results = yield* Effect.all([audits.applyEvent(event), audits.applyEvent(event)], {
        concurrency: 2,
      });
      expect(Arr.filter(results, (result) => result.duplicate)).toHaveLength(1);
      expect(yield* audits.runs(order.id)).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a refund before the payment marks the order refunded and starts no run", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const order = yield* audits.createOrder({
        url: "https://a.example/",
        ownerHash: owner,
        plan: "standard",
        amountCents: 3_900,
        currency: "eur",
        maxPages: 100,
      });
      yield* audits.attachCheckout(order.id, "cs_1", "https://checkout.stripe.com/c/1");
      yield* audits.applyEvent({ kind: "refunded", eventId: "evt_r", paymentIntentId: "pi_1" });
      const paid = yield* audits.applyEvent({
        kind: "paid",
        eventId: "evt_p",
        checkoutId: "cs_1",
        paymentIntentId: "pi_1",
      });
      const stored = Option.getOrThrow(paid.order);
      expect([stored.status, stored.payment_intent_id]).toEqual(["refunded", "pi_1"]);
      expect(Option.isNone(paid.run)).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("expires only a pending order", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order } = yield* paidOrder();
      const result = yield* audits.applyEvent({
        kind: "expired",
        eventId: "evt_x",
        checkoutId: "cs_1",
      });
      expect(Option.getOrThrow(result.order).status).toBe("paid");
      expect(Option.getOrThrow(yield* audits.getOrderByCheckout("cs_1")).id).toBe(order.id);
    }).pipe(Effect.provide(layer)),
  );
});

describe("SiteAudits runs", () => {
  it.effect("claims, finishes, opens the recheck window once, and allows one recheck", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order, run } = yield* paidOrder();
      const claimed = Option.getOrThrow(yield* audits.claimRun(run.id, 1, 0));
      expect([claimed.status, claimed.attempts]).toEqual(["running", 1]);
      expect(Option.isNone(yield* audits.claimRun(run.id, 1, 0))).toBe(true);
      const detail = Option.getOrThrow(yield* audits.getRunWithOrder(run.id));
      expect(Option.getOrNull(claimRefusal(detail.run, detail.order, 1, 0))).toBe(
        "already_running",
      );
      expect(Option.isSome(yield* audits.updateProgress(run.id, { scanned: 3 }))).toBe(true);
      expect(
        Option.isNone(
          yield* audits.updateProgress(run.id, { scanned: 4 }, { generation: 0, attempt: 2 }),
        ),
      ).toBe(true);
      expect(
        Option.isSome(
          yield* audits.updateProgress(run.id, { scanned: 5 }, { generation: 0, attempt: 1 }),
        ),
      ).toBe(true);
      yield* TestClock.setTime(1_000);
      const done = yield* audits.finishRun(run.id, { status: "completed", reportSha256: report });
      expect(done.status).toBe("completed");
      expect(Option.isNone(yield* audits.updateProgress(run.id, { scanned: 9 }))).toBe(true);
      const late = yield* Effect.flip(
        audits.finishRun(run.id, { status: "completed", reportSha256: report }),
      );
      expect(late._tag).toBe("@isagentready/db/BatchConflict");
      const owned = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
      expect(owned.order.recheck_deadline).toBe(1_000 + RECHECK_MS);
      const recheck = yield* audits.requestRecheck(order.id, owner);
      expect(recheck.sequence).toBe(2);
      const again = yield* Effect.flip(audits.requestRecheck(order.id, owner));
      expect(again._tag).toBe("@isagentready/db/BatchConflict");
      const after = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
      expect(Option.getOrNull(recheckRefusal(after, 2_000))).toBe("recheck_used");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a recheck before the first completion and after the window", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order, run } = yield* paidOrder();
      expect((yield* Effect.flip(audits.requestRecheck(order.id, owner)))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
      yield* audits.claimRun(run.id, 1, 0);
      yield* audits.finishRun(run.id, { status: "completed", reportSha256: report });
      yield* TestClock.setTime(RECHECK_MS + 1);
      expect((yield* Effect.flip(audits.requestRecheck(order.id, owner)))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
      const owned = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
      expect(Option.getOrNull(recheckRefusal(owned, RECHECK_MS + 1))).toBe("recheck_expired");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "retries a failed run up to the attempt limit, and an old generation cannot claim",
    () =>
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const { order, run } = yield* paidOrder();
        for (const generation of [0, 1, 2]) {
          const claimed = yield* audits.claimRun(run.id, generation + 1, generation);
          expect(Option.isSome(claimed)).toBe(true);
          yield* audits.finishRun(
            run.id,
            { status: "failed", error: "timeout", reportSha256: null },
            { generation, attempt: generation + 1 },
          );
          const retried = yield* audits.retryRun(order.id, owner);
          if (generation < 2) {
            expect(Option.getOrThrow(retried).generation).toBe(generation + 1);
            expect(Option.isNone(yield* audits.claimRun(run.id, 2, generation))).toBe(true);
          } else {
            expect(Option.isNone(retried)).toBe(true);
          }
        }
        const owned = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
        expect(Option.getOrNull(retryRefusal(owned))).toBe("retry_limit");
        expect(owned.order.recheck_deadline).toBeNull();
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a stale generation cannot finish a retried run", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order, run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      yield* audits.finishRun(run.id, { status: "failed", error: "x", reportSha256: null });
      yield* audits.retryRun(order.id, owner);
      yield* audits.claimRun(run.id, 2, 1);
      // The second claim names the attempt of the run, so only its generation is stale.
      for (const attempt of [1, 2]) {
        const stale = yield* Effect.flip(
          audits.finishRun(
            run.id,
            { status: "completed", reportSha256: report },
            { generation: 0, attempt },
          ),
        );
        expect(stale._tag).toBe("@isagentready/db/BatchConflict");
      }
      expect(Arr.map(yield* audits.rescueRuns(0, 0), (row) => row.id)).toEqual([run.id]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails only an attempt that no instance claimed, and counts it one time", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order, run } = yield* paidOrder();
      const fail = (generation: number, attempt: number) =>
        audits.failUnclaimed(run.id, { generation, attempt }, "no slot");
      expect(Option.isNone(yield* fail(1, 1))).toBe(true);
      expect(Option.isNone(yield* fail(0, 2))).toBe(true);
      const failed = Option.getOrThrow(yield* fail(0, 1));
      expect([failed.status, failed.error, failed.attempts]).toEqual(["failed", "no slot", 1]);
      expect(Option.isNone(yield* fail(0, 1))).toBe(true);
      // The owner can retry the run. An instance claims attempt 2, so a timeout changes nothing.
      yield* audits.retryRun(order.id, owner);
      yield* audits.claimRun(run.id, 2, 1);
      expect(Option.isNone(yield* fail(1, 2))).toBe(true);
      // Attempt 3 is a rescue that got no slot, also for a run that still shows as running.
      expect(Option.getOrThrow(yield* fail(1, 3)).attempts).toBe(3);
      expect(Option.isNone(yield* fail(1, 4))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not fail the unclaimed run of a refunded order", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { run } = yield* paidOrder();
      yield* audits.applyEvent({
        kind: "refunded",
        eventId: "evt_refund",
        paymentIntentId: "pi_1",
      });
      const claim = { generation: 0, attempt: 1 };
      expect(Option.isNone(yield* audits.failUnclaimed(run.id, claim, "no slot"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a late attempt of the same generation cannot claim or finish the run", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      expect(Option.isSome(yield* audits.claimRun(run.id, 2, 0))).toBe(true);
      expect(Option.isNone(yield* audits.claimRun(run.id, 2, 0))).toBe(true);
      const outcome = { status: "failed", error: "x", reportSha256: null } as const;
      const late = audits.finishRun(run.id, outcome, { generation: 0, attempt: 1 });
      expect((yield* Effect.flip(late))._tag).toBe("@isagentready/db/BatchConflict");
      const detail = Option.getOrThrow(yield* audits.getRunWithOrder(run.id));
      expect([detail.run.status, detail.run.attempts]).toEqual(["running", 2]);
      expect(Option.getOrNull(claimRefusal(detail.run, detail.order, 2, 0))).toBe(
        "attempt_replaced",
      );
      yield* audits.finishRun(run.id, outcome, { generation: 0, attempt: 2 });
    }).pipe(Effect.provide(layer)),
  );
});

describe("SiteAudits completeFailedRun", () => {
  const claim = { generation: 0, attempt: 1 };
  /** A paid order whose first attempt failed. */
  const failedRun = (reportSha256: Uint8Array | null = null) =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const paid = yield* paidOrder();
      yield* audits.claimRun(paid.run.id, 1, 0);
      yield* audits.finishRun(paid.run.id, { status: "failed", error: "x", reportSha256 }, claim);
      return { audits, ...paid };
    });

  it.effect("completes the failed run of the attempt and opens the recheck window one time", () =>
    Effect.gen(function* () {
      const { audits, order, run } = yield* failedRun();
      yield* TestClock.setTime(1_000);
      const done = Option.getOrThrow(yield* audits.completeFailedRun(run.id, report, claim));
      expect([done.status, done.error, done.report_sha256]).toEqual(["completed", null, report]);
      yield* TestClock.setTime(2_000);
      expect(yield* audits.completeFailedRun(run.id, report, claim)).toEqual(Option.none());
      const owned = Option.getOrThrow(yield* audits.getOwnedOrder(order.id, owner));
      expect(owned.order.recheck_deadline).toBe(1_000 + RECHECK_MS);
      expect(Arr.map(owned.runs, (row) => row.updated_at)).toEqual([1_000]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("opens one window when two calls race", () =>
    Effect.gen(function* () {
      const { audits, run } = yield* failedRun();
      const call = audits.completeFailedRun(run.id, report, claim);
      const results = yield* Effect.all([call, call], { concurrency: 2 });
      expect(Arr.filter(results, Option.isSome)).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("changes nothing for another attempt or generation, or after a retry", () =>
    Effect.gen(function* () {
      const { audits, order, run } = yield* failedRun();
      for (const other of [
        { generation: 0, attempt: 2 },
        { generation: 1, attempt: 1 },
      ]) {
        expect(yield* audits.completeFailedRun(run.id, report, other)).toEqual(Option.none());
      }
      yield* audits.retryRun(order.id, owner);
      expect(yield* audits.completeFailedRun(run.id, report, claim)).toEqual(Option.none());
      expect(Arr.map(yield* audits.runs(order.id), (row) => row.status)).toEqual(["queued"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("changes nothing for a refunded order", () =>
    Effect.gen(function* () {
      const { audits, run } = yield* failedRun();
      yield* audits.applyEvent({ kind: "refunded", eventId: "evt_r", paymentIntentId: "pi_1" });
      expect(yield* audits.completeFailedRun(run.id, report, claim)).toEqual(Option.none());
    }).pipe(Effect.provide(layer)),
  );

  it.effect("changes nothing for a failed run that has a report", () =>
    Effect.gen(function* () {
      const { audits, run } = yield* failedRun(report);
      expect(yield* audits.completeFailedRun(run.id, report, claim)).toEqual(Option.none());
    }).pipe(Effect.provide(layer)),
  );
});

describe("SiteAudits rescueRuns", () => {
  it.effect("gives the open runs, and the first failed runs without a report", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const ids: Array<string> = [];
      for (let index = 0; index < MAX_FAILED_RUNS + 3; index += 1) {
        yield* TestClock.setTime(index);
        const { run } = yield* paidOrder(`cs_${index}`, `pi_${index}`);
        yield* audits.claimRun(run.id, 1, 0);
        ids.push(run.id);
      }
      const [running, withReport, ...failed] = ids;
      yield* audits.finishRun(withReport ?? "", {
        status: "failed",
        error: "x",
        reportSha256: report,
      });
      for (const [index, id] of failed.entries()) {
        yield* TestClock.setTime(1_000 + index);
        yield* audits.finishRun(id, { status: "failed", error: "x", reportSha256: null });
      }
      const idsSince = (since: number, pass = 0) =>
        Effect.map(audits.rescueRuns(since, pass), (rows) => Arr.map(rows, (row) => row.id));
      expect(yield* idsSince(1_000)).toEqual([running, ...Arr.take(failed, MAX_FAILED_RUNS)]);
      // The next pass takes the other failed run, and the pass after it starts again.
      expect(yield* idsSince(1_000, 1)).toEqual([running, ...Arr.drop(failed, MAX_FAILED_RUNS)]);
      expect(yield* idsSince(1_000, 2)).toEqual(yield* idsSince(1_000));
      expect(yield* idsSince(1_001)).toEqual([running, ...Arr.drop(failed, 1)]);
      expect(yield* idsSince(5_000)).toEqual([running]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("SiteAudits crawl steps", () => {
  const step = (
    runId: string,
    generation: number,
    position: number,
    page: unknown,
    urls: ReadonlyArray<string>,
    from = 0,
    attempt = generation + 1,
  ) =>
    Effect.flatMap(SiteAudits, (audits) =>
      audits.saveCrawlStep({
        runId,
        generation,
        attempt,
        position,
        state: { position },
        progress: { scanned: position },
        page,
        newUrls: Arr.map(urls, (url, index) => ({ seq: from + index, url })),
      }),
    );

  it.effect("stores each step once, in order, with its page and its new URLs", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      yield* step(run.id, 0, 0, null, ["https://a.example/", "https://a.example/b"]);
      yield* step(run.id, 0, 1, { url: "https://a.example/" }, ["https://a.example/c"], 2);
      const repeated = yield* Effect.flip(
        step(run.id, 0, 1, { url: "x" }, ["https://a.example/d"], 3),
      );
      expect(repeated._tag).toBe("@isagentready/db/BatchConflict");
      const crawl = Option.getOrThrow(yield* audits.loadCrawl(run.id));
      expect([crawl.run.crawl_position, crawl.run.crawl_state, crawl.run.progress]).toEqual([
        2,
        { position: 1 },
        { scanned: 1 },
      ]);
      expect(crawl.urls).toEqual([
        "https://a.example/",
        "https://a.example/b",
        "https://a.example/c",
      ]);
      expect(yield* audits.crawlPages(run.id, 0)).toEqual([{ url: "https://a.example/" }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("applies one of two racing deliveries of the same step", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      const results = yield* Effect.all(
        [
          Effect.result(step(run.id, 0, 0, null, ["https://a.example/one"])),
          Effect.result(step(run.id, 0, 0, null, ["https://a.example/two"])),
        ],
        { concurrency: "unbounded" },
      );
      expect(Arr.map(results, (result) => result._tag).sort()).toEqual(["Failure", "Success"]);
      expect(Option.getOrThrow(yield* audits.loadCrawl(run.id)).urls).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a step of a late attempt of the same generation", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      yield* step(run.id, 0, 0, null, ["https://a.example/"]);
      yield* audits.claimRun(run.id, 2, 0);
      const late = step(run.id, 0, 1, { url: "late" }, [], 1, 1);
      expect((yield* Effect.flip(late))._tag).toBe("@isagentready/db/BatchConflict");
      yield* step(run.id, 0, 1, { url: "https://a.example/" }, [], 1, 2);
      expect(yield* audits.crawlPages(run.id, 0)).toEqual([{ url: "https://a.example/" }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a step of a finished run or an old generation, and a retry starts over", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const { order, run } = yield* paidOrder();
      yield* audits.claimRun(run.id, 1, 0);
      yield* step(run.id, 0, 0, null, ["https://a.example/"]);
      yield* audits.finishRun(run.id, { status: "failed", error: "x", reportSha256: null });
      expect((yield* Effect.flip(step(run.id, 0, 1, { url: "p" }, [])))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
      yield* audits.retryRun(order.id, owner);
      yield* audits.claimRun(run.id, 2, 1);
      for (const attempt of [1, 2]) {
        expect((yield* Effect.flip(step(run.id, 0, 0, null, [], 0, attempt)))._tag).toBe(
          "@isagentready/db/BatchConflict",
        );
      }
      const fresh = Option.getOrThrow(yield* audits.loadCrawl(run.id));
      expect([fresh.run.crawl_state, fresh.run.crawl_position, fresh.urls]).toEqual([null, 0, []]);
      yield* step(run.id, 1, 0, null, ["https://a.example/new"]);
      expect(Option.getOrThrow(yield* audits.loadCrawl(run.id)).urls).toEqual([
        "https://a.example/new",
      ]);
      expect(Option.isNone(yield* audits.loadCrawl("00000000-0000-4000-8000-000000000000"))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer)),
  );
});
