/**
 * The path forms of `/:locale/scan/*domain_path` and the navigation state of each scan. A port of
 * `parse_domain_path/1` of `ScanLive` and `nav_scan_status/1` of `NavAssigns`.
 */
import type { ScanPage, ScanPageModel } from "@isagentready/scan-page/model";
import type { PageScanModel, PageScanView } from "@isagentready/scan-page/page-scan";
import { legacyScoreBands, scoreBand, type ScoreBand } from "@isagentready/ui/helpers";
import type { ApiError, ApiResult, PageScanQuery } from "../../server/api-client.ts";
import type { ScanPageSite } from "./paths.ts";
import type { PageNav } from "../../shell/page-nav.ts";
import { reportGradeBand, scanHeadline } from "./report-copy.ts";
import type { ScanPost } from "./scan-page.tsx";

type ScanPath =
  | { readonly kind: "latest"; readonly domain: string }
  | { readonly kind: "snapshot"; readonly domain: string; readonly scanId: string }
  | { readonly kind: "page"; readonly domain: string; readonly scanId: string }
  | { readonly kind: "invalid" };

const fullUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The segment before the id of a stored scan. */
const storedKinds: ReadonlyMap<string, "snapshot" | "page"> = new Map([
  ["snapshots", "snapshot"],
  ["pages", "page"],
]);

/** `<domain>`, `<domain>/snapshots/<uuid>` or `<domain>/pages/<uuid>`. */
export const parseScanPath = (splat: string | undefined): ScanPath => {
  const segments = (splat ?? "").split("/").filter((segment) => segment !== "");
  // A URL in the path (`/en/scan/https%3A%2F%2Fexample.com%2Fpage`): Phoenix takes its host.
  if (/^https?:$/i.test(segments[0] ?? "") && segments[1] !== undefined) {
    return { kind: "latest", domain: segments[1] };
  }
  const [first, second, third, ...rest] = segments;
  // The router gives the splat already decoded.
  const domain = first ?? "";
  if (domain === "" || rest.length > 0) {
    return { kind: "invalid" };
  }
  if (second === undefined) {
    return { kind: "latest", domain };
  }
  const kind = storedKinds.get(second);
  return kind !== undefined && third !== undefined && fullUuid.test(third)
    ? { kind, domain, scanId: third }
    : { kind: "invalid" };
};

const navStatus = (status: string): string => {
  switch (status) {
    case "completed":
      return "complete";
    case "pending":
      return "queued";
    case "running":
      return "scanning";
    default:
      return "failed";
  }
};

/** The color band of a score. A report before contract 4.0 has no grade bands of its own. */
const headlineBand = (result: ScanPage["result"], score: number | null): ScoreBand | undefined => {
  if (result === null || score === null) return undefined;
  return "grade_bands" in result
    ? reportGradeBand(result.grade_bands.find(({ min_score }) => score >= min_score)?.grade)
    : scoreBand(score, legacyScoreBands);
};

/** The navigation state of a scan page: the scan headline and the WebMCP tools of the scan. */
export const scanNav = (
  model: ScanPageModel | null,
  site: ScanPageSite = "isagentready",
): PageNav => {
  if (model === null || model.kind === "missing") {
    return { webMcp: "scan" };
  }
  const { score, grade } = scanHeadline(model.result, site);
  return {
    webMcp: "scan",
    scanStatus: navStatus(model.scan.status),
    scanBand: headlineBand(model.result, score),
    scanScore: score ?? undefined,
    scanGrade: grade ?? undefined,
    analyticsScanId: model.scan.id,
    analyticsScanStatus: model.scan.status,
  };
};

/**
 * The navigation state of the scan route. The page of a page scan has no headline of a scan and
 * no analytics id: a person who has the id can read the path of the page.
 */
export const scanRouteNav = (
  result: ApiResult<ScanPageModel> | null,
  pageScan: boolean,
  site: ScanPageSite,
): PageNav => (pageScan ? {} : scanNav(result?.ok === true ? result.data : null, site));

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** The outcome of a form post that the POST handler gives the router, or `null`. */
export const postOfServerContext = (serverContext: unknown): ScanPost | null => {
  const post = isRecord(serverContext) ? serverContext["scanPost"] : undefined;
  if (!isRecord(post)) {
    return null;
  }
  switch (post["kind"]) {
    case "form":
    case "rescan":
    case "lead":
      return isScanPost(post) ? post : null;
    default:
      return null;
  }
};

