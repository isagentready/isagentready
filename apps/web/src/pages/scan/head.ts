/**
 * The head of the scan page: a port of `put_scan_presentation/4`, `page_title/2` and
 * `put_scan_seo/4` of `ScanLive`. Only a completed scan with a measured score is indexed.
 */
import { m } from "@isagentready/i18n";
import { OG_CARD_VERSION } from "@isagentready/rendering/keys";
import type { ScanPage } from "@isagentready/scan-page/model";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import type { JsonLdNode } from "../../shell/head.ts";
import { baseUrl, latestPath, pageScanPath, scanUrl, type ScanPageSite } from "./paths.ts";
import { scanHeadline, reportOutcome } from "./report-copy.ts";
import type { HeadInput, PageFailure } from "./route-data.ts";

type ScanSeo = {
  readonly title: string;
  readonly description: string;
  readonly url?: string;
  readonly robots?: string;
  readonly ogImage?: string;
  readonly jsonLd: ReadonlyArray<JsonLdNode>;
};

type ScanHead = { readonly pageTitle: string; readonly seo: ScanSeo };

const noindex = "noindex, follow";

/** `scan_breadcrumb/4`. */
const breadcrumb = (
  site: ScanPageSite,
  locale: string,
  domain: string,
  resourceUrl: string,
): JsonLdNode => {
  const base = baseUrl(site);
  const latest = `${base}${latestPath(locale, domain)}`;
  const crumbs: ReadonlyArray<readonly [string, string]> = [
    [m.default_home_5f47dfe0(), `${base}/${locale}/`],
    [domain, latest],
    ...(resourceUrl === latest ? [] : [[m.default_snapshot_e6e81453(), resourceUrl] as const]),
  ];
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, item], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item,
    })),
  };
};

/** `scan_result_schema/8`. */
const resultSchema = (
  site: ScanPageSite,
  locale: string,
  page: ScanPage,
  score: number,
  description: string,
  resourceUrl: string,
): JsonLdNode => {
  const base = baseUrl(site);
  return {
    "@type": "WebPage",
    "@id": resourceUrl,
    name: m.default_ai_agent_readiness_report_domain_80b8084b({ domain: page.domain }),
    description,
    url: resourceUrl,
    inLanguage: locale,
    dateModified: page.scan.completed_at,
    isPartOf: { "@id": `${base}/#website` },
    mainEntity: {
      "@type": "Review",
      author: { "@id": `${base}/#organization` },
      reviewRating: { "@type": "Rating", ratingValue: score, bestRating: 100, worstRating: 0 },
      itemReviewed: {
        "@type": "SoftwareApplication",
        name: page.domain,
        url: `https://${page.domain}`,
        applicationCategory: "WebApplication",
      },
    },
  };
};

/**
 * The OG card of a completed scan. The card route also renders a scan without a headline
 * score ("Not applicable", "Score unavailable", "Not measurable"), so each completed scan has
 * its own card. The card of a named scan is immutable for a year, so the URL names the card
 * version: a new version gets a new URL. The route ignores `v`.
 */
const ogImageUrl = (site: ScanPageSite, page: ScanPage): string =>
  `${baseUrl(site)}/og/scan/${page.domain}?${new URLSearchParams({
    scan_id: page.scan.id,
    ...(site === "webmcpaudit" ? { site } : {}),
    v: String(OG_CARD_VERSION),
  })}`;

