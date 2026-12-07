/**
 * The site events of the monitoring timeline. Port of
 * `Isagentready.Monitoring.Event`: the data rules of each kind, the opaque
 * event keys and the masked recipient.
 *
 * Each constructor builds data that passes `isSafeEventData`, so no event
 * holds a raw address, a URL or a token.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import type { SiteEvent } from "@isagentready/db/MonitoringAccessFlows";
import type { MonitoringEventRow } from "@isagentready/db/Rows";
import { sha256, utf8 } from "./Crypto.ts";
import { jsonString } from "./Json.ts";
import { isInteger, isObject } from "./Values.ts";

const MAX_DATA_BYTES = 2048;
const MAX_VALUE_BYTES = 320;
const MAX_KEY_BYTES = 64;

export type EventKind = MonitoringEventRow["kind"];

/**
 * An opaque event key: the prefix and the SHA-256 of the value in
 * base64url. Port of `Event.opaque_key/2`.
 */
export const opaqueKey = (prefix: string, value: string | number): Effect.Effect<string> =>
  Effect.map(sha256(`${value}`), (digest) => `${prefix}:${Base64Url.encode(digest)}`);

/** The longest prefix of `text` that fits in `maximum` UTF-8 bytes, cut at a code point. */
const takeUtf8Bytes = (text: string, maximum: number): string => {
  let used = 0;
  let result = "";
  for (const codePoint of text) {
    const size = utf8(codePoint).length;
    if (used + size > maximum) {
      break;
    }
    used += size;
    result += codePoint;
  }
  return result;
};

/**
 * The masked form of an address: its first code point, `***@` and the
 * domain, at most 320 bytes. Port of `Event.mask_email/1`.
 */
export const maskEmail = (email: string): string => {
  const at = Str.indexOf("@")(email);
  const local = at._tag === "None" ? "" : Str.slice(email, 0, at.value);
  const domain = at._tag === "None" ? "" : Str.slice(email, at.value + 1);
  const initial = Arr.head(Arr.fromIterable(local));
  if (initial._tag === "None" || domain === "") {
    return "hidden";
  }
  const prefix = `${initial.value}***@`;
  return prefix + takeUtf8Bytes(domain, MAX_VALUE_BYTES - utf8(prefix).length);
};

const MASKED = /^[^@]*\*{3}@[^@\s]+$/u;

const isMaskedRecipient = (value: unknown): boolean =>
  typeof value === "string" && utf8(value).length <= MAX_VALUE_BYTES && MASKED.test(value);

const isBoundedScalarData = (data: Readonly<Record<string, unknown>>): boolean =>
  Arr.every(Record.toEntries(data), ([key, value]) => {
    if (utf8(key).length > MAX_KEY_BYTES) {
      return false;
    }
    if (typeof value === "string") {
      return utf8(value).length <= MAX_VALUE_BYTES;
    }
    return isInteger(value) && value >= 0;
  });

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const exactKeys = (data: Readonly<Record<string, unknown>>, count: number): boolean =>
  Record.keys(data).length === count;

type Data = Readonly<Record<string, unknown>>;

const isOneOf = (value: unknown, allowed: ReadonlyArray<string>): boolean =>
  typeof value === "string" && allowed.includes(value);

const isPositiveInteger = (value: unknown): boolean => isInteger(value) && value > 0;

const isIsoDate = (value: unknown): boolean => typeof value === "string" && ISO_DATE.test(value);

const isAlertsData = (data: Data): boolean => {
  if (!isOneOf(data["action"], ["added", "removed"])) {
    return false;
  }
  return data["delivery_method"] === "email"
    ? exactKeys(data, 3) && isMaskedRecipient(data["masked_recipient"])
    : exactKeys(data, 2) && data["delivery_method"] === "webhook";
};

/** The data rule of each kind. Port of `safe_data_for_kind?/2`. */
const SAFE_FOR_KIND: Readonly<Record<EventKind, (data: Data) => boolean>> = {
  ownership_verified: (data) => exactKeys(data, 1) && isOneOf(data["method"], ["file", "dns"]),
  ownership_lost: (data) => exactKeys(data, 0),
  monitoring_paused: (data) => exactKeys(data, 0),
  monitoring_resumed: (data) => exactKeys(data, 0),
  baseline_updated: (data) =>
    exactKeys(data, 2) &&
    isIsoDate(data["baseline_date"]) &&
    isPositiveInteger(data["policy_version"]),
  schedule_updated: (data) => exactKeys(data, 1) && isOneOf(data["schedule"], ["daily", "weekly"]),
  alerts_updated: isAlertsData,
  access_email_changed: (data) => exactKeys(data, 1) && isMaskedRecipient(data["masked_recipient"]),
};

/** The JSON text of flat scalar data, as Jason encodes it. */
const flatJson = (data: Readonly<Record<string, unknown>>): string =>
  `{${Arr.join(
    Arr.map(
      Record.toEntries(data),
      ([key, value]) =>
        `${jsonString(key)}:${typeof value === "string" ? jsonString(value) : isInteger(value) ? value.toString() : "null"}`,
    ),
    ",",
  )}}`;

/** True when the data of an event is safe to store and show. Port of `validate_data/2`. */
export const isSafeEventData = (kind: EventKind, data: unknown): boolean =>
  isObject(data) &&
  isBoundedScalarData(data) &&
  SAFE_FOR_KIND[kind](data) &&
  utf8(flatJson(data)).length <= MAX_DATA_BYTES;

// ── Constructors ───────────────────────────────────────────────────────

/** `ownership_verified`. Port of `record_ownership_verified_event/2`. */
export const ownershipVerifiedEvent = (
  version: number,
  method: "file" | "dns" | null,
): SiteEvent => ({
  kind: "ownership_verified",
  eventKey: `ownership:${version}:verified`,
  data: { method: method === "dns" ? "dns" : "file" },
});

/** `baseline_updated`. Port of the event of `insert_policy/3`. */
export const baselineUpdatedEvent = (policyVersion: number, baselineDate: string): SiteEvent => ({
  kind: "baseline_updated",
  eventKey: `policy:${policyVersion}`,
  data: { baseline_date: baselineDate, policy_version: policyVersion },
});

/** `alerts_updated` for an added or removed channel. Port of `record_alerts_event/3`. */
export const alertsUpdatedEvent = (
  channel: { readonly id: string; readonly kind: "email" | "webhook"; readonly target: string },
  action: "added" | "removed",
): Effect.Effect<SiteEvent> =>
  Effect.map(opaqueKey(`alerts-${action}`, channel.id), (eventKey) => ({
    kind: "alerts_updated",
    eventKey,
    data:
      channel.kind === "email"
        ? { action, delivery_method: "email", masked_recipient: maskEmail(channel.target) }
        : { action, delivery_method: "webhook" },
  }));

/** `access_email_changed`. Port of `record_access_email_event/3`. */
export const accessEmailChangedEvent = (
  keySource: string,
  newEmail: string,
): Effect.Effect<SiteEvent> =>
  Effect.map(opaqueKey("access-email", keySource), (eventKey) => ({
    kind: "access_email_changed",
    eventKey,
    data: { masked_recipient: maskEmail(newEmail) },
  }));
