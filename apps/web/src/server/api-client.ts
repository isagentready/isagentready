/**
 * The typed client of the API Worker. Server code of the web app reaches the API through the
 * service binding `API` and never through the public network. A page loads data with a server
 * function that calls this client (see docs/development/web-pages.md).
 *
 * The API units add one method for each endpoint that a page needs. When the API contract moves
 * to a package, an implementation with `HttpApiClient` can replace `createApiClient` without a
 * change of the interface.
 *
 * A call made for a visitor sends the `cf-connecting-ip` of the visitor, so the hourly limits of
 * the API count the units of that visitor.
 */
import {
  ReportRequestOutcome,
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
} from "@isagentready/scan-page/model";
import { PageScanModel } from "@isagentready/scan-page/page-scan";
import * as Schema from "effect/Schema";
import type { BenchmarkView } from "@isagentready/rankings-page/benchmark-model";
import type { CompareView } from "@isagentready/rankings-page/compare-model";
import type { HomeView, RankingsView, UnrankedView } from "@isagentready/rankings-page/model";
import type { ApiFetcher } from "./internal-api.ts";
import { isBenchmarkView, isCompareView, isHomeView, isRankingsView } from "./page-views.ts";

/** A failure of an API call. The page decides what the visitor sees. */
export type ApiError =
  | { readonly kind: "unavailable"; readonly status: number }
  | { readonly kind: "not-found" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "invalid-response" };

export type ApiResult<A> =
  | { readonly ok: true; readonly data: A }
  | { readonly ok: false; readonly error: ApiError };

type Health = { readonly status: "ok" };

/** One scanned domain entry for the XML sitemap. */
export type ScannedDomain = {
  readonly domain: string;
  /** The ISO date and time of the completed scan, or null. */
  readonly completedAt: string | null;
};

/** The address of the visitor, from `cf-connecting-ip`. `null` outside a visitor request. */
export type Visitor = { readonly ip: string | null };

/** The query of the scan page data. */
export type ScanPageQuery = {
  readonly domain: string;
  readonly scanId: string | null;
  readonly compareTo: string | null;
  readonly locale: string;
  readonly site: string;
};

/** The answer of `POST /internal/web/scans` as the scan form needs it. */
export type ScanStart =
  | {
      readonly kind: "started";
      readonly domain: string;
      readonly scanId: string;
      /** True for a scan that this request created, false for a scan that was already active. */
      readonly created: boolean;
    }
  | { readonly kind: "cooldown"; readonly domain: string; readonly scanId: string | null }
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "failed" };

/** The answer of `POST /internal/web/page-scans`. */
export type PageScanStart =
  | ScanStart
  /** The hourly page scans of the site are used up. */
  | { readonly kind: "site-limit"; readonly retryAfterSeconds: number }
  /** The API Worker has no page scans. */
  | { readonly kind: "not-found" };

/** The query of the page of a page scan. */
export type PageScanQuery = {
  readonly domain: string;
  readonly scanId: string;
  readonly locale: string;
};

type ReportForm = {
  readonly scanId: string;
  readonly domain: string;
  readonly email: string;
  readonly companyName: string;
  readonly locale: string;
  readonly site: string;
};

