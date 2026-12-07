/**
 * The pending shapes of API v1: the `202` body of `ScanController.show/2`
 * for a pending or a running scan. A completed scan is the v1 report of
 * `packages/report` (`buildV1`).
 */
import type { ScanRow } from "@isagentready/db/Rows";
import type { ScanPending } from "./reportShapes.ts";

/** Seconds between two polls. `@poll_interval_seconds`. */
export const POLL_INTERVAL_SECONDS = 5;

/** `Scanning.methodology_label/1`. */
export const methodologyLabel = (scan: ScanRow): string => scan.methodology_version ?? "legacy";

/** The `202` body of `show/2` for a pending or running scan. */
export const pendingBody = (scan: ScanRow, domain: string): ScanPending => ({
  id: scan.id,
  domain,
  status: scan.status,
  methodology_version: methodologyLabel(scan),
  profiles: null,
  retry_after: POLL_INTERVAL_SECONDS,
  message: `Scan is ${scan.status}. Poll this endpoint for results after the number of seconds in Retry-After.`,
});
