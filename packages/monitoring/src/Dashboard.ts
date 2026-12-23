/**
 * The private dashboard of a site: a bounded read model and its pure
 * projection to presentation keys. Port of
 * `Isagentready.Monitoring.DashboardSnapshot` and
 * `Isagentready.Monitoring.DashboardProjection`. The keys name the copy of
 * the page; the page translates them.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type {
  MonitoredSiteRow,
  MonitoringAlertRow,
  MonitoringChannelRow,
  MonitoringDeliveryRow,
  MonitoringEventRow,
  MonitoringPolicyRow,
  MonitoringRunRow,
} from "@isagentready/db/Rows";
import { RENEWED_ERROR } from "./Alerts.ts";
import { NotFound } from "./Errors.ts";
import { arrayOf, fieldOf, isObject, type JsonObject } from "./Values.ts";

const DEFAULT_HISTORY_LIMIT = 20;
const MAXIMUM_HISTORY_LIMIT = 100;
const MAX_DELIVERIES_PER_ALERT = 20;
const EMAIL_MAX_ATTEMPTS = 5;

const historyLimit = (limit: unknown): number =>
  typeof limit === "number" && Number.isInteger(limit)
    ? Math.min(Math.max(limit, 1), MAXIMUM_HISTORY_LIMIT)
    : DEFAULT_HISTORY_LIMIT;

/** The bounded read model of the dashboard. */
export interface DashboardSnapshot {
  readonly site: MonitoredSiteRow;
  readonly channels: ReadonlyArray<MonitoringChannelRow>;
  readonly policy: MonitoringPolicyRow | null;
  readonly latestRun: MonitoringRunRow | null;
  readonly latestAlert: MonitoringAlertRow | null;
  readonly alerts: ReadonlyArray<MonitoringAlertRow>;
  readonly deliveries: ReadonlyArray<MonitoringDeliveryRow>;
  readonly runs: ReadonlyArray<MonitoringRunRow>;
  readonly events: ReadonlyArray<MonitoringEventRow>;
}

/**
 * Loads the snapshot with a fixed number of queries. The ownership-lost
 * alerts come through the runs of the site (an episode alert belongs to the
 * latest run). Port of `DashboardSnapshot.fetch/2`.
 */
export const loadDashboard = (input: {
  readonly siteId: string;
  readonly runsLimit?: number | undefined;
  readonly eventsLimit?: number | undefined;
}): Effect.Effect<DashboardSnapshot, NotFound | QueryError, Monitoring> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const site = yield* Effect.flatMap(monitoring.getSite(input.siteId), (found) =>
      Effect.mapError(Effect.fromOption(found), () => new NotFound()),
    );
    const runsLimit = historyLimit(input.runsLimit);
    const eventsLimit = historyLimit(input.eventsLimit);
    const runs = yield* monitoring.listRuns(site.id, { limit: runsLimit });
    const events = yield* monitoring.events(site.id, eventsLimit);
    const ownershipKeys = new Set(
      Arr.flatMap(events, (event) =>
        event.kind === "ownership_lost" && event.event_key !== "" ? [event.event_key] : [],
      ),
    );
    const runAlerts = yield* monitoring.alertsForRuns(
      site.id,
      Arr.map(runs, (run) => run.id),
      runsLimit + eventsLimit,
    );
    const alerts = Arr.filter(
      runAlerts,
      (alert) => alert.kind !== "ownership_lost" || ownershipKeys.has(alert.event_key),
    );
    const deliveries = Arr.take(
      yield* monitoring.deliveriesForAlerts(
        site.id,
        Arr.map(alerts, (alert) => alert.id),
      ),
      alerts.length * MAX_DELIVERIES_PER_ALERT,
    );
    return {
      site,
      channels: yield* monitoring.channels(site.id),
      policy: Option.getOrNull(yield* monitoring.currentPolicy(site.id)),
      latestRun: runs[0] ?? null,
      latestAlert: alerts[0] ?? null,
      alerts,
      deliveries,
      runs,
      events,
    };
  });

// ── Projection ─────────────────────────────────────────────────────────

