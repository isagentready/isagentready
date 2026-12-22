/**
 * The dashboard copy of each state, delivery and history item. The keys name
 * the copy of the page, so a wrong key shows a wrong message to the owner.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringEventRow, MonitoringRunRow } from "@isagentready/db/Rows";
import { monitoringText } from "@isagentready/i18n/monitoring-text";
import {
  type DashboardSnapshot,
  descriptorFor,
  loadDashboard,
  projectDashboard,
  STATUS_DESCRIPTORS,
} from "../src/Dashboard.ts";
import { recheckOwnership } from "../src/OwnershipChecks.ts";
import {
  alert,
  delivery,
  emailChannel,
  run,
  site,
  snapshot,
  withRuns,
} from "./dashboard-helpers.ts";
import { channels, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer } from "./support.ts";

const event = (
  kind: MonitoringEventRow["kind"],
  data: unknown = {},
  at = 5,
): MonitoringEventRow => ({
  id: `e-${kind}-${at}`,
  monitored_site_id: "site",
  kind,
  event_key: `key-${at}`,
  data,
  occurred_at: at,
  inserted_at: at,
});

const failed = { status: "scan_failed", conclusion: "error" } as const;
const waiting = { status: "awaiting_scan", conclusion: null, evaluated_at: null } as const;

describe("Dashboard copy", () => {
  const catalog = new Set<string>(Record.keys(monitoringText));
  const missing = (keys: ReadonlyArray<string | null>) =>
    Arr.filter(keys, (key) => key !== null && !catalog.has(key));

  it("shows only text that the message catalog holds", () => {
    const descriptors = [
      ...Record.values(STATUS_DESCRIPTORS),
      descriptorFor("methodology_changed", { action_required: true }),
      descriptorFor("methodology_changed", { practices: ["x"] }),
      descriptorFor("methodology_changed", {}),
    ];
    expect(
      missing(
        Arr.flatMap(descriptors, (item) => [
          item.renderHeadingKey,
          item.bodyKey,
          item.actionLabelKey,
        ]),
      ),
    ).toEqual([]);
    const { timeline } = projectDashboard(
      snapshot({
        events: [
          event("ownership_verified"),
          event("ownership_lost"),
          event("monitoring_paused"),
          event("monitoring_resumed"),
          event("access_email_changed"),
          event("baseline_updated", { baseline_date: "2026-10-30" }),
          event("alerts_updated", { action: "added", delivery_method: "email" }),
        ],
        runs: [
          run("r1"),
          run("r2", { conclusion: "failure" }),
          run("r3", { methodology_changed: true }),
          run("r4", failed),
          run("r5", waiting),
          run("r6"),
        ],
        alerts: [alert("a", "r6", "recovery")],
      }),
    );
    expect(timeline).toHaveLength(13);
    expect(missing(Arr.flatMap(timeline, (item) => [item.titleKey, item.bodyKey]))).toEqual([]);
  });

  it("links a state to the result that explains it", () => {
    expect(Record.map(STATUS_DESCRIPTORS, (item) => item.action)).toMatchObject({
      first_check_pending: "view_starting_result",
      check_in_progress: "view_previous_result",
      regression: "review_changes",
      recovered: "review_history",
      methodology_changed: "review_changes",
      run_failed: "view_previous_result",
    });
  });
});

describe("Dashboard snapshot", () => {
  it.effect("loads the loss of the shown episode with its deliveries", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("dashboard-lost.example.com");
      const siteId = setup.site.id;
      yield* channels(siteId);
      yield* runWithScan(setup, 2 * DAY, [["1.1", "pass"]]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET ownership_failure_count = 2 WHERE id = ${siteId}`;
      yield* TestClock.setTime(90 * DAY);
      yield* recheckOwnership(siteId);
      const loaded = yield* loadDashboard({ siteId });
      expect(loaded.latestAlert?.kind).toBe("ownership_lost");
      expect(Arr.map(loaded.deliveries, (row) => row.alert_id)).toEqual([
        loaded.latestAlert?.id,
        loaded.latestAlert?.id,
      ]);
      // A newer event takes the only place in the list: the old loss is not shown.
      yield* TestClock.adjust(1000);
      yield* (yield* Monitoring).changeSite(loaded.site, { status: "paused" }, [
        { kind: "monitoring_paused", eventKey: "pause", data: {}, occurredAt: 90 * DAY + 1000 },
      ]);
      const later = yield* loadDashboard({ siteId, eventsLimit: 1 });
      expect(Arr.map(later.events, (item) => item.kind)).toEqual(["monitoring_paused"]);
      expect([later.latestAlert, later.deliveries]).toEqual([null, []]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("finds no dashboard for an unknown site", () =>
    Effect.gen(function* () {
      const siteId = "00000000-0000-4000-8000-000000000000";
      expect(yield* Effect.flip(loadDashboard({ siteId }))).toMatchObject({
        _tag: "@isagentready/monitoring/NotFound",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Dashboard state", () => {
  it("needs a verified e-mail channel, not another verified channel", () => {
    const state = (channel: Partial<typeof emailChannel>) =>
      projectDashboard(snapshot({ channels: [{ ...emailChannel, ...channel }] })).state;
    expect(state({ status: "pending" })).toBe("configure_alerts");
    expect(state({ kind: "webhook" })).toBe("configure_alerts");
    expect(state({})).toBe("first_check_pending");
  });

  it("asks for a frequency when no schedule is set, and for a channel otherwise", () => {
    expect(projectDashboard(snapshot({ site: site({ schedule: null }) })).primaryAction).toBe(
      "choose_check_frequency",
    );
    expect(projectDashboard(snapshot({ channels: [] })).primaryAction).toBe(
      "configure_notifications",
    );
    const paused = projectDashboard(snapshot({ site: site({ status: "paused", schedule: null }) }));
    expect(paused.primaryAction).toBe("resume_monitoring");
    expect(paused.checklist[0]).toMatchObject({ complete: true, action: null });
  });

  it("keeps a failed check a failure when its conclusion is not an error", () => {
    const of = (fields: Partial<MonitoringRunRow>) =>
      projectDashboard(withRuns([run("r", fields)]));
    expect(of({ status: "scan_failed", conclusion: "success" })).toMatchObject({
      state: "run_failed",
      bodyArgs: { operation: "could_not_finish" },
    });
    expect(of({ conclusion: "error" })).toMatchObject({
      state: "run_failed",
      bodyArgs: { operation: "could_not_finish" },
    });
  });

  it("names a recovery only for the recovery alert of the latest run", () => {
    const state = (latestAlert: DashboardSnapshot["latestAlert"]) =>
      projectDashboard(withRuns([run("r2"), run("r1")], { latestAlert })).state;
    expect(state(alert("a", "r2", "recovery"))).toBe("recovered");
    expect(state(alert("a", "r2", "regression"))).toBe("healthy");
    expect(state(null)).toBe("healthy");
  });

  it("shows the first check until a comparable result exists", () => {
    const pending = projectDashboard(withRuns([run("r2", waiting), run("r1", failed)]));
    expect([pending.state, pending.displayState]).toEqual([
      "first_check_pending",
      "first_check_pending",
    ]);
    expect(pending.bodyArgs.selectedResult.newConclusion).toBe(false);
    const again = projectDashboard(withRuns([run("r2", waiting), run("r1")]));
    expect([again.state, again.displayState]).toEqual(["healthy", "check_in_progress"]);
    expect([again.badge, again.statusDescriptor.bodyKey]).toEqual([
      "on_track",
      "check_in_progress_body",
    ]);
  });

  it("does not show a check in progress for a paused site or a lost ownership", () => {
    const of = (status: "paused" | "ownership_lost") =>
      projectDashboard(withRuns([run("r", waiting)], { site: site({ status }) }));
    expect([of("paused").displayState, of("paused").bodyArgs.operation]).toEqual([
      "paused",
      "paused",
    ]);
    expect([of("ownership_lost").displayState, of("ownership_lost").bodyArgs.operation]).toEqual([
      "ownership_lost",
      "stopped_for_site_confirmation",
    ]);
  });

  it("shows only the lost ownership to a link that can verify the site again", () => {
    const lost = projectDashboard(withRuns([run("r")]), { capability: "reverify" });
    expect(lost).toMatchObject({
      state: "ownership_lost",
      displayState: "ownership_lost",
      nextCheckAt: null,
      primaryAction: "verify_site_again",
      bodyArgs: { operation: "stopped_for_site_confirmation", siteConfirmation: "lost" },
    });
    expect(lost.checklist[0]).toEqual({
      labelKey: "site_management_confirmed",
      complete: false,
      action: "verify_site_again",
    });
    expect(Arr.map(Arr.drop(lost.checklist, 1), (item) => item.complete)).toEqual([
      true,
      true,
      true,
    ]);
    expect(projectDashboard(withRuns([run("r")]), { capability: "manage" }).state).toBe("healthy");
  });
});

describe("Dashboard result", () => {
  it("gives the facts of a healthy site", () => {
    const projection = projectDashboard(withRuns([run("r")]));
    expect(projection.bodyArgs).toEqual({
      operation: "completed",
      selectedResult: { status: "on_track", checkedAt: 20, newConclusion: true },
      measurement: "current",
      standardsUpdate: null,
      siteConfirmation: "confirmed",
      paused: false,
      frequency: "every_day",
      selectedCheckCount: 1,
    });
    expect([projection.lastCheckedAt, projection.nextCheckAt]).toEqual([20, 50]);
    expect(projection.checklist).toEqual(
      Arr.map(
        [
          "site_management_confirmed",
          "starting_point_chosen",
          "email_notifications_active",
          "scheduled_checks_active",
        ],
        (labelKey) => ({ labelKey, complete: true, action: null }),
      ),
    );
  });

  it("gives the open steps of a new site", () => {
    const projection = projectDashboard(
      snapshot({ site: site({ status: "pending", schedule: null }), policy: null, channels: [] }),
    );
    expect(projection.bodyArgs).toMatchObject({
      operation: "not_started",
      siteConfirmation: "needed",
      frequency: "not_configured",
      selectedCheckCount: 0,
    });
    expect(Arr.map(projection.checklist, (item) => [item.complete, item.action])).toEqual([
      [false, "confirm_site_management"],
      [false, "choose_starting_point"],
      [false, "configure_notifications"],
      [false, "choose_check_frequency"],
    ]);
    expect(projection.lastCheckedAt).toBeNull();
  });

  it("keeps the last comparable result behind a run without one", () => {
    const of = (latest: Partial<MonitoringRunRow>) =>
      projectDashboard(
        withRuns([run("r2", latest), run("r1", { conclusion: "failure", evaluated_at: 9 })]),
      ).bodyArgs.selectedResult;
    const previous = { status: "needs_attention", checkedAt: 9, newConclusion: false };
    expect(of(failed)).toEqual(previous);
    expect(of({ conclusion: "neutral" })).toEqual(previous);
    expect(of({ methodology_changed: true })).toEqual(previous);
    expect(of({ evaluated_at: null })).toEqual({
      status: "on_track",
      checkedAt: 15,
      newConclusion: true,
    });
  });

  it("describes the practices of a methodology update", () => {
    const heading = (update: unknown) => descriptorFor("methodology_changed", update).headingKey;
    expect(heading(null)).toBe("readiness_measurement_updated");
    expect(heading({ action_required: true, practices: [] })).toBe(
      "new_ai_practices_need_attention",
    );
    expect(heading({ practices: ["x"] })).toBe("site_up_to_date_with_new_practices");
    expect(heading({ practices: [] })).toBe("ai_guidance_updated");
    expect(heading({})).toBe("ai_guidance_updated");
    expect(descriptorFor("healthy", { action_required: true }).headingKey).toBe(
      "selected_checks_on_track",
    );
    const update = { action_required: true };
    const changed = projectDashboard(
      withRuns([run("r", { methodology_changed: true, result: { standards_update: update } })]),
    );
    expect(changed.bodyArgs).toMatchObject({
      measurement: "review_needed",
      standardsUpdate: update,
    });
    expect([changed.headingKey, changed.statusDescriptor.tone]).toEqual([
      "new_ai_practices_need_attention",
      "attention",
    ]);
  });
});

describe("Dashboard delivery", () => {
  it("shows the newest time and lets a failure win over a retry", () => {
    const latestAlert = alert("a", "r", "regression");
    const summary = (deliveries: DashboardSnapshot["deliveries"]) =>
      projectDashboard(withRuns([run("r")], { latestAlert, deliveries })).delivery;
    const retrying = delivery("a", {
      id: "retry",
      status: "pending",
      attempts: 4,
      delivered_at: null,
      updated_at: 70,
    });
    expect(summary([delivery("a"), retrying])).toEqual({ status: "retrying", checkedAt: 70 });
    expect(summary([retrying, delivery("a")])).toEqual({ status: "retrying", checkedAt: 70 });
    expect(summary([retrying, delivery("a", { status: "failed" })])?.status).toBe("failed");
    expect(summary([delivery("other")])).toBeNull();
    // The queue stopped after the last attempt, so a sent message elsewhere hides no failure.
    for (const attempts of [5, 6]) {
      const stopped = { ...retrying, attempts };
      expect([attempts, summary([delivery("a"), stopped])?.status]).toEqual([attempts, "failed"]);
    }
  });

  it("counts only the e-mail deliveries", () => {
    const hook = { ...emailChannel, id: "hook", kind: "webhook" as const };
    const projection = projectDashboard(
      withRuns([run("r")], {
        channels: [emailChannel, hook],
        latestAlert: alert("a", "r", "regression"),
        deliveries: [
          delivery("a"),
          delivery("a", { id: "hook", channel_id: "hook", status: "failed" }),
        ],
      }),
    );
    expect(projection.delivery?.status).toBe("delivered");
  });
});

describe("Dashboard history", () => {
  const items = (fields: Partial<DashboardSnapshot>, limit?: number) =>
    projectDashboard(snapshot(fields), limit === undefined ? {} : { historyLimit: limit }).timeline;
  const titles = (fields: Partial<DashboardSnapshot>, limit?: number) =>
    Arr.map(items(fields, limit), (item) => item.titleKey);

  it("names each run without an alert", () => {
    const title = (fields: Partial<MonitoringRunRow>) => titles({ runs: [run("r", fields)] });
    expect(title({ methodology_changed: true })).toEqual(["readiness_measurement_updated"]);
    expect(title(failed)).toEqual(["scheduled_check_could_not_finish"]);
    expect(title({ status: "scan_failed", conclusion: null })).toEqual([
      "scheduled_check_could_not_finish",
    ]);
    expect(title({ conclusion: "error" })).toEqual(["scheduled_check_could_not_finish"]);
    expect(title(waiting)).toEqual(["scheduled_check_started"]);
    expect(title({ conclusion: "failure" })).toEqual(["selected_checks_became_worse"]);
    expect(title({})).toEqual(["scheduled_check_completed"]);
    expect(title({ conclusion: "neutral" })).toEqual([]);
  });

  it("gives the history items their next step", () => {
    const steps = (fields: Partial<DashboardSnapshot>) =>
      Arr.map(items(fields), (item) => [item.titleKey, item.action]);
    const alerts = { action: "added", delivery_method: "email" };
    expect([
      ...steps({ runs: [run("r", { methodology_changed: true })] }),
      ...steps({ runs: [run("r")], alerts: [alert("a", "r", "recovery")] }),
      ...steps({ events: [event("alerts_updated", alerts)] }),
      ...steps({ events: [event("monitoring_paused")] }),
      ...steps({ events: [event("monitoring_resumed")] }),
    ]).toEqual([
      ["readiness_measurement_updated", "review_changes"],
      ["selected_checks_recovered", "review_history"],
      ["notification_settings_changed", "review_notification_settings"],
      ["monitoring_paused", "resume_monitoring"],
      ["monitoring_resumed", null],
    ]);
  });

  it("shows a run and its alert as one item with the delivery of the alert", () => {
    const runs = [run("r", { conclusion: "failure" })];
    const alerts = [alert("a", "r", "regression")];
    expect(items({ runs, alerts, deliveries: [delivery("a")] })).toEqual([
      {
        titleKey: "selected_checks_became_worse",
        bodyKey: "selected_checks_below_starting_point",
        bodyArgs: {},
        occurredAt: 20,
        action: "review_changes",
        delivery: "delivered",
      },
    ]);
    const kinds = ["recovery", "methodology_changed"] as const;
    expect(Arr.flatMap(kinds, (kind) => titles({ runs, alerts: [alert("a", "r", kind)] }))).toEqual(
      ["selected_checks_recovered", "readiness_measurement_updated"],
    );
  });

  it("gives an alert to its own run and keeps the result of a run with a lost ownership", () => {
    const runs = [run("r2", { evaluated_at: 25 }), run("r1", { conclusion: "failure" })];
    const lost = { ...alert("b", "r2", "ownership_lost", 30), event_key: "key-30" };
    const old = alert("c", "r0", "recovery", 3);
    expect(
      titles({
        runs,
        alerts: [lost, alert("a", "r1", "regression"), old],
        events: [event("ownership_lost", {}, 30)],
      }),
    ).toEqual([
      "site_confirmation_lost",
      "scheduled_check_completed",
      "selected_checks_became_worse",
      "selected_checks_recovered",
    ]);
  });

  it("keeps events before runs at the same time", () => {
    const events = [event("monitoring_paused", {}, 20), event("monitoring_resumed", {}, 21)];
    expect(titles({ events, runs: [run("r")] })).toEqual([
      "monitoring_resumed",
      "monitoring_paused",
      "scheduled_check_completed",
    ]);
  });

  it("shows an alert whose run is not in the list, also the latest alert alone", () => {
    const old = alert("a", "old", "regression", 3);
    expect(items({ alerts: [old] })).toMatchObject([
      { titleKey: "selected_checks_became_worse", occurredAt: 3 },
    ]);
    expect(titles({ latestAlert: old })).toEqual(["selected_checks_became_worse"]);
  });

  it("joins an ownership loss with its alert by the event key", () => {
    const lost = { ...alert("a", "r", "ownership_lost", 30), event_key: "key-5" };
    const input = {
      events: [event("ownership_lost")],
      alerts: [lost],
      deliveries: [delivery("a")],
    };
    expect(items(input)).toEqual([
      {
        titleKey: "site_confirmation_lost",
        bodyKey: "scheduled_checks_are_paused",
        bodyArgs: {},
        occurredAt: 5,
        action: "verify_site_again",
        delivery: "delivered",
      },
    ]);
    const other = { ...lost, event_key: "other" };
    expect(
      Arr.map(items({ ...input, alerts: [other] }), (item) => [item.occurredAt, item.delivery]),
    ).toEqual([
      [30, "delivered"],
      [5, null],
    ]);
  });

  it("names each owner event and drops an event with unsafe data", () => {
    const one = (kind: MonitoringEventRow["kind"], data?: unknown) =>
      Arr.map(items({ events: [event(kind, data)] }), (item) => [item.titleKey, item.bodyArgs]);
    expect(one("ownership_verified")).toEqual([["site_management_confirmed", {}]]);
    expect(one("monitoring_paused")).toEqual([["monitoring_paused", {}]]);
    expect(one("monitoring_resumed")).toEqual([["monitoring_resumed", {}]]);
    expect(one("access_email_changed")).toEqual([["private_access_updated", {}]]);
    expect(one("baseline_updated", { baseline_date: "2026-10-30" })).toEqual([
      ["starting_point_updated", { date: "2026-10-30" }],
    ]);
    for (const date of ["2026-10-30T00:00:00Z", "x2026-10-30", 20_261_030]) {
      expect(one("baseline_updated", { baseline_date: date })).toEqual([]);
    }
    expect(one("schedule_updated", { schedule: "daily" })).toEqual([
      ["check_frequency_changed", { frequency: "every_day" }],
    ]);
    expect(one("schedule_updated", { schedule: "hourly" })).toEqual([]);
    // The page reads the frequency for this body text only.
    expect(items({ events: [event("schedule_updated", { schedule: "daily" })] })).toMatchObject([
      { bodyKey: "future_checks_use_selected_frequency" },
    ]);
    const alerts = (action: string, method: string) =>
      one("alerts_updated", { action, delivery_method: method });
    expect(alerts("removed", "email")).toEqual([
      ["notification_settings_changed", { change: "disabled", destination: "email_notifications" }],
    ]);
    expect(alerts("added", "webhook")).toEqual([
      ["notification_settings_changed", { change: "enabled", destination: "connected_service" }],
    ]);
    expect([alerts("changed", "email"), alerts("added", "sms")]).toEqual([[], []]);
  });

  it("sorts newest first and gives 20 items without a valid limit, 100 at most", () => {
    const events = Arr.makeBy(120, (index) => event("monitoring_paused", {}, index));
    expect(items({ events })[0]?.occurredAt).toBe(119);
    const count = (limit?: number) => items({ events }, limit).length;
    expect([count(), count(1.5), count(0), count(7), count(500)]).toEqual([20, 20, 1, 7, 100]);
  });
});
