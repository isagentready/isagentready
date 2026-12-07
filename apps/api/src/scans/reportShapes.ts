/**
 * The accepted and pending shapes of API v1. The contract of these
 * responses is `ScanAccepted` and `ScanPending` in `http/contract/schemas`.
 */
import * as Schema from "effect/Schema";

const ScanStatus = Schema.Literals(["pending", "running", "completed", "failed", "canceled"]);

/** `202` of `POST /api/v1/scan` for a created or an active scan. */
const ScanAccepted = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  status: ScanStatus,
  methodology_version: Schema.String,
  profiles: Schema.NullOr(Schema.Json),
  poll_url: Schema.String,
  retry_after: Schema.Int,
  message: Schema.String,
  /**
   * Only for a scan that this request created. `POST /api/v1/scans/{id}/cancel`
   * takes it as a bearer token.
   */
  cancel_token: Schema.optionalKey(Schema.String),
});
export type ScanAccepted = typeof ScanAccepted.Type;

/** `202` of `GET /api/v1/scan/{domain}` for a pending or running scan. */
const ScanPending = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  status: ScanStatus,
  methodology_version: Schema.String,
  profiles: Schema.NullOr(Schema.Json),
  retry_after: Schema.Int,
  message: Schema.String,
});
export type ScanPending = typeof ScanPending.Type;
