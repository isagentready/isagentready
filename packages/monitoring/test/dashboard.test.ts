/**
 * Port of `dashboard_projection_test.exs`: the pure projection of a
 * snapshot to presentation keys.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Record from "effect/Record";
import type {
  MonitoredSiteRow,
  MonitoringAlertRow,
  MonitoringChannelRow,
  MonitoringDeliveryRow,
  MonitoringEventRow,
  MonitoringRunRow,
} from "@isagentready/db/Rows";
import { type DashboardSnapshot, projectDashboard, STATUS_DESCRIPTORS } from "../src/Dashboard.ts";

const site = (fields: Partial<MonitoredSiteRow> = {}): MonitoredSiteRow => ({
  id: "site",
  website_id: "web",
  status: "verified",
  management_token_digest: new Uint8Array(32),
  ownership_token_version: 1,
  ownership_method: "file",
  ownership_challenge: "c",
  challenge_expires_at: 100,
  ownership_verified_at: 1,
  ownership_checked_at: 1,
  ownership_expires_at: 100,
  ownership_failure_count: 0,
  ownership_failed_at: null,
  schedule: "daily",
  next_run_at: 50,
  deferred_scheduled_for: null,
  current_policy_version: 1,
  locale: "en",
  access_email: "o@example.com",
  access_email_digest: new Uint8Array(32),
  inserted_at: 0,
  updated_at: 0,
  access_email_key: "o@example.com",
  access_email_digest_key_id: "a1",
  ...fields,
});

const emailChannel: MonitoringChannelRow = {
  id: "email",
  monitored_site_id: "site",
  request_id: "r",
  kind: "email",
  target: "o@example.com",
  status: "verified",
  secret_version: 1,
  access_managed: true,
  verified_at: 1,
  inserted_at: 0,
  updated_at: 0,
  target_key: "o@example.com",
};

const run = (id: string, fields: Partial<MonitoringRunRow> = {}): MonitoringRunRow => ({
  id,
  monitored_site_id: "site",
  scan_id: "scan",
  policy_id: "policy",
  baseline_scan_id: "baseline",
  scheduled_for: 10,
  status: "evaluated",
  conclusion: "success",
  severity: "none",
  methodology_changed: false,
  result: {},
  evaluated_at: 20,
  inserted_at: 15,
  updated_at: 20,
  ...fields,
});

const alert = (
  id: string,
  runId: string,
  kind: MonitoringAlertRow["kind"],
  at = 30,
): MonitoringAlertRow => ({
  id,
  run_id: runId,
  kind,
  event_key: `run:${runId}:${kind}`,
  payload: {},
  inserted_at: at,
  updated_at: at,
});

const delivery = (
  alertId: string,
  fields: Partial<MonitoringDeliveryRow> = {},
): MonitoringDeliveryRow => ({
  id: `d-${alertId}`,
  alert_id: alertId,
  channel_id: "email",
  status: "delivered",
  attempts: 1,
  last_error: null,
  delivered_at: 40,
  inserted_at: 30,
  updated_at: 40,
  ...fields,
});

const snapshot = (fields: Partial<DashboardSnapshot> = {}): DashboardSnapshot => ({
  site: site(),
  channels: [emailChannel],
  policy: {
    id: "policy",
    monitored_site_id: "site",
    version: 1,
    request_id: "r",
    schema_version: "1",
    methodology_version: "2026-10-30",
    profile: "stable_core",
    baseline_scan_id: "baseline",
    required_checks: [{ id: "1.1", minimum_status: "pass" }],
    exceptions: [],
    inserted_at: 0,
    updated_at: 0,
  },
  latestRun: null,
  latestAlert: null,
  alerts: [],
  deliveries: [],
  runs: [],
  events: [],
  ...fields,
});

const withRuns = (
  runs: ReadonlyArray<MonitoringRunRow>,
  fields: Partial<DashboardSnapshot> = {},
): DashboardSnapshot => snapshot({ runs, latestRun: runs[0] ?? null, ...fields });

describe("Dashboard projection", () => {
  it("gives every status complete presentation metadata", () => {
    for (const descriptor of Record.values(STATUS_DESCRIPTORS)) {
      expect(descriptor.badge).not.toBe("");
      expect(descriptor.icon).toMatch(/^ph-/);
    }
  });

  it("lets an ownership loss and a pause win over setup states", () => {
    expect(
      projectDashboard(
        snapshot({ site: site({ status: "ownership_lost", schedule: null }), policy: null }),
      ).state,
    ).toBe("ownership_lost");
    expect(
      projectDashboard(snapshot({ site: site({ status: "paused", schedule: null }), policy: null }))
        .state,
    ).toBe("paused");
    expect(projectDashboard(snapshot({ site: site({ status: "pending" }) })).state).toBe(
      "proof_required",
    );
    expect(projectDashboard(snapshot({ policy: null })).state).toBe("choose_baseline");
    expect(projectDashboard(snapshot({ channels: [] })).state).toBe("configure_alerts");
    expect(projectDashboard(snapshot({ site: site({ schedule: null }) })).state).toBe(
      "configure_alerts",
    );
  });

  it("never shows a site without a run as green", () => {
    const projection = projectDashboard(snapshot());
    expect([projection.state, projection.displayState]).toEqual([
      "first_check_pending",
      "first_check_pending",
    ]);
    expect(projection.bodyArgs.selectedResult.status).toBe("not_available_yet");
  });

  it("keeps the previous result while a later check runs", () => {
    const projection = projectDashboard(
      withRuns([
        run("r2", {
          status: "awaiting_scan",
          conclusion: null,
          severity: null,
          evaluated_at: null,
        }),
        run("r1", { conclusion: "failure" }),
      ]),
    );
    expect([
      projection.state,
      projection.displayState,
      projection.bodyArgs.selectedResult.status,
    ]).toEqual(["regression", "check_in_progress", "needs_attention"]);
  });

  it("presents a methodology change, a failed check, a regression and a recovery", () => {
    expect(
      projectDashboard(withRuns([run("r", { methodology_changed: true, conclusion: "neutral" })]))
        .state,
    ).toBe("methodology_changed");
    expect(
      projectDashboard(withRuns([run("r", { status: "scan_failed", conclusion: "error" })])).state,
    ).toBe("run_failed");
    expect(projectDashboard(withRuns([run("r", { conclusion: "failure" })])).state).toBe(
      "regression",
    );
    const recovered = projectDashboard(
      withRuns([run("r2"), run("r1", { conclusion: "failure" })], {
        latestAlert: alert("a", "r2", "recovery"),
      }),
    );
    expect(recovered.state).toBe("recovered");
    // An older recovery alert does not relabel a later healthy check.
    const later = projectDashboard(
      withRuns([run("r3"), run("r2")], { latestAlert: alert("a", "r2", "recovery") }),
    );
    expect(later.state).toBe("healthy");
    expect(projectDashboard(withRuns([run("r", { conclusion: "neutral" })])).state).toBe(
      "run_failed",
    );
  });

  it("summarises the e-mail delivery of the latest alert", () => {
    const failing = alert("a", "r", "regression");
    const summary = (rows: ReadonlyArray<MonitoringDeliveryRow>) =>
      projectDashboard(
        withRuns([run("r", { conclusion: "failure" })], {
          latestAlert: failing,
          alerts: [failing],
          deliveries: rows,
        }),
      ).delivery;
    expect(summary([])).toBeNull();
    expect(summary([delivery("a")])).toEqual({ status: "delivered", checkedAt: 40 });
    expect(
      summary([delivery("a", { status: "pending", attempts: 2, delivered_at: null })])?.status,
    ).toBe("retrying");
    expect(
      summary([delivery("a", { status: "pending", attempts: 5, delivered_at: null })])?.status,
    ).toBe("failed");
    expect(summary([delivery("a"), delivery("a", { id: "x", status: "failed" })])?.status).toBe(
      "failed",
    );
    expect(summary([delivery("a", { channel_id: "webhook" })])).toBeNull();
  });

  it("merges runs, alerts and events newest first within the history limit", () => {
    const events: ReadonlyArray<MonitoringEventRow> = [
      {
        id: "e1",
        monitored_site_id: "site",
        kind: "schedule_updated",
        event_key: "k1",
        data: { schedule: "weekly" },
        occurred_at: 5,
        inserted_at: 5,
      },
      {
        id: "e2",
        monitored_site_id: "site",
        kind: "alerts_updated",
        event_key: "k2",
        data: { action: "added", delivery_method: "webhook" },
        occurred_at: 6,
        inserted_at: 6,
      },
      {
        id: "e3",
        monitored_site_id: "site",
        kind: "baseline_updated",
        event_key: "k3",
        data: { baseline_date: "bad" },
        occurred_at: 7,
        inserted_at: 7,
      },
    ];
    const projection = projectDashboard(
      withRuns([run("r", { conclusion: "failure" })], {
        events,
        alerts: [alert("a", "r", "regression")],
      }),
    );
    expect(Arr.map(projection.timeline, (item) => [item.titleKey, item.occurredAt])).toEqual([
      ["selected_checks_became_worse", 20],
      ["notification_settings_changed", 6],
      ["check_frequency_changed", 5],
    ]);
    expect(projection.timeline[2]?.bodyArgs).toEqual({ frequency: "every_week" });
    expect(
      projectDashboard(withRuns([run("r")], { events }), { historyLimit: 1 }).timeline,
    ).toHaveLength(1);
  });

  it("shows the ownership checklist step as an action after a loss", () => {
    const projection = projectDashboard(snapshot({ site: site({ status: "ownership_lost" }) }));
    expect(projection.checklist[0]).toEqual({
      labelKey: "site_management_confirmed",
      complete: false,
      action: "verify_site_again",
    });
    expect(projection.nextCheckAt).toBeNull();
  });
});
