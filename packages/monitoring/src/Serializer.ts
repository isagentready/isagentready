/**
 * The private JSON of the monitoring API, with masked delivery targets.
 * Port of `Isagentready.Monitoring.Serializer`. Times are ISO 8601 text.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type {
  MonitoredSiteRow,
  MonitoringChannelRow,
  MonitoringPolicyRow,
  MonitoringRunRow,
} from "@isagentready/db/Rows";
import { isoMicros, type JsonObject } from "./Values.ts";

const time = (value: number | null): string | null => (value === null ? null : isoMicros(value));

/** The first grapheme of a text. Port of `String.first/1`. */
const firstGrapheme = (text: string): string => {
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
  for (const segment of segments) {
    return segment.segment;
  }
  return "";
};

/** A channel target without the raw address or URL. Port of `mask_target/1`. */
const maskEmailTarget = (target: string): string => {
  const at = Str.indexOf("@")(target);
  return at._tag === "None"
    ? "***"
    : `${firstGrapheme(Str.slice(target, 0, at.value))}***@${Str.slice(target, at.value + 1)}`;
};

const webhookHost = (target: string): string => {
  const host = URL.canParse(target) ? new URL(target).hostname : "";
  return host === "" ? "***" : host;
};

export const maskTarget = (channel: Pick<MonitoringChannelRow, "kind" | "target">): string =>
  channel.kind === "email" ? maskEmailTarget(channel.target) : webhookHost(channel.target);

/** Port of `channel/1`. */
export const serializeChannel = (channel: MonitoringChannelRow): JsonObject => ({
  id: channel.id,
  kind: channel.kind,
  status: channel.status,
  target: maskTarget(channel),
  verified_at: time(channel.verified_at),
});

/** Port of `site/1`. */
export const serializeSite = (
  site: MonitoredSiteRow,
  domain: string,
  channels: ReadonlyArray<MonitoringChannelRow>,
): JsonObject => ({
  id: site.id,
  domain,
  status: site.status,
  schedule: site.schedule,
  next_run_at: time(site.next_run_at),
  current_policy_version: site.current_policy_version,
  locale: site.locale,
  ownership_expires_at: time(site.ownership_expires_at),
  channels: Arr.map(channels, serializeChannel),
});

/** Port of `policy/1`. */
export const serializePolicy = (policy: MonitoringPolicyRow): JsonObject => ({
  id: policy.id,
  version: policy.version,
  schema_version: policy.schema_version,
  methodology_version: policy.methodology_version,
  profile: policy.profile,
  baseline_scan_id: policy.baseline_scan_id,
  required_checks: policy.required_checks,
  exceptions: policy.exceptions,
  created_at: time(policy.inserted_at),
});

/** Port of `run/1`. */
export const serializeRun = (run: MonitoringRunRow): JsonObject => ({
  id: run.id,
  scan_id: run.scan_id,
  policy_id: run.policy_id,
  baseline_scan_id: run.baseline_scan_id,
  scheduled_for: time(run.scheduled_for),
  status: run.status,
  conclusion: run.conclusion,
  severity: run.severity,
  methodology_changed: run.methodology_changed,
  result: run.result,
  evaluated_at: time(run.evaluated_at),
});

/** The body of the CI status endpoint for the latest run. Port of `SiteController.status/2`. */
export const statusPayload = (
  run: MonitoringRunRow,
  site: Pick<MonitoredSiteRow, "next_run_at">,
  now: number,
): JsonObject => ({
  ...(typeof run.result === "object" && run.result !== null && !Arr.isArray(run.result)
    ? run.result
    : {}),
  run_id: run.id,
  generated_at: isoMicros(now),
  latest_run_at: isoMicros(run.inserted_at),
  next_run_at: time(site.next_run_at),
});
