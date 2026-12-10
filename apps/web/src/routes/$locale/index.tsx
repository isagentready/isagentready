import { m, type Locale } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Button } from "@isagentready/ui/core/button";
import { Hero } from "@isagentready/ui/features/hero";
import { DevToolsCard } from "@isagentready/ui/features/platform-install";
import { SectionHeading } from "@isagentready/ui/features/section-heading";
import { createFileRoute } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import type { ReactElement } from "react";
import { latestPosts, type Post } from "../../blog/posts.ts";
import { shellSite } from "../../shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, type Site, type SiteKey } from "../../shell/site.ts";
import { loadHome } from "../../server/home-page.ts";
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
import { PostsSection } from "../../pages/sections.tsx";

/** A port of `HomeLive`. */
const stages = (): ReadonlyArray<{
  readonly id: string;
  readonly icon: string;
  readonly color: "teal" | "gold" | "coral";
  readonly title: string;
  readonly description: string;
}> => [
  {
    id: "find",
    icon: "ph-magnifying-glass-bold",
    color: "teal",
    title: m.default_find_c62a34f0(),
    description: m.default_agents_can_reach_your_site_and_2faa6e7e(),
  },
  {
    id: "read",
    icon: "ph-book-open-bold",
    color: "gold",
    title: m.default_read_66329e47(),
    description: m.default_agents_can_fetch_and_parse_your_5bc481ee(),
  },
  {
    id: "act",
    icon: "ph-cursor-click-bold",
    color: "coral",
    title: m.default_act_d7ff2701(),
    description: m.default_agents_can_finish_tasks_through_forms_050aacb4(),
  },
];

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

const DeveloperLink = ({
  site,
  locale,
}: {
  readonly site: Site;
  readonly locale: Locale;
}): ReactElement | null =>
  site.key === "isagentready" ? (
    <div className="mt-6 text-center">
      <TextLink
        href={`/${locale}/developers`}
        trailingIcon="ph-arrow-right-bold"
        className="min-h-6"
      >
        {m.default_developer_documentation_fc201add()}
      </TextLink>
    </div>
  ) : null;

const BlogSection = ({
  locale,
  posts,
}: {
  readonly locale: Locale;
  readonly posts: ReadonlyArray<Post>;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <div className="bg-base-content/[0.03]">
      <PostsSection
        locale={locale}
        posts={posts}
        title={m.default_from_the_blog_1205da90()}
        subtitle={m.default_deep_dives_into_ai_agent_protocols_9bb135ef()}
        className="content-product px-4 sm:px-6 py-20"
      />
    </div>
  );

const CrossLinkSection = ({
  site,
  locale,
}: {
  readonly site: Site;
  readonly locale: Locale;
}): ReactElement | null =>
  site.crossLink === null ? null : (
    <section className="content-reading px-4 sm:px-6 py-12 text-center">
      <div className="surface-elevated px-6 py-10 sm:px-10">
        <h2 className="text-2xl font-bold mb-4">{crossLinkCopy[locale].title}</h2>
        <p className="text-base-content/70 mb-6">{crossLinkCopy[locale].text}</p>
        <Button href={site.crossLink} variant="primary" size="lg" trailingIcon="ph-arrow-right">
          {crossLinkCopy[locale].button}
        </Button>
      </div>
    </section>
  );

const Home = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const site = shellSite(context.shell);
  const { home } = Route.useLoaderData();
  const posts = site.showBlog ? latestPosts(locale, 3) : [];
  const path = (rest: string): string => `/${locale}${rest}`;
  return (
    <>
      <Hero
        size="lg"
        editorial
        id="top"
        title={m.default_is_your_website_ready_for_ai_e86f2850()}
        subtitle={m.web_ai_systems_access_websites_in_different_53c84af2()}
      >
        <ScanEntryForm
          locale={locale}
          origin={{ type: "home" }}
          size="lg"
          placeholder={m.default_enter_website_url_ef09c32b()}
          buttonText={m.web_scan_now_1d74dd36()}
          toolDescription={toolDescriptions[site.key]}
          className="mx-auto"
        />
        <p className="mt-5 flex flex-col items-center justify-center gap-x-1.5 gap-y-1 text-sm text-base-content/70 sm:flex-row sm:flex-wrap">
          <span>{m.default_does_your_website_have_more_pages_1a034f28()}</span>
          <TextLink
            href={path("/audits")}
            trailingIcon="ph-arrow-right-bold"
            className="!inline min-h-6 [&>span:last-child]:ml-1.5 [&>span:last-child]:inline-block [&>span:last-child]:align-middle"
          >
            {m.default_get_a_private_site_audit_with_924e0cdc()}
          </TextLink>
        </p>
      </Hero>

      <section className="content-product px-4 sm:px-6 pb-20">
        <div id="home-stats" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <HomeLiveSections data={home} fallback={<HomeStatsSkeleton />}>
            {(load) => (
              <HomeStatsSection
                locale={locale}
                load={load}
                checkpointCount={context.shell.methodology.checkpointCount}
                categoryCount={context.shell.methodology.categoryCount}
              />
            )}
          </HomeLiveSections>
        </div>
      </section>

      <section id="stages" className="content-product px-4 sm:px-6 pb-20">
        <SectionHeading size="sm" editorial>
          {m.default_what_we_check_4245a97b()}
        </SectionHeading>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {stages().map((stage) => (
            <AlertCard
              key={stage.id}
              editorial
              surface="default"
              icon={stage.icon}
              iconColor={stage.color}
              title={stage.title}
              description={stage.description}
              href={path("/methodology")}
              data-stage={stage.id}
            />
          ))}
        </div>
        <div className="mt-6 text-center">
          <TextLink
            href={path("/methodology")}
            trailingIcon="ph-arrow-right-bold"
            className="min-h-6"
          >
            {m.default_read_the_methodology_29720e1f()}
          </TextLink>
        </div>
      </section>

      <section className="content-product px-4 sm:px-6 pb-20">
        <DevToolsCard
          editorial
          variant="hero"
          mcpPlatforms={mcpPlatforms}
          skillPlatforms={skillPlatforms}
        />
        <DeveloperLink site={site} locale={locale} />
      </section>

      <BlogSection locale={locale} posts={posts} />

      <section className="content-product px-4 sm:px-6 py-20">
        <SectionHeading
          size="sm"
          editorial
          subtitle={m.default_see_how_the_best_prepared_websites_29fab0e7()}
        >
          {m.default_top_rankings_b3592a39()}
        </SectionHeading>
        <div id="home-top-rankings">
          <HomeLiveSections data={home} fallback={<HomeTopRankingsSkeleton />}>
            {(load) => <HomeTopRankings locale={locale} load={load} />}
          </HomeLiveSections>
        </div>
      </section>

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
