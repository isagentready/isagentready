/**
 * The rankings pages: `/:locale/rankings` and `/:locale/rankings/:industry`.
 *
 * The server renders each state as complete HTML. Each filter, sort and page
 * is a link or a GET form, so the page works without JavaScript. With
 * JavaScript, the form navigates on the client: a select applies at once,
 * the search applies 300 ms after the last key, and the focus moves to the
 * results after each change except a search.
 *
 * The view model of the API Worker gives every label, category, grade band
 * and number. Domains are text from scanned sites; React renders them as
 * text.
 */
import { m } from "@isagentready/i18n";
import type { GradeMix, RankingsView } from "@isagentready/rankings-page/model";
import { formatInteger } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";
import type { RankingsLoad } from "../server/rankings-request.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { gradeFills } from "./ranking-colors.ts";
import { useResultsFocus } from "./rankings/filter-form.ts";
import { Filters } from "./rankings/filters.tsx";
import { Frame, Title } from "./rankings/frame.tsx";
import { RankingLists, RebuildNotice } from "./rankings/lists.tsx";
import { Results } from "./rankings/results.tsx";
import { RESULTS_ID } from "./rankings/view-path.ts";
import { RichText, slot } from "./rich-text.tsx";
import { StateAction, StateCard } from "./state-card.tsx";
import { UnrankedPage } from "./unranked-page.tsx";

const Strong = ({ children }: { readonly children: ReactNode }): ReactElement => (
  <strong className="font-bold text-base-content lg:font-extrabold">{children}</strong>
);

const Stats = ({ stats }: { readonly stats: RankingsView["stats"] }): ReactElement => (
  <p
    id="rankings-stats"
    className="mt-3 max-w-[820px] font-display text-lg font-bold leading-[26px] text-muted lg:mt-[22px] lg:text-[34px] lg:leading-[1.22] lg:tracking-[-0.02em]"
  >
    <RichText
      text={m.web_total_ranked_average_score_average_8d3388c8({
        total: slot("total"),
        average: slot("average"),
      })}
      nodes={{
        total: (
          <Strong>{m.web_total_websites_011b71a8({ total: formatInteger(stats.total) })}</Strong>
        ),
        average: <Strong>{stats.average}/100</Strong>,
      }}
    />
    <span className="max-lg:hidden">
      {" "}
      <RichText
        text={m.web_ready_score_minimum_or_more_6012e18a({
          ready: slot("ready"),
          minimum: String(stats.greenMinimum),
        })}
        nodes={{
          ready: (
            <strong className="font-extrabold text-score-high-text">
              {formatInteger(stats.green)}
            </strong>
          ),
        }}
      />
    </span>
  </p>
);

/**
 * The share of each grade, from the lowest to the highest, with its letter below it. A small share
 * keeps the width of its letter. A phone does not show the bar.
 */
const GradeMixBar = ({ mix }: { readonly mix: GradeMix }): ReactElement => (
  <div
    role="img"
    aria-label={`${m.web_grade_mix_9f54b324()}: ${mix.map(({ grade, websites }) => `${grade} ${formatInteger(websites)}`).join(", ")}`}
    className="flex w-[260px] shrink-0 flex-col gap-2 font-mono text-[10px] font-medium leading-3 text-muted max-lg:hidden"
  >
    <span className="uppercase tracking-[0.08em]">{m.web_grade_mix_9f54b324()}</span>
    <span className="flex gap-[3px]">
      {mix
        .filter(({ websites }) => websites > 0)
        .map(({ grade, websites }) => (
          <span
            key={grade}
            className="flex min-w-2.5 basis-0 flex-col items-center gap-2"
            style={{ flexGrow: websites }}
          >
            <span className={`h-2.5 w-full rounded-[2px] ${gradeFills[grade] ?? "bg-base-300"}`} />
            {grade}
          </span>
        ))}
    </span>
  </div>
);

const Header = ({ view }: { readonly view: RankingsView }): ReactElement => {
  const { industry, stats } = view;
  return (
    <>
      <Title>
        {industry === null
          ? m.web_website_readiness_rankings_406cd2db()
          : m.web_industry_readiness_rankings_339493f7({ industry: industry.label })}
      </Title>
      {stats.total > 0 ? (
        <div className="flex items-end justify-between gap-8">
          <Stats stats={stats} />
          {stats.gradeMix !== undefined && <GradeMixBar mix={stats.gradeMix} />}
        </div>
      ) : (
        <p className="mt-3 max-w-[640px] text-base leading-6 text-muted">
          {industry === null
            ? m.web_compare_the_headline_scores_of_websites_c1f04b09()
            : m.web_compare_headline_scores_for_websites_in_1a7dc13a({ industry: industry.label })}
        </p>
      )}
    </>
  );
};

const industryPillTones = {
  active: "border-transparent bg-ink text-ink-content dark:bg-base-content dark:text-base-100",
  rest: "border-border bg-base-200 text-base-content hover:border-base-content/25",
} as const;

