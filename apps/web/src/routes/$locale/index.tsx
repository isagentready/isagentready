import { m, type Locale } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import { BlogCard } from "@isagentready/ui/features/blog-card";
import { Hero } from "@isagentready/ui/features/hero";
import { DevToolsCard } from "@isagentready/ui/features/platform-install";
import { Link } from "@isagentready/ui/link";
import { createFileRoute } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import type { ReactElement } from "react";
import { latestPosts, type Post } from "../../blog/posts.ts";
import { DarkCtaSection } from "../../pages/home/dark-cta.tsx";
import { LatestScansCard, LatestScansSkeleton, UpdatedAt } from "../../pages/home/latest-scans.tsx";
import { sectionHeading, sectionSpacing } from "../../pages/home/section.ts";
import { StagesSection } from "../../pages/home/stages.tsx";
import { loadHome } from "../../server/home-page.ts";
import { shellSite } from "../../shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, type Site, type SiteKey } from "../../shell/site.ts";
import {
  type HomeData,
  HomeLiveSections,
  HomeStatsSection,
  HomeStatsSkeleton,
  HomeTopRankings,
  HomeTopRankingsSkeleton,
  settleHome,
} from "../../slots/home-rankings.tsx";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";

/** The copy of the cross link section. Phoenix writes it inline per locale. */
const crossLinkCopy = {
  en: {
    title: "Want the full AI readiness audit?",
    text: "Scan your website across all 4 categories with IsAgentReady.",
    button: "Start full audit",
  },
  nl: {
    title: "Wil je de volledige AI readiness audit?",
    text: "Scan je website op alle 4 categorieën met IsAgentReady.",
    button: "Volledige audit starten",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;

/** The WebMCP description of the scan form, as the template chooses it per site. */
const toolDescriptions: Readonly<Record<SiteKey, string>> = {
  isagentready: "Scan a website URL for AI agent readiness across 4 categories",
  webmcpaudit: "Audit a website URL for WebMCP and agent protocol readiness",
};

const TrustRow = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <div className="mt-[22px] flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] leading-[18px] text-muted sm:gap-x-5 sm:pl-7 sm:text-sm sm:font-medium sm:text-base-content">
    {[m.web_free_no_sign_up_253eb387(), m.web_results_in_about_30_seconds_61409dff()].map(
      (text) => (
        <span key={text} className="inline-flex items-center gap-1 sm:gap-1.5">
          <span
            className="ph-check-bold size-[11px] sm:size-[15px] text-primary"
            aria-hidden="true"
          />
          {text}
        </span>
      ),
    )}
    <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />
    <Link
      href={`/${locale}/audits`}
      className="relative inline-flex items-center gap-1.5 font-semibold text-base-content before:absolute before:-inset-y-[13px] before:inset-x-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      <span className="ph-lock size-[15px] max-sm:hidden" aria-hidden="true" />
      <span className="underline decoration-1 underline-offset-4">
        {m.web_private_site_audit_up_to_500_53158e87()}
      </span>
      <span className="ph-arrow-up-right size-3.5" aria-hidden="true" />
    </Link>
  </div>
);

const BlogSection = ({
  locale,
  posts,
}: {
  readonly locale: Locale;
  readonly posts: ReadonlyArray<Post>;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <section className={sectionSpacing}>
      <div className="flex items-end justify-between gap-4">
        <h2 className={`${sectionHeading} lg:mt-3`}>
          {m.web_field_notes_on_the_agent_web_3651089d()}
        </h2>
        <TextLink
          href={`/${locale}/blog`}
          trailingIcon="ph-arrow-right-bold"
          className="shrink-0 text-[15px] font-semibold leading-5"
        >
          {m.web_all_articles_3df52981()}
        </TextLink>
      </div>
      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
        {posts.map((post) => (
          <BlogCard key={post.slug} editorial post={post} locale={locale} size="md" />
        ))}
      </div>
    </section>
  );

const industryChip =
  "rounded-full border px-3 py-1.5 font-mono text-[10px] font-medium uppercase leading-[13px] tracking-[0.08em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const industries: ReadonlyArray<readonly [slug: string, label: () => string]> = [
  ["tech", m.default_tech_50a8cc43],
  ["finance", m.default_finance_f67539cf],
];

const RankingsSection = ({
  locale,
  home,
}: {
  readonly locale: Locale;
  readonly home: HomeData;
}): ReactElement => (
  <section className={sectionSpacing}>
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <h2 className={`${sectionHeading} lg:mt-3`}>
        {m.web_who_the_agents_can_already_use_ce5ab625()}
      </h2>
      <div className="flex items-center gap-2 max-md:hidden">
        <Link
          href={`/${locale}/rankings`}
          className={`${industryChip} border-transparent bg-ink text-ink-content`}
        >
          {m.web_all_industries_5d565f38()}
        </Link>
        {industries.map(([slug, label]) => (
          <Link
            key={slug}
            href={`/${locale}/rankings/${slug}`}
            className={`${industryChip} border-border bg-base-200 text-base-content hover:border-[var(--field-border)]`}
          >
            {label()}
          </Link>
        ))}
        <Link
          href={`/${locale}/rankings`}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--field-border)] bg-base-200 px-3.5 py-2 text-[13px] font-semibold leading-[17px] text-base-content hover:bg-base-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {m.web_full_rankings_3a01188d()}
          <span className="ph-arrow-right-bold size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
    <div id="home-top-rankings" className="mt-3 md:mt-8">
      <HomeLiveSections data={home} fallback={<HomeTopRankingsSkeleton />}>
        {(load) => <HomeTopRankings locale={locale} load={load} />}
      </HomeLiveSections>
    </div>
  </section>
);

