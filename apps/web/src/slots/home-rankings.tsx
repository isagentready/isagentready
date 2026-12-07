/**
 * The live sections of the home page: the scan statistics and the top rankings. Owner: rankings
 * and compare. A port of the `@stats` and `@top_rankings` parts of `home_live.html.heex`.
 *
 * Phoenix loads both with `assign_async`, so its first HTML shows the loading skeletons. The
 * Worker renders the values on the server, because crawlers, agents and pages without
 * JavaScript read the server HTML. The skeletons show only while a client navigation loads.
 */
import { m } from "@isagentready/i18n";
import { Skeleton } from "@isagentready/ui/atoms/skeleton";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { RankingRow } from "@isagentready/ui/features/ranking-row";
import { formatInteger } from "@isagentready/ui/helpers";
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

type HomeStatsProps = {
  readonly locale: string;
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
}: HomeStatsProps): ReactElement =>
  load.kind === "unavailable" ? (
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
  ) : (
    <>
      <StatCard
        surface="default"
        label={m.default_websites_scanned_bd18778d()}
        value={formatInteger(load.view.stats.total)}
        animateTo={load.view.stats.total}
        icon="ph-globe-bold"
      />
      <StatCard
        surface="default"
        label={m.default_avg_score_9c04e913()}
        value={String(load.view.stats.average)}
        animateTo={load.view.stats.average}
        animateSuffix="/100"
        icon="ph-chart-line-up-bold"
      />
      <StatCard
        surface="default"
        label={m.default_checkpoints_5949af76()}
        value={String(checkpointCount)}
        animateTo={checkpointCount}
        icon="ph-list-checks-bold"
        variant="muted"
        secondaryText={m.default_across_count_weighted_categories_97560bbb({
          count: categoryCount,
        })}
      />
    </>
  );

/** The skeletons of the statistic cards. */
export const HomeStatsSkeleton = (): ReactElement => (
  <>
    {[1, 2, 3].map((key) => (
      <Skeleton key={key} type="card" height="h-36" />
    ))}
  </>
);

const RankingSkeleton = (): ReactElement => (
  <Card variant="default" surface="default" size="sm">
    <div className="flex items-center gap-3">
      <Skeleton type="card" width="size-7" height="size-7" className="!rounded-lg shrink-0" />
      <Skeleton type="circle" width="size-8" className="shrink-0" />
      <Skeleton type="line" width="w-24" height="h-3.5" className="flex-1" />
      <Skeleton type="score" width="w-10" height="h-10" className="shrink-0 !rounded-full" />
    </div>
    <div className="mt-3 grid grid-cols-4 gap-1">
      {[1, 2, 3, 4].map((key) => (
        <div key={key} className="flex flex-col items-center gap-0.5">
          <Skeleton type="line" width="w-full" height="h-1" />
          <Skeleton type="line" width="w-4" height="h-2" />
        </div>
      ))}
    </div>
  </Card>
);

/** The skeletons of the top rankings. */
export const HomeTopRankingsSkeleton = (): ReactElement => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
    {[1, 2, 3, 4, 5, 6].map((key) => (
      <RankingSkeleton key={key} />
    ))}
  </div>
);

type HomeTopRankingsProps = { readonly locale: string; readonly load: HomeLoad };

/** The top six rankings, the empty state of an empty list, or the alert of a failed load. */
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
        className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2"
        aria-label={m.default_top_rankings_b3592a39()}
      >
        {view.rows.map((row) => (
          <li key={row.domain}>
            <RankingRow
              surface="default"
              size="compact"
              rank={row.rank}
              domain={row.label}
              score={row.score}
              grade={row.grade}
              band={rankingBand(row.score, view.grades)}
              categories={rowCategories(row, view.categories, view.grades)}
              href={`/${locale}/scan/${encodeURIComponent(row.domain)}`}
            />
          </li>
        ))}
      </ol>
      <div className="text-center mt-8">
        <TextLink
          href={`/${locale}/rankings`}
          trailingIcon="ph-arrow-right-bold"
          className="min-h-6"
        >
          {m.default_view_all_rankings_6fad9464()}
        </TextLink>
      </div>
    </>
  );
};
