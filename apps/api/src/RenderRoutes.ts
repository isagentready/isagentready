/**
 * The routes of the rendering unit:
 *
 * - `GET /og/scan/:domain` (`?scan_id=`, `?site=webmcpaudit`): the OG image.
 *   The route ignores `?v=`, the card version that keeps the page URL new.
 *   Port of `OgImageController.show/2`. `site=webmcpaudit` selects the card
 *   of WebMCP Audit, with the Agent interfaces score.
 * - `GET /internal/reports/download`: the PDF of the download token in the
 *   `x-report-download-token` header. The web route `/:locale/reports/:token`
 *   calls it through the service binding
 *   (`apps/web/src/routes/$locale/reports/$token.ts`). The token is not in
 *   the URL, because Workers Logs and traces store the URL of each request.
 * - Test hooks of the stack lane, only with `RENDERING_TEST_HOOKS=1` in a
 *   test stage (`ALCHEMY_TEST_STAGE`): no real deploy has them.
 */
import { Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import { signDownloadToken } from "@isagentready/rendering/download-token";
import { isUuid, OG_CARD_VERSION } from "@isagentready/rendering/keys";
import type * as Workflows from "alchemy/Workflows";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { clientIp } from "./http/frame/frame.ts";
import { notModified } from "./http/frame/conditional.ts";
import { readParams } from "./http/frame/body.ts";
import { queryParams } from "./http/frame/params.ts";
import { resolveReportDownload } from "./rendering/downloads.ts";
import { ogImage } from "./rendering/og.ts";
import type { ReportSettings, ReportWorkflow } from "./rendering/reportPipeline.ts";
import { DownloadSecrets } from "./rendering/services.ts";
import type { bindRendering } from "./RenderServices.ts";
import { ogFontsLayer, printStats, renderServicesLayer } from "./RenderServices.ts";

type RenderBindings = Effect.Success<typeof bindRendering>;
type ReportWorkflowClient = Effect.Success<
  ReturnType<typeof Workflows.RunWorkflow<typeof ReportWorkflow>>
>;

/** The static image of a page without its own OG image (`priv/static/images/og-default.png`). */
const FALLBACK_PATH = "/images/og-default.png";

/** An image of a named scan never changes. */
const PINNED_CACHE = "public, max-age=31536000, immutable";
/** The image of the latest scan changes with a new scan: caches ask again after 5 minutes. */
const LATEST_CACHE = "public, max-age=300";

type RenderServices = ReturnType<typeof renderServicesLayer>;

const ogRoute = (services: RenderServices) =>
  HttpRouter.add(
    "GET",
    "/og/scan/:domain",
    Effect.gen(function* () {
      const params = yield* HttpRouter.params;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = Option.getOrElse(
        HttpServerRequest.toURL(request),
        () => new URL("http://invalid/"),
      );
      const query = queryParams(url);
      const site = query.text("site") === "webmcpaudit" ? "webmcpaudit" : "isagentready";
      const result = yield* ogImage({
        domain: params["domain"] ?? "",
        scanId: query.text("scan_id"),
        site,
        clientIp: clientIp(request),
        holder: yield* (yield* SecureRandom.SecureRandom).uuidV4(),
      });
      if (result._tag === "Fallback") {
        return HttpServerResponse.redirect(FALLBACK_PATH, {
          status: 302,
          headers: { "cache-control": "public, max-age=60", "x-og-fallback": result.reason },
        });
      }
      const etag = `"og-v${OG_CARD_VERSION}-${site === "isagentready" ? "" : `${site}-`}${result.scanId}"`;
      const headers = {
        "cache-control": result.pinned ? PINNED_CACHE : LATEST_CACHE,
        etag,
        "x-content-type-options": "nosniff",
      };
      return notModified(request, etag)
        ? HttpServerResponse.empty({ status: 304, headers })
        : HttpServerResponse.uint8Array(result.png, { contentType: "image/png", headers });
    }).pipe(Effect.provide(Layer.merge(services, ogFontsLayer)), Effect.orDie),
  );

/** The header of the download token. `apps/web/src/server/rendering.ts` sets it. */
const DOWNLOAD_TOKEN_HEADER = "x-report-download-token";

const downloadRoute = (services: RenderServices) =>
  HttpRouter.add(
    "GET",
    "/internal/reports/download",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const noStore = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
      const token = request.headers[DOWNLOAD_TOKEN_HEADER] ?? "";
      const resolved = yield* Effect.result(resolveReportDownload(token));
      if (resolved._tag === "Failure") {
        yield* Effect.logError("Report download failed").pipe(
          Effect.annotateLogs({ reason: resolved.failure._tag }),
        );
        return HttpServerResponse.jsonUnsafe(
          { state: "unavailable" },
          { status: 503, headers: noStore },
        );
      }
      const download = resolved.success;
      switch (download.state) {
        case "ready":
          return HttpServerResponse.uint8Array(download.pdf, {
            contentType: "application/pdf",
            headers: {
              ...noStore,
              "content-disposition": 'inline; filename="isagentready-report.pdf"',
              "referrer-policy": "no-referrer",
            },
          });
        case "expired":
          return HttpServerResponse.jsonUnsafe(
            { state: "expired" },
            { status: 410, headers: noStore },
          );
        case "invalid":
          return HttpServerResponse.jsonUnsafe(
            { state: "invalid" },
            { status: 404, headers: noStore },
          );
        default: {
          const exhaustive: never = download;
          return exhaustive;
        }
      }
    }).pipe(Effect.provide(services), Effect.orDie),
  );

