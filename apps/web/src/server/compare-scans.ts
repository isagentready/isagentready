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

/** The sides whose latest scan is missing, failed or canceled. */
const startable = (view: Awaited<ReturnType<ReturnType<typeof createApiClient>["comparePage"]>>) =>
  view.ok && view.data.state === "pending"
    ? [view.data.a, view.data.b].filter((side) =>
        ["none", "failed", "canceled"].includes(side.status),
      )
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
  const sides = startable(await pages.comparePage(compareApiPath({ locale, a, b })));
  const client = request.headers.get("cf-connecting-ip") ?? "";
  const api = createApiClient(env.API);
  const results = await Promise.all(sides.map((side) => api.startScanStatus(side.domain, client)));
  const back = `/${locale}/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;
  return new Response(null, {
    status: 303,
    headers: { location: `${back}${noticeQuery(startNotice(results))}` },
  });
};
