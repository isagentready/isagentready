import { m, type Locale } from "@isagentready/i18n";
import type { Row } from "@isagentready/rankings-page/model";
import { LetterGrade } from "@isagentready/ui/atoms/letter-grade";
import { Skeleton } from "@isagentready/ui/atoms/skeleton";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import { BlogCard } from "@isagentready/ui/features/blog-card";
import { Hero } from "@isagentready/ui/features/hero";
import { DevToolsCard } from "@isagentready/ui/features/platform-install";
import { bandColor } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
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
import { rankingBand } from "../../pages/ranking-colors.ts";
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
import type { HomeLoad } from "../../server/rankings-request.ts";

type StageWeight = { readonly label: string; readonly weight: string };

type StageCardCopy = {
  readonly id: "find" | "read" | "act";
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
  readonly weights: ReadonlyArray<StageWeight>;
  readonly tags: ReadonlyArray<string>;
};

type HomeCopy = {
  readonly heroAccent: string;
  readonly heroFree: string;
  readonly heroFast: string;
  readonly heroAudit: string;
  readonly latestScans: string;
  readonly latestScansEmpty: string;
  readonly stagesTitle: string;
  readonly stagesDescription: string;
  readonly gateTitle: string;
  readonly gateBody: string;
  readonly notScored: string;
  readonly stages: ReadonlyArray<StageCardCopy>;
  readonly blogTitle: string;
  readonly allArticles: string;
  readonly rankingsTitle: string;
  readonly fullRankings: string;
  readonly darkTitle: string;
  readonly darkSubtitle: string;
  readonly topSiteReady: (domain: string) => string;
};

const homeCopy: Readonly<Record<Locale, HomeCopy>> = {
  en: {
    heroAccent: "AI agents?",
    heroFree: "Free, no sign-up",
    heroFast: "Results in about 30 seconds",
    heroAudit: "Private site audit, up to 500 pages",
    latestScans: "Latest scans",
    latestScansEmpty: "Scans will appear here as they finish.",
    stagesTitle: "Three stages, one score",
    stagesDescription:
      "Each checkpoint tests one step an agent takes. Four weighted categories set the headline score; supplemental panels do not change it.",
    gateTitle: "Access Gate first: reaching the page",
    gateBody:
      "A bot challenge, WAF block or robots.txt block stops the scan before scoring. We report it as Not measurable instead of zero.",
    notScored: "Not scored",
    stages: [
      {
        id: "find",
        title: "Find",
        subtitle: "Discovering your pages",
        body: "Fetchable pages, sitemaps, canonical URLs and llms.txt, reachable without a browser.",
        weights: [{ label: "Access and discovery", weight: "35%" }],
        tags: ["robots.txt", "sitemap.xml", "llms.txt"],
      },
      {
        id: "read",
        title: "Read",
        subtitle: "Parsing your content",
        body: "Clean semantic HTML, structured data and content that survives without JavaScript.",
        weights: [{ label: "Readable content", weight: "35%" }],
        tags: ["JSON-LD", "headings", "SSR text"],
      },
      {
        id: "act",
        title: "Act",
        subtitle: "Completing tasks",
        body: "Labelled forms, semantic buttons, and machine interfaces such as MCP and API catalogs.",
        weights: [
          { label: "Interaction", weight: "15%" },
          { label: "Agent interfaces", weight: "15%" },
        ],
        tags: ["form labels", "MCP", "OpenAPI"],
      },
    ],
    blogTitle: "Field notes on the agent web",
    allArticles: "All articles",
    rankingsTitle: "Who the agents can already use",
    fullRankings: "Full rankings",
    darkTitle: "Scan a site in 30 seconds",
    darkSubtitle:
      "Enter a domain. We fetch the raw HTML the way crawlers do, without a browser or cookies.",
    topSiteReady: (domain) => `${domain} is agent-ready`,
  },
  nl: {
    heroAccent: "AI-agents?",
    heroFree: "Gratis, geen aanmelding nodig",
    heroFast: "Resultaten in ongeveer 30 seconden",
    heroAudit: "Privé-site-audit, tot 500 pagina's",
    latestScans: "Laatste scans",
    latestScansEmpty: "Scans verschijnen hier zodra ze klaar zijn.",
    stagesTitle: "Drie fasen, één score",
    stagesDescription:
      "Elke controle test één stap die een agent zet. Vier gewogen categorieën bepalen de totaalscore; aanvullende panelen veranderen die niet.",
    gateTitle: "Eerst de toegangscontrole: de pagina bereiken",
    gateBody:
      "Een botcontrole, WAF-blokkade of robots.txt-blokkade stopt de scan vóór de scoring. We melden het als Niet meetbaar in plaats van nul.",
    notScored: "Niet gescoord",
    stages: [
      {
        id: "find",
        title: "Vinden",
        subtitle: "Je pagina's ontdekken",
        body: "Ophaalbare pagina's, sitemaps, canonical URL's en llms.txt, bereikbaar zonder browser.",
        weights: [{ label: "Toegang en vindbaarheid", weight: "35%" }],
        tags: ["robots.txt", "sitemap.xml", "llms.txt"],
      },
      {
        id: "read",
        title: "Lezen",
        subtitle: "Je content parseren",
        body: "Schone semantische HTML, gestructureerde data en content die zonder JavaScript blijft werken.",
        weights: [{ label: "Leesbare inhoud", weight: "35%" }],
        tags: ["JSON-LD", "koppen", "SSR-tekst"],
      },
      {
        id: "act",
        title: "Handelen",
        subtitle: "Taken afronden",
        body: "Gelabelde formulieren, semantische knoppen en machine-interfaces zoals MCP en API-catalogi.",
        weights: [
          { label: "Interactie", weight: "15%" },
          { label: "Agentinterfaces", weight: "15%" },
        ],
        tags: ["formulierlabels", "MCP", "OpenAPI"],
      },
    ],
    blogTitle: "Veldnotities over het agentweb",
    allArticles: "Alle artikelen",
    rankingsTitle: "Wie de agents al kunnen gebruiken",
    fullRankings: "Volledige ranglijst",
    darkTitle: "Scan een site in 30 seconden",
    darkSubtitle:
      "Vul een domein in. We halen de ruwe HTML op zoals crawlers dat doen, zonder browser of cookies.",
    topSiteReady: (domain) => `${domain} is agentklaar`,
  },
};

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

