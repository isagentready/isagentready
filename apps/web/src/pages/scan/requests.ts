/**
 * The server handlers of the scan route: the exports of `?export=` and the form posts. A form
 * post works without JavaScript: a started scan redirects to its page, and every other outcome
 * renders the page with the outcome (the router reads `serverContext.scanPost`).
 */
import { m } from "@isagentready/i18n";
import {
  createApiClient,
  type ApiClient,
  type ApiError,
  type PageScanStart,
  type ScanStart,
  type Visitor,
} from "../../server/api-client.ts";
import { workerEnv } from "../../server/env.ts";
import { internalApi } from "../../server/internal-api.ts";
import { isSameSitePost } from "../../server/site-audit-cookies.ts";
import { pageScanLimitText, scanLimitText, scanUrlError } from "./copy.ts";
import { leadStateOf } from "./lead-form.tsx";
import { enteredUrl, siteOf, startEnteredScan } from "./entered-page.ts";
import { enteredPath, pageScanPath } from "./paths.ts";
import { pageScanQueryOf, parseScanPath } from "./route-data.ts";
import type { ScanPost } from "./scan-page.tsx";

/** The route parameters that the handlers read. */
type Params = { readonly locale: string; readonly _splat?: string | undefined };

/** The client of the API Worker of the request. Tests give a client of their own. */
const workerApi = (): ApiClient => createApiClient(internalApi(workerEnv()));

const visitorOf = (request: Request): Visitor => ({
  ip: request.headers.get("cf-connecting-ip"),
});

const localeOf = (params: Params): string => (params.locale === "nl" ? "nl" : "en");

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

/**
 * The answer to an export of a page scan that the API could not read now, or `null` for a page
 * scan without a report: its page says why there is none.
 */
const failedExport = (error: ApiError): Response | null => {
  if (error.kind === "not-found") {
    return null;
  }
  const [status, message, headers] =
    error.kind === "rate-limited"
      ? ([
          429,
          m.default_you_ve_submitted_too_many_requests_70e0562f(),
          { "retry-after": String(error.retryAfterSeconds) },
        ] as const)
      : ([503, m.default_something_went_wrong_please_try_again_d3709005(), {}] as const);
  return new Response(`${message}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...headers },
  });
};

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
  const locale = localeOf(params);
  const site = siteOf(request);
  const query = pageScanQueryOf(params._splat, locale, site);
  if (path.kind === "page" && query === null) {
    // A page scan path on the WebMCP Audit site: the page answers 404.
    return next();
  }
  if (query !== null) {
    const page = await api.pageScanExport(query, format, visitorOf(request));
    return page.ok ? download(page.data.text, format) : (failedExport(page.error) ?? next());
  }
  const result = await api.scanExport(
    {
      domain: path.domain,
      scanId: path.kind === "snapshot" ? path.scanId : null,
      compareTo: null,
      locale,
      site,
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
export type PostContext = {
  readonly scanPost: ScanPost | null;
  readonly scanPostStatus: number;
  /** The seconds to wait after a 429. */
  readonly scanPostRetryAfter?: number;
};

/** The wait of a refused start, for the `retry-after` header of the page. */
const retryAfterOf = (start: PageScanStart): Pick<PostContext, "scanPostRetryAfter"> =>
  "retryAfterSeconds" in start ? { scanPostRetryAfter: start.retryAfterSeconds } : {};

type Render<R> = (context: PostContext) => R | PromiseLike<R>;

/** A redirect to a path of this site. A header holds no Unicode domain, so the path is encoded. */
const seeOther = (path: string): Response => {
  const { pathname, search } = new URL(path, "https://isagentready.com");
  return new Response(null, { status: 303, headers: { location: `${pathname}${search}` } });
};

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

/** The page outcome of a page scan that did not start, and its status. */
const pageScanPostOf = (start: PageScanStart, value: string, rescan: boolean): PostContext => {
  if (start.kind === "not-found") {
    return { scanPost: null, scanPostStatus: 404 };
  }
  if (start.kind === "site-limit") {
    const { retryAfterSeconds } = start;
    return {
      scanPost: rescan
        ? { kind: "rescan", notice: { kind: "site-limit", retryAfterSeconds } }
        : { kind: "form", target: "page", value, error: pageScanLimitText(retryAfterSeconds) },
      scanPostStatus: 429,
      ...retryAfterOf(start),
    };
  }
  const post = scanPostOf(start, value, rescan);
  return {
    scanPost: post.kind === "form" ? { ...post, target: "page" } : post,
    scanPostStatus: start.kind === "failed" ? 503 : statusOf(start),
    ...retryAfterOf(start),
  };
};

/**
 * The form that scans one page. A started scan and a recent result redirect to the page of the
 * scan, so its URL is the same for each way to start it.
 */
const pageScanPost = async <R>(
  request: Request,
  params: Params,
  form: FormData,
  render: Render<R>,
  api: ApiClient,
): Promise<Response | R> => {
  if (siteOf(request) === "webmcpaudit") {
    return render(pageScanPostOf({ kind: "not-found" }, "", false));
  }
  const value = enteredUrl(form.get("scan[url]"));
  const rescan = text(form, "rescan", 4) === "1" && parseScanPath(params._splat).kind === "page";
  const start = await api.startPageScan(value, visitorOf(request));
  if ((start.kind === "started" || start.kind === "cooldown") && start.scanId !== null) {
    const path = pageScanPath(localeOf(params), start.domain, start.scanId);
    return seeOther(start.kind === "cooldown" ? `${path}?notice=recent` : path);
  }
  return render(pageScanPostOf(start, value, rescan));
};

/** The scan form and the rescan form. A rescan is a post from a scan page. */
const scanPost = async <R>(
  request: Request,
  params: Params,
  form: FormData,
  render: Render<R>,
  api: ApiClient,
): Promise<Response | R> => {
  const value = enteredUrl(form.get("scan[url]"));
  const rescan = text(form, "rescan", 4) === "1" && parseScanPath(params._splat).kind !== "invalid";
  const start = await startEnteredScan(api, value, visitorOf(request), siteOf(request));
  if (start.kind === "started" || (start.kind === "cooldown" && !rescan)) {
    return seeOther(enteredPath(localeOf(params), start.domain, start.page));
  }
  return render({
    scanPost: scanPostOf(start, value, rescan),
    scanPostStatus: statusOf(start),
    ...retryAfterOf(start),
  });
};

/** `POST /:locale/scan` and `POST /:locale/scan/<path>`: the scan forms and the report form. */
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
  if (text(form, "intent", 16) === "report") {
    return reportPost(request, params, form, render, api);
  }
  // A post to the path of a page scan is a page scan too, so the path answers 404 without them.
  const isPage =
    text(form, "scan[target]", 16) === "page" || parseScanPath(params._splat).kind === "page";
  const start = isPage ? pageScanPost : scanPost;
  return start(request, params, form, render, api);
};

/**
 * The rendered page of a form post with the status of its outcome and the wait after a limit. The
 * router answers 200; the status replaces it here.
 */
export const withStatus = <T>(
  result: T,
  { scanPostStatus: status, scanPostRetryAfter: retryAfter }: PostContext,
): T | Response => {
  const response: unknown =
    typeof result === "object" && result !== null ? Reflect.get(result, "response") : undefined;
  if (status === 200 || !(response instanceof Response)) {
    return result;
  }
  const headers = new Headers(response.headers);
  if (retryAfter !== undefined) {
    headers.set("retry-after", String(retryAfter));
  }
  return new Response(response.body, { status, headers });
};