/** The websites with and without an industry. Only the list of all industries knows the total. */
const Classified = ({ view }: { readonly view: RankingsView }): ReactElement | null => {
  const sizes = view.industries.flatMap(({ websites }) => websites ?? []);
  if (view.industry !== null || sizes.length === 0) return null;
  const classified = sizes.reduce((sum, size) => sum + size, 0);
  return (
    <p className="text-[13px] leading-[18px] text-muted">
      {m.web_classified_websites_have_an_industry_unclassified_338871a5({
        classified: formatInteger(classified),
        unclassified: formatInteger(Math.max(0, view.stats.total - classified)),
      })}
    </p>
  );
};

/** The links to the list of each industry, below the results. */
const IndustryDirectory = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement | null =>
  view.industries.length === 0 ? null : (
    <section className="mt-10 flex flex-col gap-5 lg:mt-[66px]" aria-labelledby="industries-title">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
        <h2
          id="industries-title"
          className="font-display text-[26px] font-extrabold leading-[1.05] tracking-[-0.025em] text-base-content lg:text-[34px]"
        >
          {m.web_count_industry_one_yardstick_794bfa37({ count: view.industries.length })}
        </h2>
        <Classified view={view} />
      </div>
      <nav
        id="industry-nav"
        aria-label={m.default_filter_by_industry_affa0600()}
        className="flex flex-wrap gap-2"
      >
        {view.industries.map((industry) => {
          const active = view.industry?.slug === industry.slug;
          return (
            <Link
              key={industry.slug}
              href={`/${locale}/rankings/${industry.slug}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex items-center gap-2 rounded-full border px-[14px] text-sm font-medium leading-[18px] transition-colors max-lg:min-h-11 lg:py-[9px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${industryPillTones[active ? "active" : "rest"]}`}
            >
              {industry.label}
              {industry.websites !== undefined && (
                <span
                  className={`font-mono text-[11px] leading-[14px] tabular-nums ${active ? "" : "text-muted"}`}
                >
                  {formatInteger(industry.websites)}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </section>
  );

/** The page of one rankings view. */
const RankingsPage = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: RankingsView;
}): ReactElement => {
  const { locale, shell } = context;
  const allIndustries = view.industry === null;
  useResultsFocus();
  return (
    <Frame context={context} header={<Header view={view} />}>
      <RankingLists
        locale={locale}
        current={allIndustries ? "ranked" : "industry"}
        sizes={{
          ...view.unranked,
          ...(allIndustries && view.stats.total > 0 ? { ranked: view.stats.total } : {}),
        }}
      />
      <Filters
        locale={locale}
        view={view}
        withCategories={shellSite(shell).key !== "webmcpaudit"}
      />
      <RebuildNotice context={context} />
      <div id={RESULTS_ID} tabIndex={-1} className="outline-none">
        <Results locale={locale} view={view} methodologyVersion={shell.methodology.version} />
      </div>
      <IndustryDirectory locale={locale} view={view} />
    </Frame>
  );
};

/** The state for an unknown industry slug. */
const UnknownIndustry = ({ context }: { readonly context: PageContext }): ReactElement => (
  <Frame context={context} header={<Title>{m.web_website_readiness_rankings_406cd2db()}</Title>}>
    <RankingLists locale={context.locale} current="industry" />
    <RebuildNotice context={context} />
    <StateCard
      title={m.web_no_rankings_found_for_this_industry_414dca5e()}
      description={m.web_choose_another_industry_or_view_all_4fa031d7()}
    >
      <StateAction href={`/${context.locale}/rankings`}>
        {m.web_ranked_websites_446217d2()}
      </StateAction>
    </StateCard>
  </Frame>
);

/** The state of a failed load. */
const RankingsUnavailable = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <section className="content-product px-4 py-8 sm:px-6 sm:py-12">
      <StateCard
        tone="low"
        heading="h1"
        title={m.default_could_not_load_rankings_02f9626a()}
        description={m.default_something_went_wrong_please_try_refreshing_f2830ace()}
      />
    </section>
    <PageFooter context={context} />
  </>
);

const isLoad = (value: unknown): value is RankingsLoad =>
  typeof value === "object" && value !== null && "kind" in value;

/** The component of a rankings route: the page, empty state, or alert of a failed load. */
export const RankingsRouteView = ({
  context,
  loaded,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
}): ReactElement | null => {
  if (!isLoad(loaded)) {
    return null;
  }
  switch (loaded.kind) {
    case "unranked":
      return <UnrankedPage context={context} view={loaded.view} />;
    case "not-found":
      return <UnknownIndustry context={context} />;
    case "view":
      return <RankingsPage context={context} view={loaded.view} />;
    case "unavailable":
      return <RankingsUnavailable context={context} />;
    default: {
      const exhaustive: never = loaded;
      return exhaustive;
    }
  }
};
