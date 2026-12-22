/**
 * The handlers of the scan page group. Each endpoint spends one unit of an
 * hourly bucket per client address before it reads data. The web app sends
 * the `cf-connecting-ip` of the visitor, so a visitor spends their own units.
 *
 * | Endpoint | Bucket | Limit per hour |
 * | --- | --- | --- |
 * | `scan-page`, `scans/:id/state`, `scan-export`, `sitemap-domains` | `web_read:<ip>` | 1 200 |
 * | `scan-target` | `web_check:<ip>` | 600 |
 * | `report-requests` | `lead:<ip>` | 20 (`leads_per_ip_per_hour`) |
 * | `leads/verify` | `email_link:<ip>` | 100 (`email_links_per_ip_per_hour`) |
 * | `leads/unsubscribe` | exempt (RFC 8058 one-click) | signed token authorizes the update |
 */
import { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import type { ScanTargetCheck } from "@isagentready/scan-page/model";
import { urlText } from "@isagentready/scan-page/page-scan-build";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import { LeadActions, leadActionStatus, type LeadAction } from "../../reportMail/actions.ts";
import {
  loadScanExport,
  loadScanPage,
  loadScanState,
  type ScanPageQuery,
} from "../../scanPage/load.ts";
import { requestReport } from "../../scanPage/reportRequest.ts";
import { PageScansEnabled } from "../../scans/kind.ts";
import { pageTarget, scanTarget } from "../../scans/target.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { ParsedBody, readParams } from "../frame/body.ts";
import { clientIp } from "../frame/frame.ts";
import { jsonResponse } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";
import { localeOf, notFound, scanPageLimits, searchParams, siteOf, withLimit } from "./webReads.ts";

const pageQuery = Effect.map(searchParams, (params): ScanPageQuery => ({
  domain: params.get("domain") ?? "",
  scanId: params.get("scan_id"),
  compareTo: params.get("compare_to"),
  locale: localeOf(params.get("locale")),
  site: siteOf(params.get("site")),
}));

const stringParam = (params: Readonly<Record<string, unknown>>, key: string): string => {
  const value = params[key];
  return typeof value === "string" ? value : "";
};

const reportRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const params = yield* readParams;
  const outcome = yield* requestReport({
    ip: clientIp(request),
    scanId: stringParam(params, "scan_id"),
    domain: stringParam(params, "domain"),
    email: stringParam(params, "email"),
    companyName: stringParam(params, "company_name"),
    locale: localeOf(stringParam(params, "locale")),
    source: siteOf(stringParam(params, "site")),
  });
  return jsonResponse(outcome);
});

const submitLeadAction = (action: LeadAction) =>
  Effect.gen(function* () {
    const { params } = yield* ParsedBody;
    const outcome = yield* (yield* LeadActions).submit(action, params["token"]);
    return jsonResponse(
      { status: outcome },
      {
        status: leadActionStatus(outcome),
        headers: { "cache-control": "no-store" },
      },
    );
  });

/**
 * The URL check of the scan form. With page scans on, it also gives the page of a URL with a path.
 * A path that a page scan refuses gives no page: the site scan of the URL stays possible.
 */
const urlCheck = (url: string, pageScans: boolean): ScanTargetCheck => {
  const site = scanTarget(url);
  if (!pageScans || !site.ok) {
    return site;
  }
  const page = pageTarget(url);
  return page.ok && page.path !== "/"
    ? { ...site, page: { url: page.targetUrl, path_text: urlText(page.path) } }
    : site;
};

/** The handlers of the scan page group. */
export const scanPageHandlers: GroupLayer<"scanPage"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "scanPage",
  (group) =>
    group
      .handle("scanPage", () =>
        withLimit(
          "web_read",
          scanPageLimits.read,
          Effect.map(Effect.flatMap(pageQuery, loadScanPage), (page) => jsonResponse(page)),
        ).pipe(Effect.orDie),
      )
      .handle("scanState", ({ params }) =>
        withLimit(
          "web_read",
          scanPageLimits.read,
          Effect.flatMap(loadScanState(params.id), (state) =>
            Option.match(state, {
              onNone: () => notFound,
              onSome: (value) => Effect.succeed(jsonResponse(value)),
            }),
          ),
        ).pipe(Effect.orDie),
      )
      .handle("scanTarget", () =>
        withLimit(
          "web_check",
          scanPageLimits.check,
          Effect.map(Effect.all([searchParams, PageScansEnabled]), ([params, pageScans]) =>
            jsonResponse(urlCheck(params.get("url") ?? "", pageScans)),
          ),
        ),
      )
      .handle("scanExport", () =>
        withLimit(
          "web_read",
          scanPageLimits.read,
          Effect.gen(function* () {
            const params = yield* searchParams;
            const query = yield* pageQuery;
            const text = yield* loadScanExport(
              query,
              params.get("format") === "prompt" ? "prompt" : "markdown",
            );
            return yield* Option.match(text, {
              onNone: () => notFound,
              onSome: (value) => Effect.succeed(jsonResponse(value)),
            });
          }),
        ).pipe(Effect.orDie),
      )
      .handle("sitemapDomains", () =>
        withLimit(
          "web_read",
          scanPageLimits.read,
          Effect.map(
            Effect.flatMap(Scanning, (scanning) => scanning.sitemapDomains),
            (rows) =>
              jsonResponse(
                Arr.map(rows, (row) => ({
                  domain: row.domain,
                  completedAt: DateTime.formatIso(DateTime.makeUnsafe(row.completed_at)),
                })),
              ),
          ),
        ).pipe(Effect.orDie),
      )
      .handle("reportRequest", () => reportRequest.pipe(Effect.orDie))
      .handle("verifyLead", () =>
        withLimit("email_link", scanPageLimits.emailLink, submitLeadAction("verify")),
      )
      .handle("unsubscribeLead", () => submitLeadAction("unsubscribe")),
);