const TestRequest = Schema.Struct({
  scanId: Schema.String,
  email: Schema.String,
  locale: Schema.Literals(["en", "nl"]),
});

/** The test hooks: create a report request and read its state with a fresh token. */
const testRoutes = (services: RenderServices, workflow: ReportWorkflowClient) =>
  Layer.mergeAll(
    HttpRouter.add(
      "POST",
      "/internal/test/report-requests",
      Effect.gen(function* () {
        // The frame parsed the body before the router (`ParsedBody`).
        const body = yield* Schema.decodeUnknownEffect(TestRequest)(yield* readParams);
        const leads = yield* Leads;
        const lead = yield* leads.findOrCreate({
          email: body.email,
          companyName: null,
          source: "isagentready",
        });
        const scanning = yield* Scanning;
        const created = yield* scanning.requestReport({
          scanId: body.scanId,
          leadId: lead.lead.id,
          locale: body.locale,
        });
        yield* workflow.start({ requestId: created.id });
        return HttpServerResponse.jsonUnsafe({ requestId: created.id });
      }).pipe(Effect.provide(services), Effect.orDie),
    ),
    HttpRouter.add(
      "POST",
      "/internal/test/report-requests/:id/start",
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        yield* workflow.start({ requestId: params["id"] ?? "" });
        return HttpServerResponse.jsonUnsafe({ started: true });
      }).pipe(Effect.orDie),
    ),
    HttpRouter.add(
      "GET",
      "/internal/test/report-requests/:id",
      Effect.gen(function* () {
        const params = yield* HttpRouter.params;
        const id = params["id"] ?? "";
        if (!isUuid(id)) {
          return HttpServerResponse.empty({ status: 404 });
        }
        const scanning = yield* Scanning;
        const request = yield* scanning.getReportRequest(id);
        if (Option.isNone(request)) {
          return HttpServerResponse.empty({ status: 404 });
        }
        const report = yield* scanning.getReportForScanAndLead(
          request.value.scan_id,
          request.value.lead_id,
        );
        const secrets = yield* DownloadSecrets;
        const now = yield* Clock.currentTimeMillis;
        const tokenOf = (reportId: string, signedAt: number) =>
          secrets[0] === undefined
            ? Effect.succeed(null)
            : signDownloadToken({ secret: secrets[0], reportId, nowMillis: signedAt });
        return HttpServerResponse.jsonUnsafe({
          status: request.value.status,
          prints: printStats.prints,
          lastBlockedRequests: printStats.lastBlockedRequests,
          report: Option.isNone(report)
            ? null
            : {
                id: report.value.id,
                filePath: report.value.file_path,
                fileSizeBytes: report.value.file_size_bytes,
                downloadCount: report.value.download_count,
                token: yield* tokenOf(report.value.id, now),
                // Signed eight days ago: one day past the lifetime of seven days.
                expiredToken: yield* tokenOf(report.value.id, now - 8 * 86_400_000),
              },
        });
      }).pipe(Effect.provide(services), Effect.orDie),
    ),
  );

/** The routes of the rendering unit on its bindings. */
export const renderRoutes = (
  bindings: RenderBindings,
  settings: ReportSettings,
  workflow: ReportWorkflowClient,
): ReturnType<typeof makeRenderRoutes> => makeRenderRoutes(bindings, settings, workflow);

const makeRenderRoutes = (
  bindings: RenderBindings,
  settings: ReportSettings,
  workflow: ReportWorkflowClient,
) => {
  const services = renderServicesLayer(bindings, settings);
  return Layer.mergeAll(
    ogRoute(services),
    downloadRoute(services),
    ...(bindings.testHooks.enabled ? [testRoutes(services, workflow)] : []),
  );
};
