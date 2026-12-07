/**
 * Document head, SEO metadata, canonical URL and JSON-LD for the benchmark
 * research pages. Port of the SEO assigns of `IsagentreadyWeb.BenchmarkLive`.
 */
import { m } from "@isagentready/i18n";
import type { BenchmarkLoad } from "../server/benchmark-page.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import {
  breadcrumbList,
  notFoundHead,
  type Head,
  type JsonLdNode,
  pageHead,
} from "../shell/head.ts";
import { localeUrl, siteBaseUrl } from "../shell/site.ts";

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

const BASE_PATH = "/research/state-of-agent-ready-web";

export const benchmarkHead = (match: HeadMatch, load: BenchmarkLoad | undefined): Head => {
  const title = m.default_state_of_the_agent_ready_web_bf288b5b();
  if (load === undefined || load.kind === "not-found") {
    return notFoundHead(match);
  }
  if (load.kind === "unavailable") {
    return pageHead(match, {
      pageTitle: title,
      seo: { robots: "noindex, nofollow" },
    });
  }
  const site = shellSite(match.context.shell);
  const base = siteBaseUrl(site);
  const { locale } = match.context;
  const home = localeUrl(site, locale, "/");
  const indexUrl = localeUrl(site, locale, BASE_PATH);

  if (load.kind === "empty") {
    const description = m.default_independent_research_on_how_ready_the_85ac7905();
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description,
        url: indexUrl,
        ogType: "website",
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), home],
            [title, indexUrl],
          ]),
          {
            "@type": "WebPage",
            name: title,
            description,
            url: indexUrl,
            inLanguage: locale,
            isPartOf: { "@id": `${base}/#website` },
          },
        ],
      },
    });
  }

  const { report } = load;
  const description = m.default_a_versioned_fixed_sample_of_eligible_30a3dca5();
  const reportUrl = localeUrl(site, locale, `${BASE_PATH}/${encodeURIComponent(report.version)}`);
  const reportNode: JsonLdNode = {
    "@type": "Report",
    name: title,
    description,
    url: reportUrl,
    version: report.version,
    inLanguage: locale,
    author: { "@id": "https://isagentready.com/#bart" },
    publisher: { "@id": `${base}/#organization` },
    isPartOf: { "@id": `${base}/#website` },
    ...(report.publishedAt === null ? {} : { datePublished: report.publishedAt }),
  };

  return pageHead(match, {
    pageTitle: title,
    seo: {
      title,
      description,
      url: reportUrl,
      ogType: "website",
      jsonLd: [
        breadcrumbList([
          [m.default_home_5f47dfe0(), home],
          [title, indexUrl],
          [report.version, reportUrl],
        ]),
        reportNode,
      ],
    },
  });
};
