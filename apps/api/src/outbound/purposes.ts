/**
 * The closed list of purposes of an outbound request. Each purpose fixes the
 * calls, the method, the headers and the limits of its requests. The limits
 * are equal to the options of the monitoring code that sends the request.
 * `docs/architecture/scan-pipeline.md` (section "Outbound runner") gives the
 * table and the reasons.
 */
import type { Method } from "@isagentready/outbound-transport";
import { CRAWLER_SOURCE_REQUEST_OPTIONS } from "@isagentready/outcomes/sources";
import * as Arr from "effect/Array";

const OUTBOUND_PURPOSES = [
  "webhook_delivery",
  "channel_check",
  "ownership_file",
  "callback_check",
  "mcp_event_delivery",
  "crawler_sources",
] as const;

export type OutboundPurpose = (typeof OUTBOUND_PURPOSES)[number];

/** `false` reads no body, `"success"` reads the body of a 2xx answer, `true` reads each body. */
export type BodyRead = boolean | "success";

export interface PurposeLimits {
  /** The method of a request, or `null` when the purpose sends no request. */
  readonly method: Method | null;
  /** Whether the purpose checks a URL without a socket (`validateUrl`). */
  readonly validateUrl: boolean;
  readonly schemes: ReadonlyArray<"https:" | "http:">;
  /** The request headers that the purpose needs, in lower case. */
  readonly headers: ReadonlyArray<string>;
  readonly connectTimeoutMillis: number;
  readonly receiveTimeoutMillis: number;
  readonly totalTimeoutMillis: number;
  /** The largest response body in bytes. */
  readonly maxBodySize: number;
  /** The largest request body in bytes. */
  readonly maxRequestBodySize: number;
  readonly readResponseBody: BodyRead;
}

const SIGNED_WEBHOOK_HEADERS = [
  "content-type",
  "x-isagentready-event-id",
  "x-isagentready-timestamp",
  "x-isagentready-signature",
] as const;

const STANDARD_WEBHOOK_HEADERS = [
  "content-type",
  "webhook-id",
  "webhook-timestamp",
  "webhook-signature",
  "x-mcp-subscription-id",
] as const;

/** `WEBHOOK_REQUEST_OPTIONS` of `packages/monitoring/src/Webhook.ts`. */
const signedWebhook: Omit<PurposeLimits, "validateUrl"> = {
  method: "POST",
  // `MonitoringConfig.allowHttpWebhooks` can allow `http:` for a channel.
  schemes: ["https:", "http:"],
  headers: SIGNED_WEBHOOK_HEADERS,
  connectTimeoutMillis: 5_000,
  receiveTimeoutMillis: 10_000,
  totalTimeoutMillis: 10_000,
  maxBodySize: 65_536,
  maxRequestBodySize: 65_536,
  readResponseBody: false,
};

/** `CALLBACK_REQUEST_OPTIONS` of `packages/monitoring/src/McpWebhook.ts`. */
const standardWebhook: Omit<PurposeLimits, "readResponseBody"> = {
  method: "POST",
  validateUrl: false,
  schemes: ["https:"],
  headers: STANDARD_WEBHOOK_HEADERS,
  connectTimeoutMillis: 10_000,
  receiveTimeoutMillis: 10_000,
  totalTimeoutMillis: 10_000,
  maxBodySize: 4_096,
  maxRequestBodySize: 262_144,
};

export const PURPOSE_LIMITS: Readonly<Record<OutboundPurpose, PurposeLimits>> = {
  webhook_delivery: { ...signedWebhook, validateUrl: false },
  channel_check: { ...signedWebhook, validateUrl: true },
  /** `PROOF_REQUEST_OPTIONS` of `packages/monitoring/src/Ownership.ts`. */
  ownership_file: {
    method: "GET",
    validateUrl: false,
    schemes: ["https:"],
    headers: ["user-agent"],
    connectTimeoutMillis: 3_000,
    receiveTimeoutMillis: 5_000,
    totalTimeoutMillis: 10_000,
    maxBodySize: 16_384,
    maxRequestBodySize: 0,
    readResponseBody: true,
  },
  callback_check: { ...standardWebhook, readResponseBody: "success" },
  mcp_event_delivery: { ...standardWebhook, readResponseBody: false },
  /** `CRAWLER_SOURCE_REQUEST_OPTIONS` of `packages/outcomes/src/Sources.ts`. */
  crawler_sources: {
    method: "GET",
    validateUrl: false,
    schemes: ["https:"],
    headers: [],
    connectTimeoutMillis: CRAWLER_SOURCE_REQUEST_OPTIONS.connectTimeoutMillis,
    receiveTimeoutMillis: CRAWLER_SOURCE_REQUEST_OPTIONS.receiveTimeoutMillis,
    totalTimeoutMillis: 10_000,
    maxBodySize: CRAWLER_SOURCE_REQUEST_OPTIONS.maxBodySize,
    maxRequestBodySize: 0,
    readResponseBody: true,
  },
};

/**
 * The rate limit per destination host, across all accounts: 120 requests in
 * a fixed window of 60 seconds.
 */
export const HOST_RATE_LIMIT = { requests: 120, windowMs: 60_000 } as const;

/** True for a value of the closed list. */
export const isOutboundPurpose = (value: unknown): value is OutboundPurpose =>
  Arr.some(OUTBOUND_PURPOSES, (purpose) => purpose === value);
