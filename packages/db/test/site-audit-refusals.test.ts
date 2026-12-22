import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { SiteAuditOrderRow, SiteAuditRunRow } from "../src/Rows.ts";
import {
  claimRefusal,
  MAX_ATTEMPTS,
  recheckRefusal,
  retryRefusal,
  SiteAudits,
} from "../src/SiteAudits.ts";
import { withDatabase } from "./support/layers.ts";

const DEADLINE = 10_000;

const paid: SiteAuditOrderRow = {
  id: "order",
  url: "https://a.example/",
  owner_hash: "owner",
  plan: "site",
  amount_cents: 1_900,
  currency: "eur",
  max_pages: 100,
  status: "paid",
  checkout_id: "checkout",
  checkout_url: null,
  payment_intent_id: "intent",
  paid_at: 1,
  recheck_deadline: DEADLINE,
  inserted_at: 1,
  updated_at: 1,
};

const refunded: SiteAuditOrderRow = { ...paid, status: "refunded" };

const first: SiteAuditRunRow = {
  id: "run-1",
  order_id: "order",
  sequence: 1,
  status: "completed",
  generation: 1,
  attempts: 1,
  progress: {},
  report_sha256: null,
  error: null,
  started_at: 1,
  completed_at: 2,
  inserted_at: 1,
  updated_at: 2,
  crawl_state: null,
  crawl_position: 0,
};

const second: SiteAuditRunRow = { ...first, id: "run-2", sequence: 2 };
const failed: SiteAuditRunRow = { ...first, status: "failed" };
const queued: SiteAuditRunRow = { ...first, status: "queued", attempts: 0 };

describe("the refusal of a recheck", () => {
  it.each([
    ["a completed first run, at the last moment", paid, [first], DEADLINE, null],
    ["a moment after the deadline", paid, [first], DEADLINE + 1, "recheck_expired"],
    ["a refunded order inside the window", refunded, [first], 1, "not_paid"],
    [
      "no completed first run",
      { ...paid, recheck_deadline: null },
      [queued],
      1,
      "initial_not_completed",
    ],
    ["a second run", paid, [first, second], 1, "recheck_used"],
  ])("%s", (_case, order, runs, now, expected) => {
    expect(Option.getOrNull(recheckRefusal({ order, runs }, now))).toBe(expected);
  });
});

describe("the refusal of a retry", () => {
  it.each([
    ["a failed run with an attempt left", paid, [{ ...failed, attempts: MAX_ATTEMPTS - 1 }], null],
    ["a refunded order with a failed run", refunded, [failed], "not_paid"],
    ["an order without a run", paid, [], "not_retryable"],
    ["a completed run", paid, [first], "not_retryable"],
    [
      "the last attempt of a recheck",
      paid,
      [first, { ...failed, id: "run-2", sequence: 2, attempts: MAX_ATTEMPTS }],
      "retry_limit",
    ],
    ["the last attempt", paid, [{ ...failed, attempts: MAX_ATTEMPTS }], "retry_limit"],
    [
      "more than the last attempt",
      paid,
      [{ ...failed, attempts: MAX_ATTEMPTS + 1 }],
      "retry_limit",
    ],
  ])("%s", (_case, order, runs, expected) => {
    expect(Option.getOrNull(retryRefusal({ order, runs }))).toBe(expected);
  });
});

describe("the refusal of a claim", () => {
  const running: SiteAuditRunRow = { ...queued, status: "running", attempts: 1 };
  it.each([
    ["a queued run", queued, paid, 1, 1, null],
    ["a running run whose job starts again", running, paid, 2, 1, null],
    ["a running run whose job starts for the first time", running, paid, 1, 1, "already_running"],
    ["an old generation", queued, paid, 1, 2, "stale_generation"],
    ["a refunded order", queued, refunded, 1, 1, "not_paid"],
    ["a completed run", first, paid, 1, 1, "already_completed"],
    ["a failed run", failed, paid, 1, 1, "already_failed"],
    [
      "the attempt after the last one",
      { ...queued, attempts: MAX_ATTEMPTS },
      paid,
      MAX_ATTEMPTS + 1,
      1,
      "retry_limit",
    ],
    [
      "more than the last attempt",
      { ...queued, attempts: MAX_ATTEMPTS + 1 },
      paid,
      MAX_ATTEMPTS + 2,
      1,
      "retry_limit",
    ],
    [
      "a late claim of an earlier attempt at the limit",
      { ...running, attempts: MAX_ATTEMPTS },
      paid,
      MAX_ATTEMPTS,
      1,
      "attempt_replaced",
    ],
  ])("%s", (_case, run, order, jobAttempt, generation, expected) => {
    expect(Option.getOrNull(claimRefusal(run, order, jobAttempt, generation))).toBe(expected);
  });
});

describe("an ignored payment event", () => {
  it.effect("is stored once and changes no order", () =>
    Effect.gen(function* () {
      const audits = yield* SiteAudits;
      const order = yield* audits.createOrder({
        url: "https://a.example/",
        ownerHash: "owner",
        plan: "standard",
        amountCents: 3_900,
        currency: "eur",
        maxPages: 100,
      });
      const stored = Effect.map(audits.getOwnedOrder(order.id, "owner"), Option.getOrThrow);
      const event = { kind: "ignored", eventId: "evt_1" } as const;
      const none = { order: Option.none(), run: Option.none() };
      expect(yield* audits.applyEvent(event)).toEqual({ duplicate: false, ...none });
      expect(yield* stored).toEqual({ order, runs: [] });
      expect(yield* audits.applyEvent(event)).toEqual({ duplicate: true, ...none });
      expect(yield* stored).toEqual({ order, runs: [] });
    }).pipe(Effect.provide(withDatabase(SiteAudits.layer))),
  );
});
