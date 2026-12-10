/**
 * The endpoints of the scan page of the web app. They are not part of the
 * public contract: `openapi.json` leaves them out, and the web app calls them
 * through its service binding. They hold no data that the public scan page
 * does not show, and each has an hourly limit per client address
 * (`handlers/scanPageHandlers.ts`).
 */
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

export class ScanPageGroup extends HttpApiGroup.make("scanPage")
  .add(HttpApiEndpoint.get("scanPage", "/internal/web/scan-page", { success: Schema.Unknown }))
  .add(
    HttpApiEndpoint.get("scanState", "/internal/web/scans/:id/state", {
      params: { id: Schema.String },
      success: Schema.Unknown,
    }),
  )
  .add(HttpApiEndpoint.get("scanTarget", "/internal/web/scan-target", { success: Schema.Unknown }))
  .add(HttpApiEndpoint.get("scanExport", "/internal/web/scan-export", { success: Schema.Unknown }))
  .add(
    HttpApiEndpoint.get("sitemapDomains", "/internal/web/sitemap-domains", {
      success: Schema.Unknown,
    }),
  )
  .add(
    HttpApiEndpoint.post("reportRequest", "/internal/web/report-requests", {
      success: Schema.Unknown,
    }),
  )
  .add(
    HttpApiEndpoint.post("verifyLead", "/internal/web/leads/verify", { success: Schema.Unknown }),
  )
  .add(
    HttpApiEndpoint.post("unsubscribeLead", "/internal/web/leads/unsubscribe", {
      success: Schema.Unknown,
    }),
  )
  .annotateMerge(OpenApi.annotations({ exclude: true })) {}