export type ApiClient = {
  /** `GET /health` of the API Worker. */
  readonly health: () => Promise<ApiResult<Health>>;
  /** The view model of a scan page. */
  readonly scanPage: (query: ScanPageQuery, visitor: Visitor) => Promise<ApiResult<ScanPageModel>>;
  /** The state of one scan, for the polling fallback of the progress. */
  readonly scanState: (scanId: string, visitor: Visitor) => Promise<ApiResult<ScanState>>;
  /** The URL check of the scan form. */
  readonly scanTarget: (url: string, visitor: Visitor) => Promise<ApiResult<ScanTargetCheck>>;
  /** The Markdown or the prompt of a completed report. */
  readonly scanExport: (
    query: ScanPageQuery,
    format: "markdown" | "prompt",
    visitor: Visitor,
  ) => Promise<ApiResult<ScanExport>>;
  /** The domains with a completed public scan, for the XML sitemap. */
  readonly sitemapDomains: (visitor: Visitor) => Promise<ApiResult<ReadonlyArray<ScannedDomain>>>;
  /**
   * Starts a scan through `POST /internal/web/scans`: the answer of `POST /api/v1/scan` plus the
   * initiation state.
   */
  readonly startScan: (url: string, visitor: Visitor) => Promise<ScanStart>;
  /** The view model of the page of a page scan. */
  readonly pageScan: (query: PageScanQuery, visitor: Visitor) => Promise<ApiResult<PageScanModel>>;
  /** The state of one page scan, for the polling fallback of the progress. */
  readonly pageScanState: (scanId: string, visitor: Visitor) => Promise<ApiResult<ScanState>>;
  /** The Markdown or the prompt of a completed page report. */
  readonly pageScanExport: (
    query: PageScanQuery,
    format: "markdown" | "prompt",
    visitor: Visitor,
  ) => Promise<ApiResult<PageScanExport>>;
  /** Starts a scan of one page. The URL of the page travels in the body. */
  readonly startPageScan: (url: string, visitor: Visitor) => Promise<PageScanStart>;
  /** Requests the PDF report of a completed scan. */
  readonly requestReport: (
    form: ReportForm,
    visitor: Visitor,
  ) => Promise<ApiResult<ReportRequestOutcome>>;
  /**
   * `GET /pages/{locale}/rankings[/{industry}]?<query>`: the view model of one rankings view.
   * The caller builds the path from bounded values (`src/server/rankings-page.ts`).
   */
  readonly rankingsPage: (path: string) => Promise<ApiResult<RankingsView | UnrankedView>>;
  /** `GET /pages/{locale}/home`: the statistics and the top rankings of the home page. */
  readonly homePage: (locale: "en" | "nl") => Promise<ApiResult<HomeView>>;
  /** `GET /pages/{locale}/compare?a=&b=`: the view model of the compare page. */
  readonly comparePage: (path: string) => Promise<ApiResult<CompareView>>;
  /** `GET /pages/{locale}/benchmarks/state-of-agent-ready-web[/{version}]`: benchmark report view. */
  readonly benchmarkPage: (path: string) => Promise<ApiResult<BenchmarkView>>;
  /**
   * `POST /api/v1/scan` for a domain, with the address of the visitor in `cf-connecting-ip`, so
   * the scan quota of the visitor applies. The result is the status of the answer and its
   * `retry-after` in seconds.
   */
  readonly startScanStatus: (
    domain: string,
    clientIp: string,
  ) => Promise<{ readonly status: number; readonly retryAfter: number | null }>;
};

/** The origin of internal requests. The binding ignores the host. */
const internalOrigin = "https://api.internal";

const isHealth = (value: unknown): value is Health =>
  typeof value === "object" && value !== null && "status" in value && value.status === "ok";

const readJson = async (response: Response): Promise<unknown> =>
  response.json().catch((): unknown => undefined);

type Checked =
  | { readonly ok: true; readonly response: Response }
  | { readonly ok: false; readonly error: ApiError };

const retryAfterOf = (response: Response): number => {
  const value = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
  return Number.isInteger(value) && value > 0 ? value : 60;
};

/** A response with a success status, or the failure of the call. */
const check = (response: Response | null): Checked => {
  if (response === null) {
    return { ok: false, error: { kind: "unavailable", status: 0 } };
  }
  if (response.status === 404) {
    return { ok: false, error: { kind: "not-found" } };
  }
  if (response.status === 429) {
    return {
      ok: false,
      error: { kind: "rate-limited", retryAfterSeconds: retryAfterOf(response) },
    };
  }
  return response.ok
    ? { ok: true, response }
    : { ok: false, error: { kind: "unavailable", status: response.status } };
};

