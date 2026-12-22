import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { Scanning } from "@isagentready/db/Scanning";
import type { TransportOptions } from "@isagentready/outbound-transport";
import { deliverEmail, deliverWebhook } from "../src/Deliveries.ts";
import { DnsLookupFailed } from "../src/DnsOwnership.ts";
import { evaluateRun } from "../src/Evaluation.ts";
import { runSiteAlarm, waitingRunMessages } from "../src/Jobs.ts";
import { recheckOwnership } from "../src/OwnershipChecks.ts";
import { channels, deliveryId, runWithScan } from "./delivery-helpers.ts";
import { DAY, completedScan, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

/** The header names of the first request. */
const headerNames = (requests: ReadonlyArray<{ readonly options: TransportOptions | undefined }>) =>
  Arr.map(
    Arr.head(requests).pipe(
      Option.flatMap((request) => Option.fromNullishOr(request.options?.headers)),
      Option.getOrElse(() => []),
    ),
    ([name]) => name,
  );

describe("Evaluation", () => {
  // Port of notifications_test.exs "evaluation creates one edge alert and one delivery per verified channel"
  // and "MCP events follow regression and recovery edges exactly once".
  it.effect("creates one alert per edge with one delivery per verified channel", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("edges.example.com");
      yield* channels(setup.site.id);
      const failing = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const first = yield* evaluateRun({ siteId: setup.site.id, runId: failing.id });
      expect(first.kind).toBe("evaluated");
      expect(
        first.kind === "evaluated" ? [first.run.conclusion, first.deliveries.length] : [],
      ).toEqual(["failure", 2]);
      expect((yield* evaluateRun({ siteId: setup.site.id, runId: failing.id })).kind).toBe(
        "already_evaluated",
      );
      const stillFailing = yield* runWithScan(setup, 3 * DAY, [["1.1", "fail"]]);
      const second = yield* evaluateRun({ siteId: setup.site.id, runId: stillFailing.id });
      expect(second.kind === "evaluated" ? second.deliveries : ["x"]).toEqual([]);
      const passing = yield* runWithScan(setup, 4 * DAY, [["1.1", "pass"]]);
      const third = yield* evaluateRun({ siteId: setup.site.id, runId: passing.id });
      expect(
        third.kind === "evaluated" ? [third.run.conclusion, third.deliveries.length] : [],
      ).toEqual(["success", 2]);
      const alerts = yield* (yield* Monitoring).alertsForRuns(setup.site.id, [
        failing.id,
        stillFailing.id,
        passing.id,
      ]);
      expect(Arr.map(alerts, (alert) => alert.kind).sort()).toEqual(["recovery", "regression"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives one neutral notice after a correction of the rule of a required check", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("corrected.example.com");
      yield* channels(setup.site.id);
      const runs = yield* Effect.forEach([2, 3], (day) =>
        Effect.gen(function* () {
          const run = yield* runWithScan(setup, day * DAY, [["1.1", "fail"]], 80, 2);
          return yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
        }),
      );
      expect(
        Arr.map(runs, (run) =>
          run.kind === "evaluated"
            ? [run.run.conclusion, run.run.methodology_changed, run.deliveries.length]
            : [],
        ),
      ).toEqual([
        ["neutral", true, 2],
        ["neutral", true, 0],
      ]);
      const ids = Arr.flatMap(runs, (run) => (run.kind === "evaluated" ? [run.run.id] : []));
      const alerts = yield* (yield* Monitoring).alertsForRuns(setup.site.id, ids);
      expect(Arr.map(alerts, (alert) => alert.kind)).toEqual(["methodology_changed"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "later terminal runs defer until earlier schedules are evaluated".
  it.effect("waits for an active scan and for an earlier waiting run", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const setup = yield* verifiedSite("order.example.com");
      yield* TestClock.setTime(2 * DAY);
      const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
      const { run: early } = yield* monitoring.scheduleSite({
        site,
        methodologyVersion: "2026-10-30",
        nextRunAt: 3 * DAY,
      });
      expect(yield* evaluateRun({ siteId: setup.site.id, runId: early.id })).toEqual({
        kind: "waiting",
        reason: "scan_active",
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE scans SET status = 'running' WHERE id = ${early.scan_id}`;
      expect(yield* evaluateRun({ siteId: setup.site.id, runId: early.id })).toEqual({
        kind: "waiting",
        reason: "scan_active",
      });
      yield* (yield* Scanning).failScan(early.scan_id, "boom");
      expect(yield* waitingRunMessages()).toEqual([{ siteId: setup.site.id, runId: early.id }]);
      const late = yield* runWithScan(setup, 3 * DAY, [["1.1", "pass"]]);
      expect(yield* evaluateRun({ siteId: setup.site.id, runId: late.id })).toEqual({
        kind: "waiting",
        reason: "earlier_run_pending",
      });
      const failed = yield* evaluateRun({ siteId: setup.site.id, runId: early.id });
      expect(failed.kind === "evaluated" ? [failed.run.status, failed.run.conclusion] : []).toEqual(
        ["scan_failed", "error"],
      );
      expect((yield* evaluateRun({ siteId: setup.site.id, runId: late.id })).kind).toBe(
        "evaluated",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("evaluates a run once for two workers and knows no unknown run", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const setup = yield* verifiedSite("two-workers.example.com");
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const input = { siteId: setup.site.id, runId: run.id };
      expect((yield* evaluateRun(input)).kind).toBe("evaluated");
      // The second worker read the run before the first one stored its result.
      const second = evaluateRun(input).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          getRun: () => Effect.succeedSome(run),
        }),
      );
      expect(yield* second).toEqual({ kind: "waiting", reason: "changed" });
      expect(yield* monitoring.alertsForRuns(setup.site.id, [run.id])).toHaveLength(1);
      expect(yield* evaluateRun({ ...input, runId: setup.site.id })).toEqual({ kind: "missing" });
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "an inconclusive scan failure does not reopen an unchanged regression edge".
  it.effect("does not reopen an unchanged regression after a failed scan", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const setup = yield* verifiedSite("inconclusive.example.com");
      yield* channels(setup.site.id);
      const failing = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      yield* evaluateRun({ siteId: setup.site.id, runId: failing.id });
      yield* TestClock.setTime(3 * DAY);
      const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
      const { run: broken } = yield* monitoring.scheduleSite({
        site,
        methodologyVersion: "2026-10-30",
        nextRunAt: 4 * DAY,
      });
      yield* (yield* Scanning).failScan(broken.scan_id, "fetch failed");
      const inconclusive = yield* evaluateRun({ siteId: setup.site.id, runId: broken.id });
      expect(inconclusive.kind === "evaluated" ? inconclusive.deliveries : ["x"]).toEqual([]);
      const repeated = yield* runWithScan(setup, 4 * DAY, [["1.1", "fail"]]);
      const again = yield* evaluateRun({ siteId: setup.site.id, runId: repeated.id });
      expect(again.kind === "evaluated" ? [again.run.conclusion, again.deliveries] : []).toEqual([
        "failure",
        [],
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Deliveries", () => {
  // Port of "queued email deliveries stop when their channel is disabled or pending" and the
  // webhook variant.
  it.effect("stops a queued delivery of a channel that is not verified", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const setup = yield* verifiedSite("blocked.example.com");
      yield* channels(setup.site.id);
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      yield* sql`UPDATE monitoring_channels SET status = CASE kind WHEN 'email' THEN 'disabled' ELSE 'pending' END
        WHERE monitored_site_id = ${setup.site.id}`;
      yield* TestClock.setTime(10 * DAY);
      expect(yield* deliverEmail(deliveryId(evaluated, "email"))).toEqual({
        kind: "done",
        status: "final",
      });
      expect(yield* deliverWebhook(deliveryId(evaluated, "webhook"))).toEqual({
        kind: "done",
        status: "final",
      });
      expect(yield* sql`SELECT status, last_error FROM monitoring_deliveries ORDER BY id`).toEqual([
        { status: "failed", last_error: "channel_not_verified" },
        { status: "failed", last_error: "channel_not_verified" },
      ]);
      expect([yield* Ref.get(harness.mail), yield* Ref.get(harness.requests)]).toEqual([[], []]);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "email failure accounting survives retries and marks the terminal attempt failed".
  it.effect("retries a failed e-mail and fails it at the fifth attempt", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("mail-retry.example.com");
      yield* channels(setup.site.id);
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      const email = deliveryId(evaluated, "email");
      const id = email;
      yield* Ref.set(harness.mailFailures, 5);
      const steps = [];
      for (const attempt of Arr.range(1, 5)) {
        yield* TestClock.setTime(10 * DAY + attempt * 200_000);
        steps.push(yield* deliverEmail(id));
      }
      expect(Arr.map(steps, (step) => step.kind)).toEqual([
        "retry",
        "retry",
        "retry",
        "retry",
        "done",
      ]);
      expect(steps[4]).toEqual({ kind: "done", status: "failed" });
      expect(yield* deliverEmail(id)).toEqual({ kind: "done", status: "final" });
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "webhook delivery uses hardened POST and disables a gone receiver" and
  // "concurrent webhook workers perform one network request".
  it.effect("signs a webhook, sends it once, and disables a gone receiver", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("hook-delivery.example.com");
      yield* channels(setup.site.id);
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      const hook = deliveryId(evaluated, "webhook");
      yield* Ref.set(
        harness.replies,
        new Map([["https://receiver.example/hook", [{ status: 410 }]]]),
      );
      yield* TestClock.setTime(10 * DAY);
      const [first, second] = yield* Effect.all([deliverWebhook(hook), deliverWebhook(hook)], {
        concurrency: 2,
      });
      expect([first, second]).toContainEqual({ kind: "done", status: "failed" });
      const requests = yield* Ref.get(harness.requests);
      expect(requests).toHaveLength(1);
      expect(headerNames(requests)).toContain("x-isagentready-signature");
      expect(requests[0]?.options?.maxRedirects).toBe(0);
      const channelsAfter = yield* (yield* Monitoring).channels(setup.site.id);
      expect(
        Option.getOrUndefined(Arr.findFirst(channelsAfter, (channel) => channel.kind === "webhook"))
          ?.status,
      ).toBe("disabled");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("caps webhook retries at eight attempts", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("hook-cap.example.com");
      yield* channels(setup.site.id);
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      const hook = deliveryId(evaluated, "webhook");
      yield* Ref.set(
        harness.replies,
        new Map([["https://receiver.example/hook", [{ fail: "timeout" }]]]),
      );
      const kinds = [];
      for (const attempt of Arr.range(1, 8)) {
        yield* TestClock.setTime(10 * DAY + attempt * 200_000);
        kinds.push((yield* deliverWebhook(hook)).kind);
      }
      expect(kinds).toEqual([
        "retry",
        "retry",
        "retry",
        "retry",
        "retry",
        "retry",
        "retry",
        "done",
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Site alarm", () => {
  // Port of scheduler_test.exs "a due daily site atomically creates scan, run, jobs, quota, and drift-free next date"
  // and "duplicate scheduler execution and ineligible states create no duplicate run".
  it.effect("schedules a due slot once, takes one quota unit and moves the alarm", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("alarm.example.com");
      yield* TestClock.setTime(2 * DAY + 10 * 3600_000);
      const outcome = yield* runSiteAlarm(setup.site.id);
      expect(outcome.slot.kind).toBe("scheduled");
      expect(
        outcome.slot.kind === "scheduled"
          ? [outcome.slot.scanCreated, outcome.slot.run.scheduled_for]
          : [],
      ).toEqual([true, 2 * DAY]);
      expect(outcome.nextAlarmAt).toBeGreaterThanOrEqual(3 * DAY);
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 1, confirmed: 1 });
      expect((yield* runSiteAlarm(setup.site.id)).slot.kind).toBe("not_due");
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "quota denial defers without changing the logical scheduled slot".
  it.effect("defers on a quota denial and keeps the logical slot", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("quota.example.com");
      yield* Ref.update(harness.quota, (quota) => ({ ...quota, allow: false }));
      yield* TestClock.setTime(2 * DAY + 3 * 3600_000);
      expect((yield* runSiteAlarm(setup.site.id)).slot).toEqual({
        kind: "deferred",
        reason: "quota",
      });
      const deferred = Option.getOrThrow(yield* (yield* Monitoring).getSite(setup.site.id));
      expect([deferred.deferred_scheduled_for, deferred.next_run_at]).toEqual([
        2 * DAY,
        2 * DAY + 3 * 3600_000 + 120_000,
      ]);
      yield* Ref.update(harness.quota, (quota) => ({ ...quota, allow: true }));
      yield* TestClock.setTime(2 * DAY + 3 * 3600_000 + 120_000);
      const outcome = yield* runSiteAlarm(setup.site.id);
      expect(outcome.slot.kind === "scheduled" ? outcome.slot.run.scheduled_for : 0).toBe(2 * DAY);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "active and cooldown scans are reused without counting quota".
  it.effect("reuses a scan from the cooldown without a quota unit", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("cooldown.example.com");
      const recent = yield* completedScan(setup.website, {
        at: 2 * DAY - 60_000,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* TestClock.setTime(2 * DAY);
      const outcome = yield* runSiteAlarm(setup.site.id);
      expect(
        outcome.slot.kind === "scheduled"
          ? [outcome.slot.scanCreated, outcome.slot.run.scan_id]
          : [],
      ).toEqual([false, recent.id]);
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 0, confirmed: 0 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reuses a scan from the cooldown also when the quota is full", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("cooldown-full.example.com");
      const recent = yield* completedScan(setup.website, {
        at: 2 * DAY - 60_000,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* TestClock.setTime(2 * DAY);
      yield* Ref.update(harness.quota, (quota) => ({ ...quota, allow: false }));
      expect((yield* runSiteAlarm(setup.site.id)).slot).toMatchObject({
        kind: "scheduled",
        run: { scan_id: recent.id },
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Ownership recheck", () => {
  // Port of notifications_test.exs "third exact ownership failure creates one ownership-lost alert".
  it.effect("loses the ownership at the third missing proof with one alert", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("recheck.example.com");
      yield* channels(setup.site.id);
      yield* runWithScan(setup, 2 * DAY, [["1.1", "pass"]]);
      const outcomes = [];
      for (const attempt of Arr.range(1, 3)) {
        yield* TestClock.setTime(90 * DAY + attempt * 400_000);
        outcomes.push(yield* recheckOwnership(setup.site.id));
      }
      expect(
        Arr.map(outcomes, (result) =>
          result.kind === "checked" ? result.site.status : result.kind,
        ),
      ).toEqual(["verified", "verified", "ownership_lost"]);
      const last = outcomes[2];
      expect(last?.kind === "checked" ? last.deliveries.length : 0).toBe(2);
      const events = yield* (yield* Monitoring).events(setup.site.id);
      expect(Arr.filter(events, (event) => event.kind === "ownership_lost")).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the ownership when the DNS resolvers disagree", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("disagree.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET ownership_method = 'dns' WHERE id = ${setup.site.id}`;
      yield* Ref.set(
        harness.dns,
        new Map([
          [
            "_isagentready.disagree.example.com",
            new DnsLookupFailed({ reason: "resolver_disagreement" }),
          ],
        ]),
      );
      const outcomes = [];
      for (const attempt of Arr.range(1, 3)) {
        yield* TestClock.setTime(90 * DAY + attempt * 400_000);
        outcomes.push(yield* recheckOwnership(setup.site.id));
      }
      expect(
        Arr.map(outcomes, (result) =>
          result.kind === "checked" ? [result.outcome, result.site.status] : result.kind,
        ),
      ).toEqual(
        Arr.map(Arr.range(1, 3), () => [
          { kind: "operational", reason: "resolvers_disagree" },
          "verified",
        ]),
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("renews the ownership when the exact proof is served", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const setup = yield* verifiedSite("renew.example.com");
      yield* Ref.set(
        harness.replies,
        new Map([
          [
            "https://renew.example.com/.well-known/isagentready-verification.txt",
            [{ status: 200, body: "isagentready-domain-verification=fixed\n" }],
          ],
        ]),
      );
      yield* TestClock.setTime(90 * DAY);
      const result = yield* recheckOwnership(setup.site.id);
      expect(
        result.kind === "checked" ? [result.outcome.kind, result.site.ownership_expires_at] : [],
      ).toEqual(["verified", 120 * DAY]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
