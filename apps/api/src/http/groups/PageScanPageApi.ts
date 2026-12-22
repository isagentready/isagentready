/**
 * The endpoints of the page of a page scan in the web app. As those of the
 * scan page (`ScanPageApi.ts`), they are internal, and `openapi.json` leaves
 * them out. They are a part of `PageScansApi`, so a Worker without
 * `PAGE_SCANS_ENABLED` answers 404 to each of them.
 *
 * No URL of these endpoints holds the path of a page. The start reads the
 * page URL from its body.
 */
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

export class PageScanPageGroup extends HttpApiGroup.make("pageScanPage")
  .add(HttpApiEndpoint.get("pageScanPage", "/internal/web/page-scan", { success: Schema.Unknown }))
  .add(
    HttpApiEndpoint.get("pageScanExport", "/internal/web/page-scan-export", {
      success: Schema.Unknown,
    }),
  )
  .add(
    HttpApiEndpoint.get("pageScanState", "/internal/web/page-scans/:id/state", {
      params: { id: Schema.String },
      success: Schema.Unknown,
    }),
  )
  .add(
    HttpApiEndpoint.post("startWebPageScan", "/internal/web/page-scans", {
      success: Schema.Unknown,
    }),
  )
  .annotateMerge(OpenApi.annotations({ exclude: true })) {}