export type DashboardState =
  | "proof_required"
  | "choose_baseline"
  | "configure_alerts"
  | "first_check_pending"
  | "healthy"
  | "regression"
  | "recovered"
  | "methodology_changed"
  | "run_failed"
  | "ownership_lost"
  | "paused";

export type DisplayState = DashboardState | "check_in_progress";

/** The static metadata of one status. Port of `@status_descriptors`. */
export interface StatusDescriptor {
  readonly badge: string;
  readonly headingKey: string;
  readonly renderHeadingKey: string;
  readonly bodyKey: string;
  readonly primaryAction: string | null;
  readonly action: string | null;
  readonly actionLabelKey: string | null;
  readonly icon: string;
  readonly tone: string;
}

const descriptor = (
  badge: string,
  headingKey: string,
  renderHeadingKey: string,
  bodyKey: string,
  primaryAction: string | null,
  action: string | null,
  actionLabelKey: string | null,
  icon: string,
  tone: string,
): StatusDescriptor => ({
  badge,
  headingKey,
  renderHeadingKey,
  bodyKey,
  primaryAction,
  action,
  actionLabelKey,
  icon,
  tone,
});

/** Port of `@status_descriptors`. */
export const STATUS_DESCRIPTORS: Readonly<Record<DisplayState, StatusDescriptor>> = {
  proof_required: descriptor(
    "verification_needed",
    "confirm_site_management",
    "confirm_site_management",
    "confirm_site_management_body",
    "confirm_site_management",
    null,
    null,
    "ph-shield-warning",
    "danger",
  ),
  choose_baseline: descriptor(
    "starting_point_needed",
    "choose_starting_point",
    "choose_starting_point",
    "choose_starting_point_body",
    "choose_starting_point",
    null,
    null,
    "ph-chart-line-up",
    "neutral",
  ),
  configure_alerts: descriptor(
    "setup_incomplete",
    "choose_notifications_and_frequency",
    "configure_alerts",
    "configure_alerts_body",
    "configure_notifications",
    "configure_notifications",
    "restore_notifications_action",
    "ph-envelope-simple",
    "neutral",
  ),
  first_check_pending: descriptor(
    "first_check_scheduled",
    "monitoring_active",
    "first_check_pending",
    "first_check_pending_body",
    null,
    "view_starting_result",
    "view_starting_result",
    "ph-clock",
    "pending",
  ),
  check_in_progress: descriptor(
    "on_track",
    "check_in_progress",
    "check_in_progress",
    "check_in_progress_body",
    null,
    "view_previous_result",
    "view_previous_result",
    "ph-clock",
    "pending",
  ),
  healthy: descriptor(
    "on_track",
    "selected_checks_on_track",
    "healthy",
    "healthy_body",
    null,
    null,
    null,
    "ph-check-circle",
    "positive",
  ),
  regression: descriptor(
    "needs_attention",
    "selected_checks_need_attention",
    "regression",
    "regression_body",
    "review_changes",
    "review_changes",
    "review_changes",
    "ph-warning",
    "attention",
  ),
  recovered: descriptor(
    "recovered",
    "selected_checks_recovered",
    "recovered",
    "recovered_body",
    "review_history",
    "review_history",
    "review_history_action",
    "ph-arrow-counter-clockwise",
    "positive",
  ),
  methodology_changed: descriptor(
    "review_needed",
    "readiness_measurement_updated",
    "methodology_changed",
    "methodology_changed_body",
    "review_changes",
    "review_changes",
    "review_changes",
    "ph-arrows-clockwise",
    "neutral",
  ),
  run_failed: descriptor(
    "check_could_not_finish",
    "scheduled_check_could_not_finish",
    "run_failed",
    "run_failed_body",
    null,
    "view_previous_result",
    "view_previous_result",
    "ph-x-circle",
    "danger",
  ),
  ownership_lost: descriptor(
    "verification_lost",
    "site_verification_needs_attention",
    "ownership_lost",
    "ownership_lost_body",
    "verify_site_again",
    "verify_site_again",
    "verify_again_action",
    "ph-shield-warning",
    "danger",
  ),
  paused: descriptor(
    "monitoring_paused",
    "monitoring_paused",
    "paused",
    "paused_body",
    "resume_monitoring",
    "resume_monitoring",
    "resume_action",
    "ph-pause-circle",
    "neutral",
  ),
};