const headersFor = (visitor: Visitor | null): Record<string, string> => ({
  accept: "application/json",
  ...(visitor === null || visitor.ip === null ? {} : { "cf-connecting-ip": visitor.ip }),
});

const send = (api: ApiFetcher, request: Request): Promise<Response | null> =>
  api.fetch(request).catch(() => null);

const decoded = async <A>(
  checked: Checked,
  decode: (value: unknown) => value is A,
): Promise<ApiResult<A>> => {
  if (!checked.ok) {
    return checked;
  }
  const body = await readJson(checked.response);
  return decode(body)
    ? { ok: true, data: body }
    : { ok: false, error: { kind: "invalid-response" } };
};

const getJson = async <A>(
  api: ApiFetcher,
  path: string,
  decode: (value: unknown) => value is A,
  visitor: Visitor | null = null,
): Promise<ApiResult<A>> =>
  decoded(
    check(
      await send(api, new Request(`${internalOrigin}${path}`, { headers: headersFor(visitor) })),
    ),
    decode,
  );

const postForm = async <A>(
  api: ApiFetcher,
  path: string,
  form: Readonly<Record<string, string>>,
  decode: (value: unknown) => value is A,
  visitor: Visitor,
): Promise<ApiResult<A>> =>
  decoded(
    check(
      await send(
        api,
        new Request(`${internalOrigin}${path}`, {
          method: "POST",
          headers: { ...headersFor(visitor), "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(form),
        }),
      ),
    ),
    decode,
  );

const pageParams = (query: ScanPageQuery): URLSearchParams =>
  new URLSearchParams({
    domain: query.domain,
    locale: query.locale,
    site: query.site,
    ...(query.scanId === null ? {} : { scan_id: query.scanId }),
    ...(query.compareTo === null ? {} : { compare_to: query.compareTo }),
  });

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const isExport = Schema.is(Schema.Struct({ text: Schema.String, path: Schema.String }));

const isPageScanExport = Schema.is(Schema.Struct({ text: Schema.String }));

const isScannedDomains = Schema.is(
  Schema.Array(
    Schema.Struct({
      domain: Schema.String,
      completedAt: Schema.NullOr(Schema.String),
    }),
  ),
);

/** An export of a report and the canonical path of the report. */
export type ScanExport = { readonly text: string; readonly path: string };

/** An export of a page report. */
type PageScanExport = Pick<ScanExport, "text">;

const textField = (body: unknown, key: string): string | null => {
  const value = field(body, key);
  return typeof value === "string" ? value : null;
};

/** 202 for a new or an active scan, 200 for a scan in the cooldown, else `null`. */
const acceptedStart = (status: number, body: unknown): ScanStart | null => {
  const domain = textField(body, "domain");
  const id = textField(body, "id");
  if (status === 202 && domain !== null && id !== null) {
    // The cancel token is no proof: the API omits it when its registration fails (#409).
    return {
      kind: "started",
      domain,
      scanId: id,
      created: (textField(body, "initiation") ?? textField(body, "state")) === "created",
    };
  }
  return status === 200 && domain !== null ? { kind: "cooldown", domain, scanId: id } : null;
};

/** 429 for the scan limit, 422 with the text of the URL check, else a failure. */
const refusedStart = (response: Response, body: unknown): ScanStart => {
  if (response.status === 429) {
    return { kind: "rate-limited", retryAfterSeconds: retryAfterOf(response) };
  }
  const detail = textField(body, "detail");
  return response.status === 422 && detail !== null
    ? { kind: "invalid", message: detail }
    : { kind: "failed" };
};

/** The answer of `POST /internal/web/scans`. */
const scanStartOf = async (response: Response | null): Promise<ScanStart> => {
  if (response === null) {
    return { kind: "failed" };
  }
  const body = await readJson(response);
  return acceptedStart(response.status, body) ?? refusedStart(response, body);
};

/** The answer of `POST /internal/web/page-scans`. */
const pageScanStartOf = async (response: Response | null): Promise<PageScanStart> => {
  if (response === null) {
    return { kind: "failed" };
  }
  if (response.status === 404) {
    return { kind: "not-found" };
  }
  const body = await readJson(response);
  return response.status === 429 && textField(body, "reason") === "page_scan_budget"
    ? { kind: "site-limit", retryAfterSeconds: retryAfterOf(response) }
    : (acceptedStart(response.status, body) ?? refusedStart(response, body));
};

/** A form post with the URL to scan. */
const startRequest = (path: string, url: string, visitor: Visitor): Request =>
  new Request(`${internalOrigin}${path}`, {
    method: "POST",
    headers: { ...headersFor(visitor), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ url }),
  });

