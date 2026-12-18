/**
 * The live sections of the home page: the scan statistics and the top rankings. Owner: rankings
 * and compare. A port of the `@stats` and `@top_rankings` parts of `home_live.html.heex`.
 *
 * Phoenix loads both with `assign_async`, so its first HTML shows the loading skeletons. The
 * Worker renders the values on the server, because crawlers, agents and pages without
 * JavaScript read the server HTML. The skeletons show only while a client navigation loads.
 */
import { m } from "@isagentready/i18n";
import type { Row } from "@isagentready/rankings-page/model";
import { Skeleton } from "@isagentready/ui/atoms/skeleton";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import type { RankingCategory } from "@isagentready/ui/features/ranking-row";
import { categoryBarBg, formatInteger, type ScoreBand } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import { Suspense, use, type ReactElement, type ReactNode } from "react";
import { rankingBand, rowCategories } from "../pages/ranking-colors.ts";
import type { HomeLoad } from "../server/rankings-request.ts";

/** The data of the live sections: resolved on the server, a promise on a client navigation. */
export type HomeData = HomeLoad | Promise<HomeLoad>;

/**
 * The data of a load that can fail. A failed request (offline, a server error) gives the alerts
 * of `HomeLive`, not the error page: the rest of the home page does not depend on the data.
 */
export const settleHome = (load: Promise<HomeLoad>): Promise<HomeLoad> =>
  load.catch((): HomeLoad => ({ kind: "unavailable" }));

const Resolved = ({
  promise,
  children,
}: {
  readonly promise: Promise<HomeLoad>;
  readonly children: (load: HomeLoad) => ReactNode;
}): ReactNode => children(use(promise));

/** Renders a section with resolved data, or its skeleton while the data loads. */
export const HomeLiveSections = ({
  data,
  fallback = null,
  children,
}: {
  readonly data: HomeData;
  readonly fallback?: ReactNode;
  readonly children: (load: HomeLoad) => ReactNode;
}): ReactNode =>
  data instanceof Promise ? (
    <Suspense fallback={fallback}>
      <Resolved promise={data}>{children}</Resolved>
    </Suspense>
  ) : (
    children(data)
  );

type RankingLocale = "en" | "nl";

type RankingCopy = {
  readonly statsRankedCaption: (total: string) => string;
  readonly bandAgentReady: string;
  readonly bandReady: string;
  readonly bandImproving: string;
  readonly bandDeveloping: string;
  readonly bandNotReady: string;
};

const rankingCopy: Readonly<Record<RankingLocale, RankingCopy>> = {
  en: {
    statsRankedCaption: (total) => `${total} in the public rankings`,
    bandAgentReady: "Agent-ready",
    bandReady: "Ready",
    bandImproving: "Improving",
    bandDeveloping: "Developing",
    bandNotReady: "Not ready",
  },
  nl: {
    statsRankedCaption: (total) => `${total} in de openbare ranglijst`,
    bandAgentReady: "Agentklaar",
    bandReady: "Klaar",
    bandImproving: "In ontwikkeling",
    bandDeveloping: "Aandacht nodig",
    bandNotReady: "Niet klaar",
  },
};

const localeKey = (locale: string): RankingLocale => (locale === "nl" ? "nl" : "en");

const sparklineValues: ReadonlyArray<number> = [9, 14, 12, 18, 21, 20, 26, 30, 28, 35, 41, 47];