const methodologyDescriptor = (
  headingKey: string,
  bodyKey: string,
  tone: string,
): StatusDescriptor => ({
  ...STATUS_DESCRIPTORS.methodology_changed,
  headingKey,
  renderHeadingKey: headingKey,
  bodyKey,
  icon: "ph-sparkle",
  tone,
});

/** The descriptor of a status with its update. Port of `descriptor_for/2`. */
export const descriptorFor = (state: DisplayState, update: unknown): StatusDescriptor => {
  if (state !== "methodology_changed" || update === null || update === undefined) {
    return STATUS_DESCRIPTORS[state];
  }
  if (fieldOf(update, "action_required") === true) {
    return methodologyDescriptor(
      "new_ai_practices_need_attention",
      "new_ai_practices_need_attention_body",
      "attention",
    );
  }
  const practices = fieldOf(update, "practices");
  return Arr.isArray(practices) && practices.length > 0
    ? methodologyDescriptor(
        "site_up_to_date_with_new_practices",
        "site_up_to_date_with_new_practices_body",
        "positive",
      )
    : methodologyDescriptor("ai_guidance_updated", "ai_guidance_updated_body", "neutral");
};

interface SelectedResult {
  readonly status: "not_available_yet" | "on_track" | "needs_attention";
  readonly checkedAt: number | null;
  readonly newConclusion: boolean;
}

/** The body arguments of the status. Port of `body_args/2`. */
export interface BodyArgs {
  readonly operation:
    | "stopped_for_site_confirmation"
    | "paused"
    | "not_started"
    | "in_progress"
    | "could_not_finish"
    | "completed";
  readonly selectedResult: SelectedResult;
  readonly measurement: "review_needed" | "current";
  readonly standardsUpdate: JsonObject | null;
  readonly siteConfirmation: "lost" | "needed" | "confirmed";
  readonly paused: boolean;
  readonly frequency: "every_day" | "every_week" | "not_configured";
  readonly selectedCheckCount: number;
}

export interface TimelineItem {
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly bodyArgs: Readonly<Record<string, string>>;
  readonly occurredAt: number;
  readonly action: string | null;
  readonly delivery: "delivered" | "retrying" | "failed" | null;
}

export interface ChecklistItem {
  readonly labelKey: string;
  readonly complete: boolean;
  readonly action: string | null;
}

export interface DashboardProjection {
  readonly state: DashboardState;
  readonly displayState: DisplayState;
  readonly statusDescriptor: StatusDescriptor;
  readonly badge: string;
  readonly headingKey: string;
  readonly bodyArgs: BodyArgs;
  readonly primaryAction: string | null;
  readonly lastCheckedAt: number | null;
  readonly nextCheckAt: number | null;
  readonly checklist: ReadonlyArray<ChecklistItem>;
  readonly delivery: {
    readonly status: "delivered" | "retrying" | "failed";
    readonly checkedAt: number | null;
  } | null;
  readonly timeline: ReadonlyArray<TimelineItem>;
}

const TIMELINE: Readonly<
  Record<
    string,
    { readonly titleKey: string; readonly bodyKey: string; readonly action: string | null }
  >
