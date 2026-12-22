/**
 * The URLs, the times and the share texts of the scan page. A port of the path helpers of
 * `ScanLive` and `PublicScanRoutes`. The domain of the view model is already canonical.
 */
import { m } from "@isagentready/i18n";
import type { ResultView } from "@isagentready/scan-page/model";

/** The site of the request: the host decides the base URL of each absolute link. */
export type ScanPageSite = "isagentready" | "webmcpaudit";

const baseUrls: Readonly<Record<ScanPageSite, string>> = {
  isagentready: "https://isagentready.com",
  webmcpaudit: "https://webmcpaudit.com",
};

/** `SEO.base_url/1`. */
export const baseUrl = (site: ScanPageSite): string => baseUrls[site];

/** `PublicScanRoutes.latest_path/2`. */
export const latestPath = (locale: string, domain: string): string => `/${locale}/scan/${domain}`;

/**
 * The latest scan of a domain for a visitor who entered the URL of a page. `?page=` keeps the URL,
 * so the scan page can offer a scan of that page.
 */
export const enteredPath = (locale: string, domain: string, page: string | undefined): string =>
  page === undefined
    ? latestPath(locale, domain)
    : `${latestPath(locale, domain)}?${new URLSearchParams({ page })}`;

/** `PublicScanRoutes.snapshot_path/3`. */
export const snapshotPath = (locale: string, domain: string, scanId: string): string =>
  `${latestPath(locale, domain)}/snapshots/${scanId}`;

/** The result of one page scan. The URL holds the id of the scan, never the path of the page. */
export const pageScanPath = (locale: string, domain: string, scanId: string): string =>
  `${latestPath(locale, domain)}/pages/${scanId}`;

/** The absolute URL of a page scan. Only IsAgentReady has page scans. */
export const pageScanUrl = (locale: string, domain: string, scanId: string): string =>
  `${baseUrls.isagentready}${pageScanPath(locale, domain, scanId)}`;

/** `scan_url/4`. */
export const scanUrl = (
  site: ScanPageSite,
  locale: string,
  domain: string,
  snapshotId: string | null,
): string =>
  `${baseUrl(site)}${snapshotId === null ? latestPath(locale, domain) : snapshotPath(locale, domain, snapshotId)}`;

/** `comparison_path/5`. */
export const comparisonHref = (
  locale: string,
  domain: string,
  scanId: string,
  snapshot: boolean,
  compareTo: string,
): string =>
  `${snapshot ? snapshotPath(locale, domain, scanId) : latestPath(locale, domain)}?compare_to=${encodeURIComponent(compareTo)}`;

/** The absolute badge URL of `readiness_badge/1`. */
export const badgeUrl = (site: ScanPageSite, domain: string): string =>
  `${baseUrl(site)}/badge/${domain}.svg`;

const siteOrigins: ReadonlySet<string> = new Set(Object.values(baseUrls));

const pageLocale = /^\/(?:en|nl)(?=\/|$)/;

/** Gives a site path the locale of the page. A path without a locale prefix stays as it is. */
const withLocale = (path: string, locale: string): string => path.replace(pageLocale, `/${locale}`);

/**
 * Rewrites a site URL of the report to a relative path on the current origin, in the locale of
 * the page. The report gives each checkpoint page in English, also in a Dutch report. A relative
 * path is a path on the current origin.
 */
export const internalDetailHref = (url: string, locale: string): string => {
  const relative = url.startsWith("/") && !url.startsWith("//");
  // A relative path that does not parse against the base keeps its text, as `safeHref` expects.
  if (!(relative ? URL.canParse(url, baseUrls.isagentready) : URL.canParse(url))) {
    return url;
  }
  const parsed = new URL(url, baseUrls.isagentready);
  if (!siteOrigins.has(parsed.origin) || parsed.pathname.startsWith("//")) {
    return url;
  }
  return `${withLocale(parsed.pathname, locale)}${parsed.search}${parsed.hash}`;
};

/** The references of a checkpoint. A link to a page of the site opens it in the page locale. */
export const localizedReferences = <A extends { readonly url: string }>(
  references: ReadonlyArray<A>,
  locale: string,
): ReadonlyArray<A> =>
  references.map((reference) => ({ ...reference, url: internalDetailHref(reference.url, locale) }));

/** `share_title/2`. */
export const shareTitle = (domain: string, result: ResultView): string =>
  result.overall_score !== null && result.letter_grade !== null
    ? m.default_domain_measured_score_100_stable_core_ea8e180f({
        domain,
        score: result.overall_score,
        grade: result.letter_grade,
        methodology: result.methodology_label,
      })
    : m.default_stable_core_coverage_for_domain_is_873e1d28({ domain });

const pad = (value: number): string => String(value).padStart(2, "0");

const parsed = (iso: string | null): Date | null => {
  if (iso === null) {
    return null;
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

const dateOf = (date: Date): string =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

const clockOf = (date: Date): string =>
  `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;

/** `public_scan_time/1`: `%Y-%m-%d %H:%M UTC`. */
export const scanTime = (iso: string): string => {
  const date = parsed(iso);
  return date === null ? iso : `${dateOf(date)} ${clockOf(date)}`;
};

/** `public_scan_date/1`. */
export const scanDate = (iso: string | null): string => {
  const date = parsed(iso);
  return date === null ? m.default_unknown_time_1b513f80() : dateOf(date);
};

/** `public_scan_clock/1`. */
export const scanClock = (iso: string | null): string | null => {
  const date = parsed(iso);
  return date === null ? null : clockOf(date);
};

/** `public_scan_iso/1`: `DateTime.to_iso8601/1` without the fraction that the model does not keep. */
export const isoTime = (iso: string | null): string | null => {
  const date = parsed(iso);
  return date === null ? null : date.toISOString().replace(".000Z", "Z");
};
