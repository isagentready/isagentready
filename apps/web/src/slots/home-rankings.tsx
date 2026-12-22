/**
 * The live sections of the home page: the scan statistics and the top rankings. Owner: rankings
 * and compare. A port of the `@stats` and `@top_rankings` parts of `home_live.html.heex`.
 *
 * Phoenix loads both with `assign_async`, so its first HTML shows the loading skeletons. The
 * Worker renders the values on the server, because crawlers, agents and pages without
 * JavaScript read the server HTML. The skeletons show only while a client navigation loads.
 */
import { m } from "@isagentready/i18n";
import type { HomeActivity, Row } from "@isagentready/rankings-page/model";
import { GradeTile } from "@isagentready/ui/atoms/grade-tile";
import { Skeleton } from "@isagentready/ui/atoms/skeleton";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import type { RankingCategory } from "@isagentready/ui/features/ranking-row";
import { categoryBarBg, formatInteger, scoreBand } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import { Suspense, use, type ReactElement, type ReactNode } from "react";
import { scoreTones } from "../pages/home/format.ts";
import { gradeFills, rowCategories } from "../pages/ranking-colors.ts";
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

/** The growth of the scanned websites. One value has no line. */
const GrowthLine = ({
  values,
}: {
  readonly values: ReadonlyArray<number>;
}): ReactElement | null => {
  const first = values[0];
  const last = values.at(-1);
  if (first === undefined || last === undefined || values.length < 2) {
    return null;
  }
  const range = last - first || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 300;
      const y = 32 - ((value - first) / range) * 30.7;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox="0 0 300 40"
      preserveAspectRatio="none"
      className="mt-[18px] h-10 w-full overflow-visible text-primary"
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

type BarSegment = { readonly key: string; readonly share: number; readonly tone: string };

const SegmentBar = ({
  segments,
  children,
}: {
  readonly segments: ReadonlyArray<BarSegment>;
  readonly children: ReactNode;
}): ReactElement => (
  <>
    <div className="mt-[26px] flex gap-[3px]" aria-hidden="true">
      {segments.map(({ key, share, tone }) => (
        <span
          key={key}
          className={`h-2 basis-0 rounded-[2px] ${tone}`}
          style={{ flexGrow: share }}
        />
      ))}
    </div>
    <div className="mt-1.5 flex justify-between gap-1 font-mono text-[10px] leading-3 text-muted">
      {children}
    </div>
  </>
);

const GradeDistribution = ({ distribution }: Pick<HomeActivity, "distribution">): ReactElement => (
  <SegmentBar
    segments={distribution.map(({ grade, websites }) => ({
      key: grade,
      share: websites,
      tone: gradeFills[grade] ?? "bg-base-300",
    }))}
  >
    <span>F</span>
    <span>A</span>
  </SegmentBar>
);

const weights: ReadonlyArray<BarSegment> = [
  { key: "FIND", share: 35, tone: "bg-cat-discovery" },
  { key: "READ", share: 35, tone: "bg-cat-semantics" },
  { key: "ACT", share: 15, tone: "bg-cat-interaction" },
  { key: "API", share: 15, tone: "bg-cat-protocols" },
];

const CategoryWeights = (): ReactElement => (
  <SegmentBar segments={weights}>
    {weights.map(({ key, share }) => (
      <span key={key} className="tracking-[0.04em]">
        {`${key} ${share}`}
      </span>
    ))}
  </SegmentBar>
);

/**
 * One statistic. On a phone it is a cell of one compact bar: the value, then a short label. From
 * the medium breakpoint it is a card with a chart.
 */
const HomeStat = ({
  label,
  shortLabel,
  meta,
  value,
  suffix,
  children,
}: {
  readonly label: string;
  readonly shortLabel: string;
  readonly meta?: string | undefined;
  readonly value: string;
  readonly suffix?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex min-w-0 flex-col gap-1 border-border px-3.5 py-4 not-first:border-l md:gap-0 md:rounded-[20px] md:border md:bg-base-200 md:px-[26px] md:py-6">
    <div className="order-2 flex items-center justify-between gap-2 md:order-none">
      <p className="font-mono text-[10px] uppercase leading-[14px] tracking-[0.06em] text-muted md:text-[11px] md:font-medium md:tracking-[0.08em] md:text-base-content">
        <span className="md:hidden">{shortLabel}</span>
        <span className="max-md:hidden">{label}</span>
      </p>
      {meta !== undefined && (
        <span className="font-mono text-[10px] uppercase leading-3 tracking-[0.06em] text-muted max-md:hidden">
          {meta}
        </span>
      )}
    </div>
    <p className="flex items-baseline gap-1.5 md:mt-7">
      <span
        data-home-stat=""
        className="font-display text-[28px] font-extrabold leading-[30px] tracking-[-0.03em] text-base-content md:text-[48px] md:leading-[0.9] md:tracking-[-0.04em] lg:text-[72px]"
      >
        {value}
      </span>
      {suffix !== undefined && (
        <span className="text-[20px] font-medium leading-6 text-muted max-md:hidden">{suffix}</span>
      )}
    </p>
    <div className="max-md:hidden">{children}</div>
  </div>
);

type HomeStatsProps = {
  readonly load: HomeLoad;
  /** The number of registered checkpoints and categories of the current methodology. */
  readonly checkpointCount: number;
  readonly categoryCount: number;
};

/** The three statistic cards, or the alert of a failed load. */
export const HomeStatsSection = ({
  load,
  checkpointCount,
  categoryCount,
}: HomeStatsProps): ReactElement => {
  if (load.kind === "unavailable") {
    return (
      <AlertCard
        editorial
        headingLevel="h2"
        surface="default"
        icon="ph-warning-bold"
        iconColor="error"
        title={m.default_could_not_load_stats_f3c28300()}
        description={m.default_something_went_wrong_loading_statistics_please_663f2e0b()}
      />
    );
  }
  const { stats, activity } = load.view;
  return (
    <div className="grid grid-cols-3 rounded-[16px] border border-border bg-base-200 md:gap-5 md:rounded-none md:border-0 md:bg-transparent">
      <HomeStat
        label={m.web_websites_scanned_69eb5e0d()}
        shortLabel={m.web_scanned_510fbf45()}
        value={formatInteger(activity?.scanned ?? stats.total)}
      >
        <GrowthLine values={activity?.growth ?? []} />
        <p className="mt-2 font-mono text-[10px] uppercase leading-3 tracking-[0.06em] text-muted">
          {m.web_count_in_the_public_rankings_1678dcfb({ count: formatInteger(stats.total) })}
        </p>
      </HomeStat>
      <HomeStat
        label={m.web_average_score_510006b0()}
        shortLabel={m.web_avg_score_ed338133()}
        meta={
          activity === undefined || stats.total === 0
            ? undefined
            : m.web_grade_grade_8a4e1938({ grade: activity.averageGrade })
        }
        value={String(stats.average)}
        suffix="/100"
      >
        {activity !== undefined && <GradeDistribution distribution={activity.distribution} />}
      </HomeStat>
      <HomeStat
        label={m.web_checkpoints_7542a476()}
        shortLabel={m.web_checkpoints_7542a476()}
        meta={m.web_count_categories_95257f03({ count: categoryCount })}
        value={String(checkpointCount)}
      >
        <CategoryWeights />
      </HomeStat>
    </div>
  );
};

/** The skeletons of the statistic cards. */
export const HomeStatsSkeleton = (): ReactElement => (
  <div className="grid grid-cols-3 gap-5">
    {[1, 2, 3].map((key) => (
      <Skeleton key={key} type="card" height="h-20 md:h-[232px]" />
    ))}
  </div>
);

const rankingGrid = "grid grid-cols-1 border-t border-border md:gap-4 md:border-t-0";
const rankingColumns = "md:grid-cols-2 lg:grid-cols-3";

/** The skeletons of the top rankings. */
export const HomeTopRankingsSkeleton = (): ReactElement => (
  <div className={`${rankingGrid} ${rankingColumns}`}>
    {[1, 2, 3, 4, 5, 6].map((key) => (
      <Skeleton key={key} type="card" height="h-[52px] md:h-56" />
    ))}
  </div>
);

type HomeTopRankingsProps = {
  readonly locale: string;
  readonly load: HomeLoad;
};

const categoryShortLabels: Readonly<Record<string, string>> = {
  "access-discovery": "FIND",
  "readable-content": "READ",
  interaction: "ACT",
  "agent-interfaces": "API",
};

const bands: ReadonlyArray<readonly [minimum: number, label: () => string]> = [
  [90, m.web_agent_ready_5a428846],
  [75, m.web_strong_c70de34c],
  [60, m.web_developing_9c26a914],
  [40, m.web_emerging_262e902d],
  [0, m.web_at_risk_7086c6d9],
];

const bandLabel = (score: number): string =>
  (bands.find(([minimum]) => score >= minimum)?.[1] ?? m.web_at_risk_7086c6d9)();

const CategoryBar = ({ category }: { readonly category: RankingCategory }): ReactElement => (
  <li className="flex items-center gap-2.5 font-mono text-[10px] font-medium leading-3">
    <span className="w-9 shrink-0 tracking-[0.06em] text-muted">
      {categoryShortLabels[category.category] ?? category.label}
    </span>
    <span className="h-[5px] min-w-0 flex-1 rounded-full bg-base-300">
      {category.score !== null && (
        <span
          className={`block h-[5px] rounded-full ${categoryBarBg(category.category)}`}
          style={{ width: `${category.score}%` }}
        />
      )}
    </span>
    <span className="w-7 shrink-0 text-right text-base-content">
      {category.score ?? (
        <>
          <span aria-hidden="true">-</span>
          <span className="sr-only">{m.default_not_applicable_71bf4fd9()}</span>
        </>
      )}
    </span>
  </li>
);

/** A list row on a phone. From the medium breakpoint, a card with the category scores. */
const HomeRanking = ({
  locale,
  row,
  categories,
}: {
  readonly locale: string;
  readonly row: Row;
  readonly categories: ReadonlyArray<RankingCategory>;
}): ReactElement => {
  const tone = scoreTones[scoreBand(row.score)];
  return (
    <Link
      href={`/${locale}/scan/${encodeURIComponent(row.domain)}`}
      className="group grid h-full grid-cols-[24px_minmax(0,1fr)_auto_26px] items-center gap-x-3 border-b border-border py-[13px] transition-shadow duration-200 hover:md:shadow-[0_18px_36px_-28px_rgba(22,24,31,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:grid-cols-[28px_minmax(0,1fr)_30px] md:content-start md:gap-x-2 md:rounded-[18px] md:border md:bg-base-200 md:px-[22px] md:pb-[22px] md:pt-5"
    >
      <span className="font-mono text-xs leading-4 text-muted md:font-medium md:tracking-[0.04em]">
        {`#${row.rank}`}
      </span>
      <h3 className="truncate text-base font-semibold leading-[22px] text-base-content transition-colors group-hover:text-primary md:text-lg md:font-bold">
        {row.label}
      </h3>
      <p className="flex items-baseline md:order-1 md:gap-1 md:col-span-3 md:mt-[18px]">
        <span
          className={`font-display text-[20px] font-extrabold leading-6 md:text-[48px] md:leading-[0.9] md:tracking-[-0.03em] md:text-base-content ${tone}`}
        >
          {row.score}
        </span>
        <span className="font-mono text-xs leading-[14px] text-muted max-md:font-display max-md:font-bold max-md:leading-4">
          /100
        </span>
        <span className={`ml-auto text-[13px] font-semibold leading-4 max-md:hidden ${tone}`}>
          {bandLabel(row.score)}
        </span>
      </p>
      <GradeTile
        grade={row.grade}
        className="max-md:size-[26px] max-md:rounded-[7px] max-md:text-[13px]"
      />
      <ul className="col-span-full mt-[18px] flex flex-col gap-2 max-md:hidden md:order-2">
        {categories.map((category) => (
          <CategoryBar key={category.category} category={category} />
        ))}
      </ul>
    </Link>
  );
};

/** The top six rankings (three on a phone), the empty state of an empty list, or the alert of a failed load. */
export const HomeTopRankings = ({ locale, load }: HomeTopRankingsProps): ReactElement => {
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
        className={`${rankingGrid} ${rankingColumns}`}
        aria-label={m.default_top_rankings_b3592a39()}
      >
        {view.rows.map((row) => (
          <li key={row.domain} className="max-md:nth-[n+4]:hidden">
            <HomeRanking
              locale={locale}
              row={row}
              categories={rowCategories(row, view.categories, view.grades)}
            />
          </li>
        ))}
      </ol>
      <TextLink
        href={`/${locale}/rankings`}
        trailingIcon="ph-arrow-right-bold"
        className="mt-3 min-h-11 text-primary md:hidden"
      >
        {m.web_full_rankings_3a01188d()}
      </TextLink>
    </>
  );
};
