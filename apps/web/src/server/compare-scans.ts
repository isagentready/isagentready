/**
 * The start of the missing scans of the compare page (`POST /:locale/compare/:a/:b`). The route
 * loads this module inside its POST handler only, so the browser bundle never imports it.
 */
import { createApiClient } from "./api-client.ts";
import {
  compareApiPath,
  isSameOrigin,
  isWebMcpHost,
  noticeQuery,
  startNotice,
  type StartNotice,
} from "./compare-request.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import { siteBaseUrl, sites } from "../shell/site.ts";

/**
 * Starts a scan of each side whose latest scan is missing, failed or canceled, through the scan
 * API of the API Worker with the address of the visitor, so the quota of the visitor applies.
 * Then the visitor goes back to the page with `303`, with a notice when the scan API refused a
 * start.
 */
/** The answer to a POST that may not start scans, or `null` when it may. */
const refusal = (request: Request, locale: "en" | "nl"): Response | null => {
  if (!isSameOrigin(request)) {
    return new Response("Forbidden", { status: 403, headers: { "content-type": "text/plain" } });
  }
  // webmcpaudit.com has no compare page: the GET redirects, so the POST starts no scan.
  return isWebMcpHost(request)
    ? new Response(null, {
        status: 302,
        headers: { location: `${siteBaseUrl(sites.isagentready)}/${locale}/compare` },
      })
    : null;
};

type ApiClient = ReturnType<typeof createApiClient>;
type CompareView = Extract<
  Awaited<ReturnType<ApiClient["comparePage"]>>,
  { readonly ok: true }
>["data"];

/** The sides whose latest scan is missing, failed or canceled. */
const startable = (view: CompareView) =>
  view.state === "pending"
    ? [view.a, view.b].filter((side) => ["none", "failed", "canceled"].includes(side.status))
    : [];

export const startScans = async (
  request: Request,
  locale: "en" | "nl",
  a: string,
  b: string,
): Promise<Response> => {
  const refused = refusal(request, locale);
  if (refused !== null) {
    return refused;
  }
  const env = workerEnv();
  const pages = createApiClient(internalApi(env));
  const back = (notice: StartNotice | null): Response =>
    new Response(null, {
      status: 303,
      headers: {
        location: `/${locale}/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}${noticeQuery(notice)}`,
      },
    });
  const page = await pages.comparePage(compareApiPath({ locale, a, b }));
  if (!page.ok) {
    // The sides are not known, so no scan starts.
    return back({ kind: "failed" });
  }
  const client = request.headers.get("cf-connecting-ip") ?? "";
  const api = createApiClient(env.API);
  const results = await Promise.all(
    startable(page.data).map((side) => api.startScanStatus(side.domain, client)),
  );
  return back(startNotice(results));
};