> = {
  methodology_run: {
    titleKey: "readiness_measurement_updated",
    bodyKey: "comparison_waits_for_starting_point_review",
    action: "review_changes",
  },
  scheduled_check_failed: {
    titleKey: "scheduled_check_could_not_finish",
    bodyKey: "no_new_selected_check_conclusion",
    action: null,
  },
  scheduled_check_started: {
    titleKey: "scheduled_check_started",
    bodyKey: "results_will_appear_when_complete",
    action: null,
  },
  regression: {
    titleKey: "selected_checks_became_worse",
    bodyKey: "selected_checks_below_starting_point",
    action: "review_changes",
  },
  scheduled_check_completed: {
    titleKey: "scheduled_check_completed",
    bodyKey: "selected_checks_remain_on_track",
    action: null,
  },
  recovery: {
    titleKey: "selected_checks_recovered",
    bodyKey: "selected_checks_meet_starting_point_again",
    action: "review_history",
  },
  ownership_lost: {
    titleKey: "site_confirmation_lost",
    bodyKey: "scheduled_checks_are_paused",
    action: "verify_site_again",
  },
  ownership_verified: {
    titleKey: "site_management_confirmed",
    bodyKey: "private_monitoring_can_continue",
    action: null,
  },
  starting_point_updated: {
    titleKey: "starting_point_updated",
    bodyKey: "future_checks_use_new_starting_point",
    action: null,
  },
  check_frequency_changed: {
    titleKey: "check_frequency_changed",
    bodyKey: "future_checks_use_selected_frequency",
    action: null,
  },
  notification_settings_changed: {
    titleKey: "notification_settings_changed",
    bodyKey: "future_changes_use_updated_notifications",
    action: "review_notification_settings",
  },
  monitoring_paused: {
    titleKey: "monitoring_paused",
    bodyKey: "scheduled_checks_will_not_run",
    action: "resume_monitoring",
  },
  monitoring_resumed: {
    titleKey: "monitoring_resumed",
    bodyKey: "scheduled_checks_will_continue",
    action: null,
  },
  private_access_updated: {
    titleKey: "private_access_updated",
    bodyKey: "future_private_links_use_updated_address",
    action: null,
  },
};

const checkedAt = (run: MonitoringRunRow | null): number | null =>
  run === null ? null : (run.evaluated_at ?? run.inserted_at ?? run.scheduled_for);

const isComparable = (run: MonitoringRunRow): boolean =>
  run.status === "evaluated" &&
  !run.methodology_changed &&
  (run.conclusion === "success" || run.conclusion === "failure");

const latestComparableRun = (snapshot: DashboardSnapshot): MonitoringRunRow | null =>
  Option.getOrNull(
    Arr.findFirst(
      [...(snapshot.latestRun === null ? [] : [snapshot.latestRun]), ...snapshot.runs],
      isComparable,
    ),
  );

const verifiedEmailChannel = (snapshot: DashboardSnapshot): boolean =>
  Arr.some(
    snapshot.channels,
    (channel) => channel.kind === "email" && channel.status === "verified",
  );

const standardsUpdate = (run: MonitoringRunRow | null): JsonObject | null => {
  const update = run === null ? undefined : fieldOf(run.result, "standards_update");
  return isObject(update) ? update : null;
};

const comparableState = (snapshot: DashboardSnapshot): DashboardState => {
  const run = latestComparableRun(snapshot);
  if (run === null) {
    return "first_check_pending";
  }
  return run.conclusion === "failure" ? "regression" : "healthy";
};

const evaluatedState = (snapshot: DashboardSnapshot, run: MonitoringRunRow): DashboardState => {
  if (run.conclusion === "failure") {
    return "regression";
  }
  if (run.conclusion !== "success") {
    return "run_failed";
  }
  const alert = snapshot.latestAlert;
  return alert !== null && alert.run_id === run.id && alert.kind === "recovery"
    ? "recovered"
    : "healthy";
};

const runState = (snapshot: DashboardSnapshot): DashboardState => {
  const run = snapshot.latestRun;
  if (run === null || run.status === "awaiting_scan") {
    return comparableState(snapshot);
  }
  if (run.methodology_changed) {
    return "methodology_changed";
  }
  return run.status === "evaluated" && run.conclusion !== "error"
    ? evaluatedState(snapshot, run)
    : "run_failed";
};

/** Port of `state/1`. */
const stateOf = (snapshot: DashboardSnapshot): DashboardState => {
  const { site } = snapshot;
  if (site.status === "ownership_lost") {
    return "ownership_lost";
  }
  if (site.status === "paused") {
    return "paused";
  }
  if (site.status === "pending") {
    return "proof_required";
  }
  if (snapshot.policy === null) {
    return "choose_baseline";
  }
  if (site.schedule === null || !verifiedEmailChannel(snapshot)) {
    return "configure_alerts";
  }
  return runState(snapshot);
};

