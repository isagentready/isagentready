/**
 * The web side of the rendering unit. The API Worker renders and stores the
 * files; these handlers pass a request on through the service binding.
 *
 * - `/og/scan/:domain`: the OG image, with its cache headers and `304`.
 * - `/:locale/reports/:token`: the PDF of a download token. Phoenix
 *   redirected a bad link to the home page with a flash message; the route
 *   renders the message inside the site layout with the status (`404`,
 *   `410` or `503`).
 */
import type { ApiFetcher } from "./internal-api.ts";

/** The origin of internal requests. The binding ignores the host. */
const internalOrigin = "https://api.internal";

/** The request headers that the API Worker reads. */
const forwardedHeaders = ["if-none-match", "cf-connecting-ip"];

/**
 * The header that carries a report download token to the API Worker. The
 * token stays out of the URL, because Workers Logs and traces store the URL
 * of each request. `apps/api/src/RenderRoutes.ts` reads it.
 */
export const DOWNLOAD_TOKEN_HEADER = "x-report-download-token";

const internalRequest = (
  path: string,
  source: Request,
  extra: Readonly<Record<string, string>> = {},
): Request => {
  const headers = new Headers(extra);
  for (const name of forwardedHeaders) {
    const value = source.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return new Request(`${internalOrigin}${path}`, { headers, redirect: "manual" });
};

/** `GET /og/scan/:domain`: the API answer as it is. */
export const ogImageResponse = (
  api: ApiFetcher,
  request: Request,
  domain: string,
): Promise<Response> => {
  const url = new URL(request.url);
  const scanId = url.searchParams.get("scan_id");
  const query = scanId === null ? "" : `?scan_id=${encodeURIComponent(scanId)}`;
  return api.fetch(internalRequest(`/og/scan/${encodeURIComponent(domain)}${query}`, request));
};

/** The answer of a download link: the PDF, or the status of a failure. */
type ReportDownload =
  | { readonly kind: "pdf"; readonly response: Response }
  | { readonly kind: "failed"; readonly status: 404 | 410 | 503 };

/**
 * `GET /:locale/reports/:token`. The token never appears in the answer. A failure
 * keeps its status; the route renders the message inside the site layout.
 */
export const reportDownload = async (
  api: ApiFetcher,
  request: Request,
  token: string,
): Promise<ReportDownload> => {
  const response = await api.fetch(
    internalRequest("/internal/reports/download", request, { [DOWNLOAD_TOKEN_HEADER]: token }),
  );
  if (response.status === 200 && response.headers.get("content-type") === "application/pdf") {
    return { kind: "pdf", response };
  }
  return {
    kind: "failed",
    status: response.status === 404 || response.status === 410 ? response.status : 503,
  };
};
