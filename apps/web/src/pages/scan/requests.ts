/**
 * The server handlers of the scan route: the exports of `?export=` and the form posts. A form
 * post works without JavaScript: a started scan redirects to its page, and every other outcome
 * renders the page with the outcome (the router reads `serverContext.scanPost`).
 */
import { m } from "@isagentready/i18n";
import {
  createApiClient,
  type ApiClient,
  type ScanStart,
  type Visitor,
} from "../../server/api-client.ts";
import { workerEnv } from "../../server/env.ts";
import { internalApi } from "../../server/internal-api.ts";
import { isSameSitePost } from "../../server/site-audits.ts";
import { scanLimitText, scanUrlError } from "./copy.ts";
import { leadStateOf } from "./lead-form.tsx";
import { latestPath } from "./paths.ts";
import { parseScanPath } from "./route-data.ts";
import type { ScanPost } from "./scan-page.tsx";

/** The route parameters that the handlers read. */
type Params = { readonly locale: string; readonly _splat?: string | undefined };

/** The client of the API Worker of the request. Tests give a client of their own. */
const workerApi = (): ApiClient => createApiClient(internalApi(workerEnv()));

const visitorOf = (request: Request): Visitor => ({
  ip: request.headers.get("cf-connecting-ip"),
});

const localeOf = (params: Params): string => (params.locale === "nl" ? "nl" : "en");

/** The site of the host, as `SiteResolver`. */
const siteOf = (request: Request): string =>
  new URL(request.url).hostname.replace(/^www\./, "") === "webmcpaudit.com"
    ? "webmcpaudit"
    : "isagentready";

const exportFormats = {
  markdown: { file: "report.md", type: "text/markdown; charset=utf-8" },
  prompt: { file: "prompt.txt", type: "text/plain; charset=utf-8" },
} as const;

type ExportFormat = keyof typeof exportFormats;

const exportFormatOf = (request: Request): ExportFormat | null => {
  const format = new URL(request.url).searchParams.get("export");
  return format === "markdown" || format === "prompt" ? format : null;
};

const download = (text: string, format: ExportFormat): Response =>
  new Response(text, {
    headers: {
      "content-type": exportFormats[format].type,
      "content-disposition": `attachment; filename="${exportFormats[format].file}"`,
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    },
  });

/** `?export=markdown` and `?export=prompt` of a completed report, as a download. */
export const scanExportResponse = async <R>(
  request: Request,
  params: Params,
  next: () => R,
  api: ApiClient = workerApi(),
): Promise<Response | R> => {
  const format = exportFormatOf(request);
  const path = parseScanPath(params._splat);
  if (format === null || path.kind === "invalid") {
    return next();
  }
  const result = await api.scanExport(
    {
      domain: path.domain,
      scanId: path.kind === "snapshot" ? path.scanId : null,
      compareTo: null,
      locale: localeOf(params),
      site: siteOf(request),
    },
    format,
    visitorOf(request),
  );
  return result.ok ? download(result.data.text, format) : next();
};

const text = (form: FormData, name: string, max: number): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.slice(0, max) : "";
};

/** The page outcome of a scan start that did not start a scan. */
export const scanPostOf = (start: ScanStart, value: string, rescan: boolean): ScanPost => {
  if (start.kind === "invalid") {
    return { kind: "form", value, error: scanUrlError(start.message) };
  }
  if (start.kind === "cooldown") {
    return { kind: "rescan", notice: { kind: "recent" } };
  }
  if (start.kind === "rate-limited") {
    return rescan
      ? { kind: "rescan", notice: { kind: "limit", retryAfterSeconds: start.retryAfterSeconds } }
      : { kind: "form", value, error: scanLimitText(start.retryAfterSeconds) };
  }
  return rescan
    ? { kind: "rescan", notice: { kind: "error" } }
    : { kind: "form", value, error: m.default_something_went_wrong_please_try_again_d3709005() };
};

const statuses: Partial<Record<ScanStart["kind"], number>> = { invalid: 422, "rate-limited": 429 };

/** The status of a rendered outcome: `422` for a refused URL, `429` for the scan limit. */
export const statusOf = (start: ScanStart): number => statuses[start.kind] ?? 200;

/** The page that the router renders with the outcome of a post, and its status. */
export type PostContext = { readonly scanPost: ScanPost; readonly scanPostStatus: number };

type Render<R> = (context: PostContext) => R | PromiseLike<R>;

const seeOther = (location: string): Response =>
  new Response(null, { status: 303, headers: { location } });

const forbidden = (): Response =>
  new Response("Forbidden", { status: 403, headers: { "content-type": "text/plain" } });

/** The report form: the outcome renders in the page. */
const reportPost = async <R>(
  request: Request,
  params: Params,
  form: FormData,
  render: Render<R>,
  api: ApiClient,
): Promise<R> => {
  const path = parseScanPath(params._splat);
  const email = text(form, "lead[email]", 1_024);
  const companyName = text(form, "lead[company_name]", 1_024);
  const outcome =
    path.kind === "invalid"
      ? null
      : await api.requestReport(
          {
            scanId: text(form, "scan_id", 64),
            domain: path.domain,
            email,
            companyName,
            locale: localeOf(params),
            site: siteOf(request),
          },
          visitorOf(request),
        );
  const state = leadStateOf(outcome?.ok === true ? outcome.data : null, email, companyName);
  return render({ scanPost: { kind: "lead", state }, scanPostStatus: 200 });
};

/** The scan form and the rescan form. A rescan is a post from a scan page. */
const scanPost = async <R>(
  request: Request,
  params: Params,
  form: FormData,
  render: Render<R>,
  api: ApiClient,
): Promise<Response | R> => {
  const value = text(form, "scan[url]", 4_096);
  const rescan = text(form, "rescan", 4) === "1" && parseScanPath(params._splat).kind !== "invalid";
  const start = await api.startScan(value, visitorOf(request));
  if (start.kind === "started" || (start.kind === "cooldown" && !rescan)) {
    return seeOther(latestPath(localeOf(params), start.domain));
  }
  return render({ scanPost: scanPostOf(start, value, rescan), scanPostStatus: statusOf(start) });
};

/** `POST /:locale/scan` and `POST /:locale/scan/<domain>`: the scan form and the report form. */
export const postResponse = async <R>(
  request: Request,
  params: Params,
  render: Render<R>,
  api: ApiClient = workerApi(),
): Promise<Response | R> => {
  // The check of the site audit pages: it replaces the CSRF token of the Phoenix forms.
  if (!isSameSitePost(request)) {
    return forbidden();
  }
  const form = await request.formData().catch(() => new FormData());
  return text(form, "intent", 16) === "report"
    ? reportPost(request, params, form, render, api)
    : scanPost(request, params, form, render, api);
};

/**
 * The rendered page of a form post with the status of its outcome. The router answers 200; the
 * status replaces it here.
 */
export const withStatus = <T>(result: T, status: number): T | Response => {
  const response: unknown =
    typeof result === "object" && result !== null ? Reflect.get(result, "response") : undefined;
  return status !== 200 && response instanceof Response
    ? new Response(response.body, { status, headers: response.headers })
    : result;
};