const operationOf = (snapshot: DashboardSnapshot): BodyArgs["operation"] => {
  const run = snapshot.latestRun;
  if (snapshot.site.status === "ownership_lost") {
    return "stopped_for_site_confirmation";
  }
  if (snapshot.site.status === "paused") {
    return "paused";
  }
  if (run === null) {
    return "not_started";
  }
  if (run.status === "awaiting_scan") {
    return "in_progress";
  }
  if (run.status === "scan_failed" || run.conclusion === "error") {
    return "could_not_finish";
  }
  return run.status === "evaluated" ? "completed" : "could_not_finish";
};

const selectedResult = (snapshot: DashboardSnapshot): SelectedResult => {
  const run = latestComparableRun(snapshot);
  if (run === null) {
    return { status: "not_available_yet", checkedAt: null, newConclusion: false };
  }
  return {
    status: run.conclusion === "success" ? "on_track" : "needs_attention",
    checkedAt: checkedAt(run),
    newConclusion: snapshot.latestRun !== null && run.id === snapshot.latestRun.id,
  };
};

const SITE_CONFIRMATION: Readonly<
  Record<MonitoredSiteRow["status"], BodyArgs["siteConfirmation"]>
> = {
  ownership_lost: "lost",
  verified: "confirmed",
  paused: "confirmed",
  pending: "needed",
};

const FREQUENCY = { daily: "every_day", weekly: "every_week" } as const;

const bodyArgsOf = (snapshot: DashboardSnapshot, state: DashboardState): BodyArgs => {
  const { site } = snapshot;
  const base: BodyArgs = {
    operation: operationOf(snapshot),
    selectedResult: selectedResult(snapshot),
    measurement: snapshot.latestRun?.methodology_changed === true ? "review_needed" : "current",
    standardsUpdate: standardsUpdate(snapshot.latestRun),
    siteConfirmation: SITE_CONFIRMATION[site.status],
    paused: site.status === "paused",
    frequency: site.schedule === null ? "not_configured" : FREQUENCY[site.schedule],
    selectedCheckCount:
      snapshot.policy === null ? 0 : arrayOf(snapshot.policy.required_checks).length,
  };
  return state === "ownership_lost"
    ? { ...base, operation: "stopped_for_site_confirmation", siteConfirmation: "lost" }
    : base;
};

const checklistOf = (
  snapshot: DashboardSnapshot,
  state: DashboardState,
): ReadonlyArray<ChecklistItem> => {
  const item = (labelKey: string, complete: boolean, action: string): ChecklistItem =>
    complete ? { labelKey, complete, action: null } : { labelKey, complete, action };
  const items = [
    item(
      "site_management_confirmed",
      snapshot.site.status === "verified" || snapshot.site.status === "paused",
      "confirm_site_management",
    ),
    item("starting_point_chosen", snapshot.policy !== null, "choose_starting_point"),
    item("email_notifications_active", verifiedEmailChannel(snapshot), "configure_notifications"),
    item("scheduled_checks_active", snapshot.site.schedule !== null, "choose_check_frequency"),
  ];
  return state === "ownership_lost"
    ? Arr.map(items, (entry) =>
        entry.labelKey === "site_management_confirmed"
          ? { ...entry, complete: false, action: "verify_site_again" }
          : entry,
      )
    : items;
};

const deliverySummary = (
  alert: MonitoringAlertRow | null,
  snapshot: DashboardSnapshot,
): DashboardProjection["delivery"] => {
  if (alert === null) {
    return null;
  }
  const emailChannels = new Set(
    Arr.flatMap(snapshot.channels, (channel) => (channel.kind === "email" ? [channel.id] : [])),
  );
  const deliveries = Arr.filter(
    snapshot.deliveries,
    (delivery) =>
      delivery.alert_id === alert.id &&
      emailChannels.has(delivery.channel_id) &&
      // Not a failure: a new proof came before the e-mail of the expiry.
      delivery.last_error !== RENEWED_ERROR,
  );
  if (Arr.isReadonlyArrayEmpty(deliveries)) {
    return null;
  }
  const failed = Arr.some(
    deliveries,
    (row) =>
      row.status === "failed" || (row.status === "pending" && row.attempts >= EMAIL_MAX_ATTEMPTS),
  );
  const retrying = Arr.some(
    deliveries,
    (row) => row.status === "pending" && row.attempts < EMAIL_MAX_ATTEMPTS,
  );
  const delivered = Arr.some(deliveries, (row) => row.status === "delivered");
  const times = Arr.map(deliveries, (row) => row.delivered_at ?? row.updated_at ?? row.inserted_at);
  return {
    status: failed ? "failed" : retrying ? "retrying" : delivered ? "delivered" : "failed",
    checkedAt: Arr.reduce(times, Option.none<number>(), (latest, time) =>
      Option.isNone(latest) || time > latest.value ? Option.some(time) : latest,
    ).pipe(Option.getOrNull),
  };
};

