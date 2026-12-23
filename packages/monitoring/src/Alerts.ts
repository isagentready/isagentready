/**
 * The alert rules of an evaluated run. Port of `alert_kind/2`,
 * `severity_rank/1` and `persist_alert_and_deliveries/2` of
 * `Isagentready.Monitoring`.
 */
import type { AlertInput } from "@isagentready/db/Monitoring";
import type { MonitoringRunRow } from "@isagentready/db/Rows";

/** The error of an e-mail that was not sent, because a new proof came after the expiry. */
export const RENEWED_ERROR = "ownership_renewed";

/** The run fields that the alert rule reads. */
export type AlertRun = Pick<
  MonitoringRunRow,
  "id" | "conclusion" | "severity" | "methodology_changed"
>;

export type AlertKind = "regression" | "recovery" | "methodology_changed";

const SEVERITY_RANK = { none: 0, info: 1, warning: 2, critical: 3 } as const;

const severityRank = (severity: MonitoringRunRow["severity"]): number =>
  severity === null ? -1 : SEVERITY_RANK[severity];

/**
 * The alert of a run, given the newest evaluated run before it, or `null`.
 * Port of `alert_kind/2`:
 *
 * - A methodology change alerts once: not again while the previous run also changed.
 * - A first failure, or a failure after a non-failure, is a regression.
 * - A failure after a failure is a regression only when the severity rises.
 * - A success after a failure is a recovery.
 */
export const alertKind = (previous: AlertRun | null, run: AlertRun): AlertKind | null => {
  if (run.methodology_changed) {
    return previous?.methodology_changed === true ? null : "methodology_changed";
  }
  if (previous === null) {
    return run.conclusion === "failure" ? "regression" : null;
  }
  if (previous.conclusion === "failure" && run.conclusion === "success") {
    return "recovery";
  }
  if (previous.conclusion === "failure" && run.conclusion === "failure") {
    return severityRank(run.severity) > severityRank(previous.severity) ? "regression" : null;
  }
  return run.conclusion === "failure" ? "regression" : null;
};

/** The idempotency key of a run alert. Port of `"run:#{run.id}:#{kind}"`. */
export const runAlertKey = (runId: string, kind: AlertKind): string => `run:${runId}:${kind}`;

/** The MCP event of an alert kind. Port of `Events.enqueue_alert/1`. */
export const mcpEventName = (kind: AlertInput["kind"]): AlertInput["mcpEventName"] => {
  switch (kind) {
    case "regression":
      return "monitoring.regression";
    case "recovery":
      return "monitoring.recovery";
    case "methodology_changed":
    case "ownership_lost":
      return null;
  }
};

/** The alert input of a run, with the stored result as payload. */
export const runAlert = (runId: string, kind: AlertKind, payload: unknown): AlertInput => ({
  kind,
  eventKey: runAlertKey(runId, kind),
  payload,
  mcpEventName: mcpEventName(kind),
});