const pageScanParams = (query: PageScanQuery): URLSearchParams =>
  new URLSearchParams({ domain: query.domain, scan_id: query.scanId, locale: query.locale });

export const createApiClient = (api: ApiFetcher): ApiClient => ({
  health: () => getJson(api, "/health", isHealth),
  scanPage: (query, visitor) =>
    getJson(api, `/internal/web/scan-page?${pageParams(query)}`, Schema.is(ScanPageModel), visitor),
  scanState: (scanId, visitor) =>
    getJson(
      api,
      `/internal/web/scans/${encodeURIComponent(scanId)}/state`,
      Schema.is(ScanState),
      visitor,
    ),
  scanTarget: (url, visitor) =>
    getJson(
      api,
      `/internal/web/scan-target?${new URLSearchParams({ url })}`,
      Schema.is(ScanTargetCheck),
      visitor,
    ),
  scanExport: (query, format, visitor) => {
    const params = pageParams(query);
    params.set("format", format);
    return getJson(api, `/internal/web/scan-export?${params}`, isExport, visitor);
  },
  sitemapDomains: (visitor) =>
    getJson(api, "/internal/web/sitemap-domains", isScannedDomains, visitor),
  startScan: async (url, visitor) =>
    scanStartOf(await send(api, startRequest("/internal/web/scans", url, visitor))),
  pageScan: (query, visitor) =>
    getJson(
      api,
      `/internal/web/page-scan?${pageScanParams(query)}`,
      Schema.is(PageScanModel),
      visitor,
    ),
  pageScanState: (scanId, visitor) =>
    getJson(
      api,
      `/internal/web/page-scans/${encodeURIComponent(scanId)}/state`,
      Schema.is(ScanState),
      visitor,
    ),
  pageScanExport: (query, format, visitor) => {
    const params = pageScanParams(query);
    params.set("format", format);
    return getJson(api, `/internal/web/page-scan-export?${params}`, isPageScanExport, visitor);
  },
  startPageScan: async (url, visitor) =>
    pageScanStartOf(await send(api, startRequest("/internal/web/page-scans", url, visitor))),
  requestReport: (form, visitor) =>
    postForm(
      api,
      "/internal/web/report-requests",
      {
        scan_id: form.scanId,
        domain: form.domain,
        email: form.email,
        company_name: form.companyName,
        locale: form.locale,
        site: form.site,
      },
      Schema.is(ReportRequestOutcome),
      visitor,
    ),
  rankingsPage: (path) => getJson(api, path, isRankingsView),
  homePage: (locale) => getJson(api, `/pages/${locale}/home`, isHomeView),
  comparePage: (path) => getJson(api, path, isCompareView),
  benchmarkPage: (path) => getJson(api, path, isBenchmarkView),
  startScanStatus: async (domain, clientIp) => {
    const response = await api
      .fetch(
        new Request(`${internalOrigin}/api/v1/scan`, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...(clientIp === "" ? {} : { "cf-connecting-ip": clientIp }),
          },
          body: JSON.stringify({ url: domain }),
        }),
      )
      .catch(() => null);
    const retryAfter = Number(response?.headers.get("retry-after") ?? "");
    return {
      status: response?.status ?? 0,
      retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
    };
  },
});