/** The head of a scan or of a stored scan. */
export const scanHead = (site: ScanPageSite, locale: string, page: ScanPage): ScanHead => {
  const { domain } = page;
  const url = scanUrl(site, locale, domain, page.snapshot ? page.scan.id : null);
  const crumbs = breadcrumb(site, locale, domain, url);
  const headline = scanHeadline(page.result, site);
  const v4 = page.result !== null && "contract_version" in page.result ? page.result : null;
  const methodology =
    page.result !== null && "methodology_label" in page.result
      ? page.result.methodology_label
      : (page.scan.methodology_version ?? "legacy");
  const status = page.scan.status;
  if (status === "completed" && headline.score !== null && headline.grade !== null) {
    const description =
      v4 !== null
        ? [
            domain,
            reportOutcome(v4, site),
            m.default_methodology_version_cb8cac3d({ version: v4.methodology_version }),
          ].join(" · ")
        : m.default_domain_measured_score_100_stable_core_20767eb2({
            domain,
            score: headline.score,
            grade: headline.grade,
            methodology,
          });
    const title = m.default_domain_score_score_100_95f7abe4({ domain, score: headline.score });
    return {
      pageTitle: title,
      seo: {
        title,
        description,
        url,
        ogImage: ogImageUrl(site, page),
        jsonLd: [crumbs, resultSchema(site, locale, page, headline.score, description, url)],
      },
    };
  }
  const pageTitle = m.default_domain_ai_readiness_88679fa1({ domain });
  const common = { url, robots: noindex, jsonLd: [crumbs] };
  switch (status) {
    case "completed":
      return {
        pageTitle,
        seo: {
          ...common,
          title: m.default_domain_score_unavailable_e51a12cd({ domain }),
          // A report that does not decode has no card: the shell keeps the default image.
          ...(page.result === null ? {} : { ogImage: ogImageUrl(site, page) }),
          description:
            v4 === null
              ? m.default_measured_stable_core_coverage_is_unavailable_daba0a38({ domain })
              : reportOutcome(v4, site),
        },
      };
    case "pending":
    case "running":
      return {
        pageTitle,
        seo: {
          ...common,
          title: m.default_domain_scan_in_progress_921a8b00({ domain }),
          description: m.default_the_scan_for_domain_is_still_3ca79eee({ domain }),
        },
      };
    case "failed":
      return {
        pageTitle,
        seo: {
          ...common,
          title: m.default_domain_scan_failed_864591cb({ domain }),
          description: m.default_the_scan_failed_so_no_measured_79a7a1ce(),
        },
      };
    default:
      return {
        pageTitle,
        seo: {
          ...common,
          title: m.default_domain_scan_status_f810ca64({ domain }),
          description: m.default_no_measured_stable_core_score_or_20150f22(),
        },
      };
  }
};

/**
 * A domain without a scan: `put_scan_presentation/4` with no scan gives the page title of the
 * domain and the "Scan status" SEO with the canonical URL of the domain.
 */
export const noScanHead = (site: ScanPageSite, locale: string, domain: string): ScanHead => {
  const url = scanUrl(site, locale, domain, null);
  return {
    pageTitle: m.default_domain_ai_readiness_88679fa1({ domain }),
    seo: {
      title: m.default_domain_scan_status_f810ca64({ domain }),
      description: m.default_no_measured_stable_core_score_or_20150f22(),
      url,
      robots: noindex,
      jsonLd: [breadcrumb(site, locale, domain, url)],
    },
  };
};

/** `mount_not_found/2`: a path without a valid domain. */
const missingHead = (): ScanHead => ({
  pageTitle: m.web_scan_not_found_44055113(),
  seo: {
    title: m.web_scan_not_found_44055113(),
    description: m.web_scan_your_website_for_ai_agent_66e63704(),
    robots: noindex,
    jsonLd: [],
  },
});

/** A page whose data could not load: no index, the title of the failure. */
const failureHead = (failure: PageFailure): ScanHead => {
  const title =
    failure.kind === "rate-limited"
      ? m.default_too_many_requests_2c627094()
      : m.default_something_went_wrong_please_try_again_d3709005();
  return { pageTitle: title, seo: { title, description: title, robots: noindex, jsonLd: [] } };
};

/**
 * The head of a page scan. No text of it holds the path of the page: a path can hold a token, and
 * the title goes to the analytics and to the browser history. The page has no score image.
 */
const pageScanHead = (site: ScanPageSite, locale: string, page: PageScanView): ScanHead => {
  const title = m.web_page_scan_of_domain_b2b21359({ domain: page.domain });
  return {
    pageTitle: title,
    seo: {
      title,
      description: m.web_the_result_of_a_scan_of_6fbb2148({ domain: page.domain }),
      url: `${baseUrl(site)}${pageScanPath(locale, page.domain, page.scan.id)}`,
      robots: noindex,
      jsonLd: [],
    },
  };
};

/** The scan form with the error of a post: the title is the heading of the form. */
const formHead = (target: "page" | undefined): ScanHead => {
  const title =
    target === "page" ? m.web_scan_a_page_bb259134() : m.default_scan_a_website_1240d944();
  const { seo } = missingHead();
  return { pageTitle: title, seo: { ...seo, title } };
};

/** The head of the route for its model. */
export const routeHead = (
  site: ScanPageSite,
  locale: string,
  { model, pageScan = null, post = null, failure = null }: HeadInput,
): ScanHead => {
  if (failure !== null) {
    return failureHead(failure);
  }
  if (post?.kind === "form") {
    return formHead(post.target);
  }
  if (pageScan !== null) {
    return pageScanHead(site, locale, pageScan);
  }
  if (model === undefined || (model.kind === "missing" && model.domain === null)) {
    return missingHead();
  }
  return model.kind === "missing"
    ? noScanHead(site, locale, model.domain ?? "")
    : scanHead(site, locale, model);
};
