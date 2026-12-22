/**
 * The server functions of the scan page. Each one runs on the server, also when the browser calls
 * it, and reaches the API Worker through the service binding. The browser bundle gets an RPC stub,
 * not the body.
 */
import type {
  EnteredPage,
  ReportRequestOutcome,
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
} from "@isagentready/scan-page/model";
import type { PageScanModel } from "@isagentready/scan-page/page-scan";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";
import {
  createApiClient,
  type ApiResult,
  type PageScanQuery,
  type ScanExport,
  type ScanPageQuery,
  type Visitor,
} from "../../server/api-client.ts";
import { workerEnv } from "../../server/env.ts";
import { internalApi } from "../../server/internal-api.ts";
import {
  checkUrl,
  enteredPageOf,
  enteredUrl,
  siteOf,
  startEnteredScan,
  type EnteredScanStart,
} from "./entered-page.ts";

/** The visitor of the current request. The pipeline keeps `cf-connecting-ip` of Cloudflare. */
const currentVisitor = (): Visitor => ({ ip: getRequestHeader("cf-connecting-ip") ?? null });

const api = () => createApiClient(internalApi(workerEnv()));

const field = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

const text = (input: unknown, key: string, max = 2_048): string => {
  const value = field(input, key);
  return typeof value === "string" ? value.slice(0, max) : "";
};

const optionalText = (input: unknown, key: string): string | null => {
  const value = text(input, key, 64);
  return value === "" ? null : value;
};

const pageQuery = (input: unknown): ScanPageQuery => ({
  domain: text(input, "domain", 300),
  scanId: optionalText(input, "scanId"),
  compareTo: optionalText(input, "compareTo"),
  locale: text(input, "locale") === "nl" ? "nl" : "en",
  site: text(input, "site") === "webmcpaudit" ? "webmcpaudit" : "isagentready",
});

/** The data of the scan page. A failed call is not a missing scan: the page renders the 500 page. */
export const loadScanPage = createServerFn({ method: "GET" })
  .validator(pageQuery)
  .handler(async ({ data }): Promise<ApiResult<ScanPageModel>> =>
    api().scanPage(data, currentVisitor()),
  );

/** The state of one scan for the polling fallback. */
export const pollScanState = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ scanId: text(input, "scanId", 64) }))
  .handler(async ({ data }): Promise<ApiResult<ScanState>> =>
    api().scanState(data.scanId, currentVisitor()),
  );

const pageScanQuery = (input: unknown): PageScanQuery => ({
  domain: text(input, "domain", 300),
  scanId: text(input, "scanId", 64),
  locale: text(input, "locale") === "nl" ? "nl" : "en",
});

/** The data of the page of a page scan. */
export const loadPageScan = createServerFn({ method: "GET" })
  .validator(pageScanQuery)
  .handler(async ({ data }): Promise<ApiResult<PageScanModel>> =>
    api().pageScan(data, currentVisitor()),
  );

/** The state of one page scan for the polling fallback. */
export const pollPageScanState = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ scanId: text(input, "scanId", 64) }))
  .handler(async ({ data }): Promise<ApiResult<ScanState>> =>
    api().pageScanState(data.scanId, currentVisitor()),
  );

/** The prompt of a completed page report, for the copy action. */
export const loadPageScanPrompt = createServerFn({ method: "GET" })
  .validator(pageScanQuery)
  .handler(async ({ data }): Promise<ApiResult<Pick<ScanExport, "text">>> =>
    api().pageScanExport(data, "prompt", currentVisitor()),
  );

/** The URL check of the scan form while the visitor types. */
export const checkScanUrl = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({ url: enteredUrl(field(input, "url")) }))
  .handler(async ({ data }): Promise<ApiResult<ScanTargetCheck>> =>
    checkUrl(api(), data.url, currentVisitor(), siteOf(getRequest())),
  );

/** The page that the visitor entered before the site scan of the domain, or `null`. */
export const loadEnteredPage = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({
    url: enteredUrl(field(input, "url")),
    domain: text(input, "domain", 300),
  }))
  .handler(async ({ data }): Promise<EnteredPage | null> =>
    enteredPageOf(api(), data, currentVisitor(), siteOf(getRequest())),
  );

/** Starts a scan of the entered URL. */
export const startScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => ({ url: enteredUrl(field(input, "url")) }))
  .handler(async ({ data }): Promise<EnteredScanStart> =>
    startEnteredScan(api(), data.url, currentVisitor(), siteOf(getRequest())),
  );

/** The prompt or the Markdown of a completed report, for the copy action. */
export const loadScanExport = createServerFn({ method: "GET" })
  .validator((input: unknown) => ({
    query: pageQuery(input),
    format: text(input, "format") === "prompt" ? ("prompt" as const) : ("markdown" as const),
  }))
  .handler(async ({ data }): Promise<ApiResult<ScanExport>> =>
    api().scanExport(data.query, data.format, currentVisitor()),
  );

/** Requests the PDF report of a completed scan. */
export const submitReportRequest = createServerFn({ method: "POST" })
  .validator((input: unknown) => ({
    scanId: text(input, "scanId", 64),
    domain: text(input, "domain", 300),
    email: text(input, "email", 1_024),
    companyName: text(input, "companyName", 1_024),
    locale: text(input, "locale") === "nl" ? "nl" : "en",
    site: text(input, "site") === "webmcpaudit" ? "webmcpaudit" : "isagentready",
  }))
  .handler(async ({ data }): Promise<ApiResult<ReportRequestOutcome>> =>
    api().requestReport(data, currentVisitor()),
  );