const timelineItem = (
  key: string,
  occurredAt: number | null,
  delivery: TimelineItem["delivery"] = null,
  bodyArgs: Readonly<Record<string, string>> = {},
): ReadonlyArray<TimelineItem> => {
  const meta = TIMELINE[key];
  return occurredAt === null || meta === undefined
    ? []
    : [
        {
          titleKey: meta.titleKey,
          bodyKey: meta.bodyKey,
          bodyArgs,
          occurredAt,
          action: meta.action,
          delivery,
        },
      ];
};

const alertItem = (
  alert: MonitoringAlertRow,
  occurredAt: number,
  delivery: TimelineItem["delivery"],
): ReadonlyArray<TimelineItem> => {
  switch (alert.kind) {
    case "regression":
      return timelineItem("regression", occurredAt, delivery);
    case "recovery":
      return timelineItem("recovery", occurredAt, delivery);
    case "methodology_changed":
      return timelineItem("methodology_run", occurredAt, delivery);
    case "ownership_lost":
      return timelineItem("ownership_lost", occurredAt, delivery);
  }
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const baselineItem = (at: number, data: unknown): ReadonlyArray<TimelineItem> => {
  const date = fieldOf(data, "baseline_date");
  return typeof date === "string" && ISO_DATE.test(date)
    ? timelineItem("starting_point_updated", at, null, { date })
    : [];
};

const scheduleItem = (at: number, data: unknown): ReadonlyArray<TimelineItem> => {
  const schedule = fieldOf(data, "schedule");
  return schedule === "daily" || schedule === "weekly"
    ? timelineItem("check_frequency_changed", at, null, { frequency: FREQUENCY[schedule] })
    : [];
};

const alertsItem = (at: number, data: unknown): ReadonlyArray<TimelineItem> => {
  const action = fieldOf(data, "action");
  const method = fieldOf(data, "delivery_method");
  const valid =
    (action === "added" || action === "removed") && (method === "email" || method === "webhook");
  return valid
    ? timelineItem("notification_settings_changed", at, null, {
        change: action === "added" ? "enabled" : "disabled",
        destination: method === "email" ? "email_notifications" : "connected_service",
      })
    : [];
};

/** The timeline item of each event kind. Port of `project_event/1,2`. */
const EVENT_ITEMS: Readonly<
  Record<
    MonitoringEventRow["kind"],
    (at: number, data: unknown, delivery: TimelineItem["delivery"]) => ReadonlyArray<TimelineItem>
  >
> = {
  ownership_verified: (at) => timelineItem("ownership_verified", at),
  ownership_lost: (at, _data, delivery) => timelineItem("ownership_lost", at, delivery),
  baseline_updated: baselineItem,
  schedule_updated: scheduleItem,
  alerts_updated: alertsItem,
  monitoring_paused: (at) => timelineItem("monitoring_paused", at),
  monitoring_resumed: (at) => timelineItem("monitoring_resumed", at),
  access_email_changed: (at) => timelineItem("private_access_updated", at),
};

const eventItem = (
  event: MonitoringEventRow,
  delivery: TimelineItem["delivery"],
): ReadonlyArray<TimelineItem> => EVENT_ITEMS[event.kind](event.occurred_at, event.data, delivery);

const timelineOf = (snapshot: DashboardSnapshot, limit: number): ReadonlyArray<TimelineItem> => {
  const alerts =
    snapshot.alerts.length > 0
      ? snapshot.alerts
      : snapshot.latestAlert === null
        ? []
        : [snapshot.latestAlert];
  const status = (alert: MonitoringAlertRow | undefined): TimelineItem["delivery"] =>
    alert === undefined ? null : (deliverySummary(alert, snapshot)?.status ?? null);
  const fromEvents = Arr.flatMap(snapshot.events, (event) =>
    eventItem(
      event,
      event.kind === "ownership_lost"
        ? status(
            Option.getOrUndefined(
              Arr.findFirst(
                alerts,
                (alert) => alert.kind === "ownership_lost" && alert.event_key === event.event_key,
              ),
            ),
          )
        : null,
    ),
  );
  const fromRuns = Arr.flatMap(snapshot.runs, (run) => {
    const alert = Option.getOrUndefined(
      Arr.findFirst(
        alerts,
        (candidate) =>
          candidate.run_id === run.id &&
          (candidate.kind === "regression" ||
            candidate.kind === "recovery" ||
            candidate.kind === "methodology_changed"),
      ),
    );
    if (alert !== undefined) {
      return alertItem(alert, checkedAt(run) ?? alert.inserted_at, status(alert));
    }
    if (run.methodology_changed) {
      return timelineItem("methodology_run", checkedAt(run));
    }
    if (run.status === "scan_failed" || run.conclusion === "error") {
      return timelineItem("scheduled_check_failed", checkedAt(run));
    }
    if (run.status === "awaiting_scan") {
      return timelineItem("scheduled_check_started", checkedAt(run));
    }
    if (run.conclusion === "failure") {
      return timelineItem("regression", checkedAt(run));
    }
    return run.conclusion === "success"
      ? timelineItem("scheduled_check_completed", checkedAt(run))
      : [];
  });
  const unmatched = Arr.flatMap(alerts, (alert) => {
    const sourced =
      alert.kind === "ownership_lost"
        ? Arr.some(
            snapshot.events,
            (event) => event.kind === "ownership_lost" && event.event_key === alert.event_key,
          )
        : Arr.some(snapshot.runs, (run) => run.id === alert.run_id);
    return sourced ? [] : alertItem(alert, alert.inserted_at, status(alert));
  });
  // Elixir prepends unmatched alerts, then sorts by time, newest first, with a stable sort.
  return Arr.take(
    Arr.sort(
      [...Arr.reverse(unmatched), ...fromEvents, ...fromRuns],
      (left: TimelineItem, right: TimelineItem) =>
        left.occurredAt > right.occurredAt ? -1 : left.occurredAt < right.occurredAt ? 1 : 0,
    ),
    limit,
  );
};

/**
 * Maps a snapshot to presentation keys and safe values. `capability`
 * `reverify` shows the ownership-lost state. Port of `DashboardProjection.build/2`.
 */
export const projectDashboard = (
  snapshot: DashboardSnapshot,
  options: { readonly capability?: "manage" | "reverify"; readonly historyLimit?: number } = {},
): DashboardProjection => {
  const state = options.capability === "reverify" ? "ownership_lost" : stateOf(snapshot);
  const bodyArgs = bodyArgsOf(snapshot, state);
  const displayState: DisplayState =
    state !== "ownership_lost" && state !== "paused" && bodyArgs.operation === "in_progress"
      ? bodyArgs.selectedResult.status === "not_available_yet"
        ? "first_check_pending"
        : "check_in_progress"
      : state;
  const describe = (target: DisplayState): StatusDescriptor =>
    target === "configure_alerts" && snapshot.site.schedule === null
      ? { ...STATUS_DESCRIPTORS.configure_alerts, primaryAction: "choose_check_frequency" }
      : descriptorFor(target, standardsUpdate(snapshot.latestRun));
  const stateDescriptor = describe(state);
  return {
    state,
    displayState,
    statusDescriptor: describe(displayState),
    badge: stateDescriptor.badge,
    headingKey: stateDescriptor.headingKey,
    bodyArgs,
    primaryAction: stateDescriptor.primaryAction,
    lastCheckedAt: checkedAt(snapshot.latestRun),
    nextCheckAt: state === "ownership_lost" ? null : snapshot.site.next_run_at,
    checklist: checklistOf(snapshot, state),
    delivery: deliverySummary(snapshot.latestAlert, snapshot),
    timeline: timelineOf(snapshot, historyLimit(options.historyLimit)),
  };
};
