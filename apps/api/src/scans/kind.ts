/** What a scan measures: a complete site, or one page (docs/architecture/page-scans.md). */
import * as Context from "effect/Context";

export type ScanKind = "site" | "page";

/**
 * True when page scans are on (`PAGE_SCANS_ENABLED`). While it is false, no
 * request and no cron run reads the page scan tables.
 */
export const PageScansEnabled = Context.Reference<boolean>("@isagentready/api/PageScansEnabled", {
  defaultValue: () => false,
});
