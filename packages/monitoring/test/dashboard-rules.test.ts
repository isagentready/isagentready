/**
 * The dashboard copy of each state, delivery and history item. The keys name
 * the copy of the page, so a wrong key shows a wrong message to the owner.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import type { MonitoringEventRow, MonitoringRunRow } from "@isagentready/db/Rows";
import { type DashboardSnapshot, descriptorFor, projectDashboard } from "../src/Dashboard.ts";
import {
  alert,
  delivery,
  emailChannel,
  run,
  site,
  snapshot,
  withRuns,
} from "./dashboard-helpers.ts";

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