/** The POST handler builds the value, so a check of the kind is enough. */
const isScanPost = (value: Readonly<Record<string, unknown>>): value is ScanPost =>
  typeof value["kind"] === "string";

/** An API call of the page that failed: the limit of the visitor, or the API. */
export type PageFailure =
  | { readonly kind: "unavailable" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds: number };

/** The data of the page: the model, the outcome of a form post, and whether the API failed. */
export type ScanRouteData = {
  /** The page scan of a `<domain>/pages/<id>` path. The other paths have a `model`. */
  readonly pageScan: PageScanView | null;
  readonly model: ScanPageModel;
  readonly post: ScanPost | null;
  readonly failure: PageFailure | null;
  /** The path has no valid domain: the page shows "Scan Not Found" with the status 404. */
  readonly notFound: boolean;
};

/** The answer of the API for the page. `null` when the path has no domain. */
type PageResult = ApiResult<ScanPageModel>;

const noDomain: ScanPageModel = { kind: "missing", domain: null };

const failureOf = (error: ApiError): PageFailure =>
  error.kind === "rate-limited"
    ? { kind: "rate-limited", retryAfterSeconds: error.retryAfterSeconds }
    : { kind: "unavailable" };

/**
 * The data of the route. A path without a valid domain renders "Scan Not Found" in the site
 * layout, as Phoenix does, but with the status 404: a soft 404 misleads crawlers and agents. A
 * form post to `/:locale/scan` renders the scan form with its error instead. A failed API call
 * is not a missing scan: the page shows the failure.
 */
export const routeData = (result: PageResult | null, post: ScanPost | null): ScanRouteData => {
  const empty = { pageScan: null, model: noDomain, post: null, failure: null, notFound: false };
  if (result === null) {
    return post?.kind === "form" ? { ...empty, post } : { ...empty, notFound: true };
  }
  return result.ok
    ? { ...empty, model: result.data, post }
    : { ...empty, failure: failureOf(result.error) };
};

/**
 * The data of the route for a page scan. An unknown id, an id of another domain and an API Worker
 * without page scans give the same 404.
 */
export const pageScanData = (
  result: ApiResult<PageScanModel>,
  post: ScanPost | null,
): ScanRouteData => {
  if (result.ok && result.data.kind === "page-scan") {
    return {
      pageScan: result.data,
      model: noDomain,
      post,
      failure: null,
      notFound: false,
    };
  }
  // A refused rescan shows the scan form with its error, also when the page scan is gone.
  return result.ok || result.error.kind === "not-found"
    ? routeData(null, post)
    : routeData({ ok: false, error: result.error }, post);
};

/**
 * The query of the page scan that a path names, or `null` for another path. The WebMCP Audit site
 * has no page scans: a page scan has no Agent interfaces category.
 */
export const pageScanQueryOf = (
  splat: string | undefined,
  locale: string,
  site: string,
): PageScanQuery | null => {
  const path = parseScanPath(splat);
  return path.kind === "page" && site !== "webmcpaudit"
    ? { domain: path.domain, scanId: path.scanId, locale }
    : null;
};

/** The query of the page data for a path, or `null` for a path that names no site scan. */
export const pageQueryOf = (
  splat: string | undefined,
  compareTo: string | undefined,
  locale: string,
  site: string,
): {
  readonly domain: string;
  readonly scanId: string | null;
  readonly compareTo: string | null;
  readonly locale: string;
  readonly site: string;
} | null => {
  const path = parseScanPath(splat);
  return path.kind === "invalid" || path.kind === "page"
    ? null
    : {
        domain: path.domain,
        scanId: path.kind === "snapshot" ? path.scanId : null,
        compareTo: compareTo ?? null,
        locale,
        site,
      };
};

export type HeadInput = Partial<Pick<ScanRouteData, "pageScan" | "model" | "post" | "failure">>;

/** The models and the failure of the loader data, for the head. A 404 has none of them. */
export const headInputOf = (data: ScanRouteData | object | undefined): HeadInput =>
  data !== undefined && "model" in data ? data : {};