const Sparkline = ({ values }: { readonly values: ReadonlyArray<number> }): ReactElement | null => {
  if (values.length < 2) {
    return null;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 300;
      const y = 38 - ((value - min) / range) * 36;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox="0 0 300 40"
      preserveAspectRatio="none"
      className="h-10 w-full text-primary"
      fill="none"
      aria-hidden="true"
    >
      <polyline
        points={points}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};

const GradeScaleBar = (): ReactElement => (
  <div className="flex flex-col gap-1.5">
    <div className="grid h-1.5 w-full grid-cols-5 gap-[3px]" aria-hidden="true">
      <span className="h-1.5 rounded-[2px] bg-score-low" />
      <span className="h-1.5 rounded-[2px] bg-[#F0A090]" />
      <span className="h-1.5 rounded-[2px] bg-score-mid" />
      <span className="h-1.5 rounded-[2px] bg-[#7FE3C6]" />
      <span className="h-1.5 rounded-[2px] bg-score-high" />
    </div>
    <div className="flex items-center justify-between font-mono text-[10px] leading-[12px] text-muted">
      <span>F</span>
      <span>A</span>
    </div>
  </div>
);

const CategoryWeightBar = (): ReactElement => (
  <div className="flex flex-col gap-1.5">
    <div className="grid h-1.5 w-full grid-cols-[35fr_35fr_15fr_15fr] gap-[3px]" aria-hidden="true">
      <span className="h-1.5 rounded-[2px] bg-cat-discovery" />
      <span className="h-1.5 rounded-[2px] bg-cat-semantics" />
      <span className="h-1.5 rounded-[2px] bg-cat-interaction" />
      <span className="h-1.5 rounded-[2px] bg-cat-protocols" />
    </div>
    <div className="flex items-center justify-between gap-1 font-mono text-[10px] leading-[12px] tracking-[0.04em] text-muted">
      <span>FIND 35</span>
      <span>READ 35</span>
      <span>ACT 15</span>
      <span>API 15</span>
    </div>
  </div>
);

type HomeStatsProps = {
  readonly locale: string;
  readonly load: HomeLoad;
  /** The number of registered checkpoints and categories of the current methodology. */
  readonly checkpointCount: number;
  readonly categoryCount: number;
};

/** The three statistic cards, or the alert of a failed load. */
export const HomeStatsSection = ({
  locale,
  load,
  checkpointCount,
  categoryCount,
}: HomeStatsProps): ReactElement => {
  if (load.kind === "unavailable") {
    return (
      <div className="col-span-full">
        <AlertCard
          editorial
          surface="default"
          icon="ph-warning-bold"
          iconColor="error"
          title={m.default_could_not_load_stats_f3c28300()}
          description={m.default_something_went_wrong_loading_statistics_please_663f2e0b()}
        />
      </div>
    );
  }
  const copy = rankingCopy[localeKey(locale)];
  const { stats } = load.view;
  return (
    <>
      <StatCard
        surface="default"
        label={m.default_websites_scanned_bd18778d()}
        value={formatInteger(stats.total)}
        animateTo={stats.total}
        valueSize="xl"
      >
        <div className="flex flex-col gap-2">
          <Sparkline values={sparklineValues} />
          <p className="font-mono text-[10px] uppercase leading-[12px] tracking-[0.06em] text-muted">
            {copy.statsRankedCaption(formatInteger(stats.total))}
          </p>
        </div>
      </StatCard>
      <StatCard
        surface="default"
        label={m.default_avg_score_9c04e913()}
        value={String(stats.average)}
        animateTo={stats.average}
        animateSuffix="/100"
        valueSize="xl"
      >
        <GradeScaleBar />
      </StatCard>
      <StatCard
        surface="default"
        label={m.default_checkpoints_5949af76()}
        value={String(checkpointCount)}
        animateTo={checkpointCount}
        valueSize="xl"
      >
        <div className="flex flex-col gap-3">
          <CategoryWeightBar />
          <p className="text-xs leading-[1.4] text-muted">
            {m.default_across_count_weighted_categories_97560bbb({ count: categoryCount })}
          </p>
        </div>
      </StatCard>
    </>
  );
};

/** The skeletons of the statistic cards. */
export const HomeStatsSkeleton = (): ReactElement => (
  <>
    {[1, 2, 3].map((key) => (
      <Skeleton key={key} type="card" height="h-52" />
    ))}
  </>
);

const RankingSkeleton = (): ReactElement => (
  <div className="rounded-[20px] border border-border bg-base-200 p-5">
    <div className="flex items-center gap-3">
      <Skeleton type="line" width="w-7" height="h-3" className="shrink-0" />
      <Skeleton type="line" width="w-28" height="h-4" className="flex-1" />
      <Skeleton
        type="card"
        width="size-[30px]"
        height="size-[30px]"
        className="!rounded-[9px] shrink-0"
      />
    </div>
    <div className="mt-[18px] flex items-baseline gap-2">
      <Skeleton type="line" width="w-12" height="h-7" className="shrink-0" />
      <Skeleton type="line" width="w-12" height="h-3" className="shrink-0" />
      <Skeleton type="line" width="w-16" height="h-3" className="ml-auto shrink-0" />
    </div>
    <div className="mt-[18px] flex flex-col gap-2">
      {[1, 2, 3, 4].map((key) => (
        <div key={key} className="flex items-center gap-[10px]">
          <Skeleton type="line" width="w-9" height="h-2.5" className="shrink-0" />
          <Skeleton type="line" width="w-full" height="h-[5px]" className="flex-1" />
          <Skeleton type="line" width="w-6" height="h-2.5" className="shrink-0" />
        </div>
      ))}
    </div>
  </div>
);

/** The skeletons of the top rankings. */
export const HomeTopRankingsSkeleton = (): ReactElement => (
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
    {[1, 2, 3, 4, 5, 6].map((key) => (
      <RankingSkeleton key={key} />
    ))}
  </div>
);

type HomeTopRankingsProps = {
  readonly locale: string;
  readonly load: HomeLoad;
  /** The section header has its own link on the home page. */
  readonly showAllLink?: boolean | undefined;
};

const categoryShortLabels: Readonly<Record<string, string>> = {
  "access-discovery": "FIND",
  "readable-content": "READ",
  interaction: "ACT",
  "agent-interfaces": "API",
};

const bandLabel = (score: number, locale: string): string => {
  const copy = rankingCopy[localeKey(locale)];
  if (score >= 90) {
    return copy.bandAgentReady;
  }
  if (score >= 75) {
    return copy.bandReady;
  }
  if (score >= 60) {
    return copy.bandImproving;
  }
  if (score >= 40) {
    return copy.bandDeveloping;
  }
  return copy.bandNotReady;
};

const gradeBadgeClass = (band: ScoreBand | undefined): string => {
  const base =
    "flex size-[30px] shrink-0 items-center justify-center rounded-[9px] border font-display text-[15px] font-extrabold leading-none";
  if (band === "green") {
    return `${base} border-score-high/50 bg-score-high-tint text-score-high-text`;
  }
  if (band === "orange") {
    return `${base} border-score-mid/55 bg-score-mid-tint text-score-mid-text`;
  }
  if (band === "red") {
    return `${base} border-score-low/50 bg-score-low-tint text-score-low-text`;
  }
  return `${base} border-border bg-base-300 text-muted`;
};

const scoreToneClass = (band: ScoreBand | undefined): string =>
  band === "green"
    ? "text-score-high-text"
    : band === "orange"
      ? "text-score-mid-text"
      : band === "red"
        ? "text-score-low-text"
        : "text-base-content";

const HomeRankingCard = ({
  locale,
  row,
  categories,
  band,
}: {
  readonly locale: string;
  readonly row: Row;
  readonly categories: ReadonlyArray<RankingCategory>;
  readonly band: ScoreBand | undefined;
}): ReactElement => {
  const tone = scoreToneClass(band);
  return (
    <Link
      href={`/${locale}/scan/${encodeURIComponent(row.domain)}`}
      className="group block h-full rounded-[20px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      <article className="flex h-full flex-col rounded-[20px] border border-border bg-base-200 p-5 transition-shadow duration-200 group-hover:shadow-[0_18px_36px_-28px_rgba(22,24,31,0.45)]">
        <div className="flex items-center gap-3">
          <span className="w-7 shrink-0 font-mono text-xs font-medium leading-[1.4] tracking-[0.04em] text-muted">
            {`#${row.rank}`}
          </span>
          <h3 className="min-w-0 flex-1 truncate text-lg font-bold leading-[22px] text-base-content transition-colors group-hover:text-primary">
            {row.label}
          </h3>
          <span className={gradeBadgeClass(band)}>{row.grade}</span>
        </div>
        <div className="mt-[18px] flex w-full items-baseline gap-1.5">
          <span
            className={`font-display text-3xl font-extrabold leading-[90%] tracking-[-0.02em] tabular-nums ${tone}`}
          >
            {row.score}
          </span>
          <span className="font-mono text-xs leading-[14px] text-muted">/100</span>
          <span className={`ml-auto text-[13px] font-semibold leading-[1.4] ${tone}`}>
            {bandLabel(row.score, locale)}
          </span>
        </div>
        <div className="mt-[18px] flex w-full flex-col gap-2">
          {categories.map((category) => (
            <div key={category.category} className="flex flex-col items-center gap-0.5 w-full">
              <div className="flex w-full items-center gap-[10px]">
                <span className="w-9 shrink-0 font-mono text-[10px] font-medium leading-[12px] tracking-[0.06em] text-muted">
                  {categoryShortLabels[category.category] ?? category.label}
                </span>
                <div className="h-[5px] min-w-0 flex-1 rounded-full bg-base-300">
                  {category.score !== null && (
                    <div
                      className={`h-[5px] rounded-full ${categoryBarBg(category.category)}`}
                      style={{ width: `${category.score}%` }}
                    />
                  )}
                </div>
                <span className="w-8 shrink-0 text-right font-mono text-[10px] font-medium leading-[12px] text-base-content">
                  {category.score === null ? (
                    <>
                      <span aria-hidden="true">-</span>
                      <span className="sr-only">{m.default_not_applicable_71bf4fd9()}</span>
                    </>
                  ) : (
                    category.score
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      </article>
    </Link>
  );
};

/** The top six rankings, the empty state of an empty list, or the alert of a failed load. */
export const HomeTopRankings = ({
  locale,
  load,
  showAllLink = true,
}: HomeTopRankingsProps): ReactElement => {
  if (load.kind === "unavailable") {
    return (
      <AlertCard
        editorial
        surface="default"
        icon="ph-warning-bold"
        iconColor="error"
        title={m.default_could_not_load_rankings_02f9626a()}
        description={m.default_something_went_wrong_loading_the_top_18294973()}
      />
    );
  }
  const { view } = load;
  if (view.rows.length === 0) {
    return (
      <EmptyState
        editorial
        icon="ph-trophy-bold"
        title={m.default_no_rankings_yet_8b5285f9()}
        description={m.default_be_the_first_to_scan_a_3ed53de0()}
      >
        <Button variant="primary" shape="pill" href={`/${locale}/`}>
          {m.web_scan_now_1d74dd36()}
        </Button>
      </EmptyState>
    );
  }
  return (
    <>
      <ol
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        aria-label={m.default_top_rankings_b3592a39()}
      >
        {view.rows.map((row) => (
          <li key={row.domain}>
            <HomeRankingCard
              locale={locale}
              row={row}
              categories={rowCategories(row, view.categories, view.grades)}
              band={rankingBand(row.score, view.grades)}
            />
          </li>
        ))}
      </ol>
      {showAllLink && (
        <div className="text-center mt-8">
          <TextLink
            href={`/${locale}/rankings`}
            trailingIcon="ph-arrow-right-bold"
            className="min-h-6"
          >
            {m.default_view_all_rankings_6fad9464()}
          </TextLink>
        </div>
      )}
    </>
  );
};
