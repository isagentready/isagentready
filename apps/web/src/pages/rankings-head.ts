/**
 * The head of the rankings pages. Port of the SEO assigns of
 * `RankingsLive.mount/3`, `handle_params/3` and `industry_seo/5`.
 */
import { groupTitles } from "./ranking-outcomes.ts";
import { isPastEnd } from "./rankings-route.ts";
import { m } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { visibleDomain } from "@isagentready/rankings-page/params";
import type { RankingsLoad } from "../server/rankings-page.ts";
import type { PageContext } from "../shell/context.ts";
import { shellSite } from "../shell/context.ts";
import { breadcrumbList, type Head, type JsonLdNode, pageHead } from "../shell/head.ts";
import { localeUrl, siteBaseUrl } from "../shell/site.ts";

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

/** The canonical URL: the path of the scope, with `?page=N` after page 1, as Phoenix. */
const canonical = (base: string, view: RankingsView): string =>
  view.params.page > 1 ? `${base}?page=${view.params.page}` : base;

const itemList = (match: HeadMatch, view: RankingsView): JsonLdNode | null => {
  if (view.topList === null) {
    return null;
  }
  const site = shellSite(match.context.shell);
  const { locale } = match.context;
  return {
    "@type": "ItemList",
    itemListOrder: "https://schema.org/ItemListOrderDescending",
    name: m.web_website_readiness_rankings_406cd2db(),
    numberOfItems: view.topList.total,
    itemListElement: view.topList.domains.map((domain, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: localeUrl(site, locale, `/scan/${domain}`),
      name: visibleDomain(domain),
      item: { "@type": "WebSite", name: visibleDomain(domain), url: `https://${domain}` },
    })),
  };
};

export const rankingsHead = (match: HeadMatch, load: RankingsLoad | undefined): Head => {
  if (load?.kind === "unranked")
    return pageHead(match, {
      pageTitle: groupTitles[load.view.group](),
      seo: { robots: "noindex, follow" },
    });
  if (load?.kind !== "view") {
    return pageHead(match, {
      pageTitle: m.web_website_readiness_rankings_406cd2db(),
      seo: { robots: "noindex, follow" },
    });
  }
  const { view } = load;
  const site = shellSite(match.context.shell);
  const { locale } = match.context;
  const home = localeUrl(site, locale, "/");
  const rankings = localeUrl(site, locale, "/rankings");
  const robots = view.params.search !== "" || isPastEnd(view) ? "noindex, follow" : undefined;
  if (view.industry === null) {
    const title = m.web_website_readiness_rankings_406cd2db();
    const list = itemList(match, view);
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description: m.web_compare_the_headline_scores_of_websites_c1f04b09(),
        url: canonical(rankings, view),
        ogType: "website",
        robots,
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), home],
            [m.default_rankings_5b47265c(), rankings],
          ]),
          {
            "@type": "CollectionPage",
            name: title,
            description: m.web_compare_the_headline_scores_of_websites_c1f04b09(),
            url: rankings,
            inLanguage: locale,
            isPartOf: { "@id": `${siteBaseUrl(site)}/#website` },
            ...(list === null ? {} : { mainEntity: list }),
          },
        ],
      },
    });
  }
  const industry = view.industry;
  const base = localeUrl(site, locale, `/rankings/${industry.slug}`);
  const title = m.web_industry_readiness_rankings_339493f7({
    industry: industry.label,
  });
  const description = m.web_compare_headline_scores_for_websites_in_1a7dc13a({
    industry: industry.label,
  });
  const url = canonical(base, view);
  return pageHead(match, {
    pageTitle: title,
    seo: {
      title,
      description,
      url,
      ogType: "website",
      robots,
      jsonLd: [
        breadcrumbList([
          [m.default_home_5f47dfe0(), home],
          [m.default_rankings_5b47265c(), rankings],
          [industry.label, base],
        ]),
        {
          "@type": "CollectionPage",
          name: title,
          description,
          url,
          inLanguage: locale,
          isPartOf: { "@id": `${siteBaseUrl(site)}/#website` },
        },
      ],
    },
  });
};