const LatestScansSkeleton = (): ReactElement => (
  <aside className="rounded-[20px] border border-border bg-base-200/90 p-5">
    <Skeleton type="line" width="w-24" height="h-4" />
    <div className="mt-5 flex flex-col gap-4">
      {[1, 2, 3, 4].map((key) => (
        <div key={key} className="flex items-center gap-3">
          <Skeleton
            type="card"
            width="size-[30px]"
            height="size-[30px]"
            className="!rounded-[9px] shrink-0"
          />
          <Skeleton type="line" width="w-full" height="h-4" className="flex-1" />
          <Skeleton type="line" width="w-10" height="h-3" className="shrink-0" />
        </div>
      ))}
    </div>
  </aside>
);

const LatestScansCard = ({
  locale,
  load,
  copy,
}: {
  readonly locale: Locale;
  readonly load: HomeLoad;
  readonly copy: HomeCopy;
}): ReactElement => {
  const rows = load.kind === "view" ? load.view.rows.slice(0, 4) : [];
  const grades = load.kind === "view" ? load.view.grades : [];
  return (
    <aside
      aria-label={copy.latestScans}
      className="rounded-[20px] border border-border bg-base-200/90 p-5 shadow-[0_24px_48px_-28px_rgba(22,24,31,0.18)] backdrop-blur-sm"
    >
      <h2 className="text-[15px] font-semibold leading-5 text-base-content">{copy.latestScans}</h2>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm leading-[1.5] text-muted">{copy.latestScansEmpty}</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {rows.map((row) => {
            const band = rankingBand(row.score, grades);
            const tone = band === undefined ? "text-base-content" : bandColor(band);
            return (
              <li key={row.domain} className="border-b border-border last:border-b-0">
                <Link
                  href={`/${locale}/scan/${encodeURIComponent(row.domain)}`}
                  className="group flex items-center gap-3 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <LetterGrade
                    grade={row.grade}
                    size="sm"
                    className="!rounded-[9px] !size-[30px]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-[18px] text-base-content transition-colors group-hover:text-primary">
                    {row.label}
                  </span>
                  <span className="flex shrink-0 items-baseline gap-0.5">
                    <span
                      className={`font-display text-lg font-extrabold leading-none tabular-nums ${tone}`}
                    >
                      {row.score}
                    </span>
                    <span className="font-mono text-[10px] leading-[12px] text-muted">/100</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
};

const ShowcaseScore = ({
  topRow,
  copy,
}: {
  readonly topRow: Row | undefined;
  readonly copy: HomeCopy;
}): ReactElement => {
  const score = topRow?.score ?? 96;
  return (
    <div className="flex flex-col items-start gap-3 lg:items-end">
      <div className="flex items-end gap-1.5">
        <span className="font-display text-[88px] font-extrabold leading-[0.8] tracking-[-0.05em] text-primary tabular-nums sm:text-[120px]">
          {score}
        </span>
        <span className="font-mono text-base leading-5 text-muted">/100</span>
      </div>
      {topRow !== undefined && (
        <div className="flex items-center gap-2.5">
          <LetterGrade grade={topRow.grade} size="sm" className="!rounded-[9px] !size-[30px]" />
          <span className="text-sm font-semibold leading-[18px] text-base-content">
            {copy.topSiteReady(topRow.label)}
          </span>
        </div>
      )}
    </div>
  );
};

const StagesSection = ({
  locale,
  copy,
}: {
  readonly locale: Locale;
  readonly copy: HomeCopy;
}): ReactElement => (
  <section data-paper-section="a3FM" id="stages" className="content-product px-4 sm:px-6 pb-20">
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <h2 className="max-w-[740px] font-display text-[32px] font-extrabold leading-[1.05] tracking-[-0.02em] text-base-content sm:text-[36px]">
        {copy.stagesTitle}
      </h2>
      <p className="max-w-[360px] text-[15px] leading-[1.55] text-muted">
        {copy.stagesDescription}
      </p>
    </div>
    <div className="mt-6 flex flex-col gap-3 rounded-[16px] border border-dashed border-border bg-base-200 p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-ink text-ink-content">
        <span className="ph-shield-check-bold size-[18px]" aria-hidden="true" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-bold leading-5 text-base-content">{copy.gateTitle}</span>
        <span className="text-sm leading-[150%] text-muted">{copy.gateBody}</span>
      </div>
      <span className="shrink-0 text-sm font-medium text-muted">{copy.notScored}</span>
    </div>
    <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
      {copy.stages.map((stage) => (
        <article
          key={stage.id}
          data-stage={stage.id}
          className="flex flex-col rounded-[20px] border border-border bg-base-200 p-7"
        >
          <h3 className="font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.035em] text-base-content">
            {stage.title}
          </h3>
          <p className="mt-3 text-lg font-bold leading-[130%] text-base-content">
            {stage.subtitle}
          </p>
          <p className="mt-2 text-sm leading-[155%] text-muted">{stage.body}</p>
          <div className="mt-[22px] flex flex-col gap-2.5 border-t border-border pt-[18px]">
            {stage.weights.map((weight) => (
              <div key={weight.label} className="flex items-center gap-3">
                <span className="text-[13px] font-semibold leading-[1.4] text-base-content">
                  {weight.label}
                </span>
                <span className="ml-auto font-mono text-[11px] leading-[14px] text-muted">
                  {weight.weight}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-[18px] flex flex-wrap items-center gap-1.5">
            {stage.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center rounded-full bg-base-300 px-2 py-1 font-mono text-[10px] font-medium leading-[13px] text-base-content"
              >
                {tag}
              </span>
            ))}
          </div>
        </article>
      ))}
    </div>
    <div className="mt-6 text-center">
      <TextLink
        href={`/${locale}/methodology`}
        trailingIcon="ph-arrow-right-bold"
        className="min-h-6"
      >
        {m.default_read_the_methodology_29720e1f()}
      </TextLink>
    </div>
  </section>
);

const BlogSection = ({
  locale,
  posts,
  copy,
}: {
  readonly locale: Locale;
  readonly posts: ReadonlyArray<Post>;
  readonly copy: HomeCopy;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <section data-paper-section="a2ST" className="content-product px-4 sm:px-6 pb-20">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h2 className="max-w-[640px] font-display text-[32px] font-extrabold leading-[1.05] tracking-[-0.02em] text-base-content sm:text-[40px]">
          {copy.blogTitle}
        </h2>
        <TextLink
          href={`/${locale}/blog`}
          trailingIcon="ph-arrow-right-bold"
          className="min-h-6 shrink-0"
        >
          {copy.allArticles}
        </TextLink>
      </div>
      <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
        {posts.map((post) => (
          <BlogCard key={post.slug} editorial post={post} locale={locale} size="md" />
        ))}
      </div>
    </section>
  );

const DarkCtaSection = ({
  locale,
  site,
  home,
  copy,
}: {
  readonly locale: Locale;
  readonly site: Site;
  readonly home: HomeData;
  readonly copy: HomeCopy;
}): ReactElement => (
  <section
    data-paper-section="a2ZT"
    data-theme="dark"
    className="mt-20 w-full bg-[#0B0D12] py-[72px] text-base-content"
    style={{
      backgroundImage:
        "radial-gradient(circle farthest-corner at 85% 20%, rgba(45, 212, 168, 0.12) 0%, rgba(0, 0, 0, 0) 40%), radial-gradient(circle farthest-corner at 10% 100%, rgba(253, 205, 80, 0.08) 0%, rgba(0, 0, 0, 0) 40%)",
    }}
  >
    <div className="content-product px-4 sm:px-6">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-[620px]">
          <h2 className="font-display text-[40px] font-extrabold leading-[0.98] tracking-[-0.035em] text-base-content sm:text-[56px]">
            {copy.darkTitle}
          </h2>
          <p className="mt-[18px] max-w-[520px] text-[17px] leading-[1.55] text-muted">
            {copy.darkSubtitle}
          </p>
        </div>
        <HomeLiveSections data={home} fallback={<ShowcaseScore copy={copy} topRow={undefined} />}>
          {(load) => (
            <ShowcaseScore
              copy={copy}
              topRow={load.kind === "view" ? load.view.rows[0] : undefined}
            />
          )}
        </HomeLiveSections>
      </div>
      <div className="mt-9">
        <ScanEntryForm
          locale={locale}
          origin={{ type: "home" }}
          variant="dark"
          size="lg"
          id="home-dark-scan-form"
          inputId="home-dark-scan-url"
          placeholder={m.default_enter_website_url_ef09c32b()}
          buttonText={m.web_scan_now_1d74dd36()}
          toolName={null}
          toolDescription={toolDescriptions[site.key]}
        />
      </div>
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
  const copy = homeCopy[locale];
  const heroTitle = m.default_is_your_website_ready_for_ai_e86f2850();
  const heroAccent = copy.heroAccent;
  const hasAccent = heroTitle.endsWith(heroAccent);
  const heroLead = hasAccent ? heroTitle.slice(0, -heroAccent.length) : heroTitle;
  return (
    <>
      <Hero
        data-paper-section="a2L5"
        layout="paper"
        size="lg"
        editorial
        id="top"
        title={heroLead}
        accent={hasAccent ? heroAccent : undefined}
        subtitle={m.web_ai_systems_access_websites_in_different_53c84af2()}
        aside={
          <HomeLiveSections data={home} fallback={<LatestScansSkeleton />}>
            {(load) => <LatestScansCard locale={locale} load={load} copy={copy} />}
          </HomeLiveSections>
        }
        trust={
          <div className="mt-[22px] flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium text-base-content">
            <span className="inline-flex items-center gap-1.5">
              <span className="ph-check-bold size-[15px] text-primary" aria-hidden="true" />
              {copy.heroFree}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="ph-check-bold size-[15px] text-primary" aria-hidden="true" />
              {copy.heroFast}
            </span>
            <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />
            <TextLink
              href={path("/audits")}
              icon="ph-lock-key-bold"
              trailingIcon="ph-arrow-up-right-bold"
              size="sm"
              className="min-h-6 underline decoration-1 underline-offset-4"
            >
              {copy.heroAudit}
            </TextLink>
          </div>
        }
      >
        <ScanEntryForm
          locale={locale}
          origin={{ type: "home" }}
          variant="pill"
          size="lg"
          id="home-scan-form"
          inputId="home-scan-url"
          placeholder={m.default_enter_website_url_ef09c32b()}
          buttonText={m.web_scan_now_1d74dd36()}
          toolDescription={toolDescriptions[site.key]}
        />
      </Hero>

      <section data-paper-section="a2MO" className="content-product px-4 sm:px-6 pb-20">
        <div id="home-stats" className="grid grid-cols-1 gap-5 sm:grid-cols-3">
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

      <StagesSection locale={locale} copy={copy} />

      <section data-paper-section="a3HY" className="content-product px-4 sm:px-6 pb-20">
        <div className="border-t border-base-content pt-10">
          <DevToolsCard
            editorial
            variant="hero"
            mcpPlatforms={mcpPlatforms}
            skillPlatforms={skillPlatforms}
          />
          <DeveloperLink site={site} locale={locale} />
        </div>
      </section>

      <BlogSection locale={locale} posts={posts} copy={copy} />

      <section data-paper-section="a3B3" className="content-product px-4 sm:px-6 pb-20">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <h2 className="max-w-[640px] font-display text-[32px] font-extrabold leading-[1.05] tracking-[-0.02em] text-base-content sm:text-[40px]">
            {copy.rankingsTitle}
          </h2>
          <Button
            href={path("/rankings")}
            variant="outline"
            size="md"
            shape="pill"
            trailingIcon="ph-arrow-right-bold"
            className="shrink-0 !border-[var(--field-border)] bg-base-200 font-semibold"
          >
            {copy.fullRankings}
          </Button>
        </div>
        <div id="home-top-rankings" className="mt-8">
          <HomeLiveSections data={home} fallback={<HomeTopRankingsSkeleton />}>
            {(load) => <HomeTopRankings locale={locale} load={load} showAllLink={false} />}
          </HomeLiveSections>
        </div>
      </section>

      <DarkCtaSection locale={locale} site={site} home={home} copy={copy} />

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
