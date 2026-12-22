/**
 * The page of an entered URL (docs/architecture/page-scans.md, "Entry"). A site scan of a URL with
 * a path keeps the URL of the page, so the visitor can scan only that page. The API Worker checks
 * the URL and gives its page only when it has page scans. Each URL of a visitor passes that check
 * before the site shows it.
 */
import type { EnteredPage, ScanTargetCheck } from "@isagentready/scan-page/model";
import type { ApiClient, ApiResult, ScanStart, Visitor } from "../../server/api-client.ts";
import type { ScanPageSite } from "./paths.ts";

/** The start of a site scan, with the URL of the page that the visitor entered. */
export type EnteredScanStart = ScanStart & { readonly page?: string };

/** The site of the host, as `SiteResolver`. */
export const siteOf = (request: Request): ScanPageSite =>
  new URL(request.url).hostname.replace(/^www\./, "") === "webmcpaudit.com"
    ? "webmcpaudit"
    : "isagentready";

/** Twice the limit of the API. A URL that is cut here stays too long, so the API refuses it. */
const MAX_INPUT_LENGTH = 4_096;

/**
 * The URL of a visitor, bounded. A URL that is cut must stay refused, not become another page. The
 * API trims it, so a cut URL ends with its last character, which is no white space.
 */
export const enteredUrl = (value: unknown): string => {
  const url = typeof value === "string" ? value.trim() : "";
  return url.length <= MAX_INPUT_LENGTH ? url : `${url.slice(0, MAX_INPUT_LENGTH)}${url.slice(-1)}`;
};

/** The URL check of a site. The WebMCP Audit site has no page scans, so it gets no page. */
export const checkUrl = async (
  api: ApiClient,
  url: string,
  visitor: Visitor,
  site: ScanPageSite,
): Promise<ApiResult<ScanTargetCheck>> => {
  const result = await api.scanTarget(url, visitor);
  if (!result.ok || !result.data.ok || site === "isagentready") {
    return result;
  }
  const { page: _page, ...target } = result.data;
  return { ok: true, data: target };
};

/**
 * One form for each name of a site. The domain of a scan page comes from its path, which can have
 * `www.`, a last dot or `xn--`. The URL check gives the domain without them, in Unicode.
 */
const siteDomain = (domain: string): string => {
  const url = `https://${domain}/`;
  const host = URL.canParse(url) ? new URL(url).hostname : domain;
  return host.replace(/^(?:www\.)+/, "").replace(/\.$/, "");
};

/**
 * The page of an entered URL when it is a page of the domain, or `null`. A failed check gives
 * `null` too: the site scan does not need it.
 */
export const enteredPageOf = async (
  api: ApiClient,
  query: { readonly url: string; readonly domain: string },
  visitor: Visitor,
  site: ScanPageSite,
): Promise<EnteredPage | null> => {
  if (site === "webmcpaudit") {
    return null;
  }
  const result = await checkUrl(api, query.url, visitor, site);
  return result.ok && result.data.ok && siteDomain(result.data.domain) === siteDomain(query.domain)
    ? (result.data.page ?? null)
    : null;
};

/** A slash and more text after the host: only such a URL can name a page. */
const mayHavePath = (url: string): boolean =>
  /^(?:https?:)?[/\\]*(?!https?:)[^/\\?#]+[/\\][^?#]/i.test(url.trim());

/** Starts a site scan and gives the page of the entered URL with a scan that the visitor can see. */
export const startEnteredScan = async (
  api: ApiClient,
  url: string,
  visitor: Visitor,
  site: ScanPageSite,
): Promise<EnteredScanStart> => {
  const start = await api.startScan(url, visitor);
  if ((start.kind !== "started" && start.kind !== "cooldown") || !mayHavePath(url)) {
    return start;
  }
  // The scan runs. A check that fails must not hide that.
  const page = await enteredPageOf(api, { url, domain: start.domain }, visitor, site).catch(
    () => null,
  );
  return page === null ? start : { ...start, page: page.url };
};