const CrossLinkSection = ({
  site,
  locale,
}: {
  readonly site: Site;
  readonly locale: Locale;
}): ReactElement | null =>
  site.crossLink === null ? null : (
    <section className={sectionSpacing}>
      <div className="mx-auto flex max-w-[960px] flex-col items-center gap-3.5 rounded-[20px] border border-border bg-base-200 px-6 py-10 text-center shadow-[0_10px_30px_-18px_rgba(22,24,31,0.12)] sm:px-10">
        <h2 className="font-display text-2xl font-extrabold leading-[30px] tracking-[-0.01em]">
          {crossLinkCopy[locale].title}
        </h2>
        <p className="text-base leading-6 text-muted">{crossLinkCopy[locale].text}</p>
        <Button
          href={site.crossLink}
          variant="primary"
          size="lg"
          trailingIcon="ph-arrow-right-bold"
          className="mt-1.5 rounded-[12px]!"
        >
          {crossLinkCopy[locale].button}
        </Button>
        <p className="font-mono text-[11px] leading-[14px] text-muted">
          {m.web_links_to_url_b1506217({ url: site.crossLink })}
        </p>
      </div>
    </section>
  );

/** The title in two parts, so the last words take the accent colour. */
const heroTitle = (): { readonly lead: string; readonly accent: string | undefined } => {
  const title = m.default_is_your_website_ready_for_ai_e86f2850();
  const start = title.lastIndexOf("AI");
  return start <= 0
    ? { lead: title, accent: undefined }
    : { lead: title.slice(0, start), accent: title.slice(start) };
};

const Home = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const site = shellSite(context.shell);
  const { home } = Route.useLoaderData();
  const posts = site.showBlog ? latestPosts(locale, 3) : [];
  const { lead, accent } = heroTitle();
  return (
    <>
      <Hero
        layout="paper"
        id="top"
        title={lead}
        accent={accent}
        subtitle={
          site.key === "isagentready"
            ? m.web_isagentready_tests_whether_ai_crawlers_browser_f9c9f038()
            : m.web_ai_systems_access_websites_in_different_53c84af2()
        }
        aside={
          <HomeLiveSections data={home} fallback={<LatestScansSkeleton />}>
            {(load) => <LatestScansCard locale={locale} load={load} />}
          </HomeLiveSections>
        }
        trust={<TrustRow locale={locale} />}
      >
        <ScanEntryForm
          locale={locale}
          origin={{ type: "home" }}
          variant="pill"
          size="lg"
          id="home-scan-form"
          inputId="home-scan-url"
          placeholder={m.web_yourwebsite_com_5568b4b2()}
          buttonText={m.web_scan_now_1d74dd36()}
          toolDescription={toolDescriptions[site.key]}
        />
      </Hero>

      <section id="home-stats" className="content-product px-5 sm:mt-2 sm:px-6">
        <HomeLiveSections data={home} fallback={<HomeStatsSkeleton />}>
          {(load) => (
            <div className="flex flex-col gap-[18px]">
              {load.kind === "view" && <UpdatedAt locale={locale} activity={load.view.activity} />}
              <HomeStatsSection
                load={load}
                checkpointCount={context.shell.methodology.checkpointCount}
                categoryCount={context.shell.methodology.categoryCount}
              />
            </div>
          )}
        </HomeLiveSections>
      </section>

      <StagesSection />

      <section className={sectionSpacing}>
        <div className="border-t border-base-content pt-12">
          <DevToolsCard
            editorial
            variant="hero"
            docsHref={site.key === "isagentready" ? `/${locale}/developers` : undefined}
            mcpPlatforms={mcpPlatforms}
            skillPlatforms={skillPlatforms}
          />
        </div>
      </section>

      <BlogSection locale={locale} posts={posts} />

      <RankingsSection locale={locale} home={home} />

      <DarkCtaSection locale={locale} home={home} toolDescription={toolDescriptions[site.key]} />

      <CrossLinkSection site={site} locale={locale} />

      <PageFooter context={context} />
    </>
  );
};

/**
 * The data of the statistics and the top rankings. The server waits for it, so the first HTML
 * holds the values. A client navigation gets the promise and shows the skeletons until it
 * resolves.
 */
const homeLoader = createIsomorphicFn()
  .server(async (locale: "en" | "nl"): Promise<{ readonly home: HomeData }> => ({
    home: await settleHome(loadHome({ data: locale })),
  }))
  .client((locale: "en" | "nl"): Promise<{ readonly home: HomeData }> =>
    Promise.resolve({ home: settleHome(loadHome({ data: locale })) }),
  );

export const Route = createFileRoute("/$locale/")({
  loader: ({ context }) => homeLoader(context.locale),
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    return pageHead(match, {
      // The root layout appends the tagline, so the home page title is the site name only.
      pageTitle: site.name,
      seo: {
        title: site.tagline(),
        description: m.web_free_ai_agent_readiness_scanner_check_21f2d688({
          count: match.context.shell.methodology.categoryCount,
        }),
        url: localeUrl(site, match.context.locale, "/"),
      },
    });
  },
  component: Home,
});
