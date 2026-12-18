/** The latest public results in the hero of the home page, and the time of the last one. */
import { m, type Locale } from "@isagentready/i18n";
import type { HomeActivity, LatestScan } from "@isagentready/rankings-page/model";
import { GradeTile } from "@isagentready/ui/atoms/grade-tile";
import { Skeleton } from "@isagentready/ui/atoms/skeleton";
import { scoreBand } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";
import type { HomeLoad } from "../../server/rankings-request.ts";
import { dayText, elapsed, scoreTones, timeText } from "./format.ts";

const agoText = (completedAt: number, now: number): string => {
  const { unit, count } = elapsed(now - completedAt);
  return {
    second: m.web_count_s_ago_9e46e0bb,
    minute: m.web_count_m_ago_6e9479e1,
    hour: m.web_count_h_ago_11615b3a,
    day: m.web_count_d_ago_59f70d56,
  }[unit]({ count });
};

const Panel = ({
  label,
  children,
}: {
  readonly label?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <aside
    aria-label={label}
    className="rounded-[20px] border border-border bg-base-200/90 px-[22px] pb-2.5 pt-5 shadow-[0_24px_48px_-28px_rgba(22,24,31,0.16)]"
  >
    {children}
  </aside>
);

export const LatestScansSkeleton = (): ReactElement => (
  <Panel>
    <Skeleton type="line" width="w-24" height="h-5" className="mb-1.5" />
    {[1, 2, 3, 4].map((key) => (
      <div key={key} className="flex items-center gap-3 py-3">
        <Skeleton type="card" width="size-[30px]" height="size-[30px]" className="!rounded-[9px]" />
        <Skeleton type="line" width="w-full" height="h-8" className="flex-1" />
      </div>
    ))}
  </Panel>
);

const ScanResult = ({ result }: Pick<LatestScan, "result">): ReactElement =>
  result === null ? (
    <span className="font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.06em] text-muted">
      {m.web_not_measurable_bd6f7669()}
    </span>
  ) : (
    <span className="flex shrink-0 items-baseline gap-[3px]">
      <span
        className={`font-display text-lg font-extrabold leading-none ${scoreTones[scoreBand(result.score)]}`}
      >
        {result.score}
      </span>
      <span className="font-mono text-[10px] leading-3 text-muted">/100</span>
    </span>
  );

/** The last four public results. An older API Worker sends none: the card then has no list. */
export const LatestScansCard = ({
  locale,
  load,
}: {
  readonly locale: Locale;
  readonly load: HomeLoad;
}): ReactElement => {
  const latest = load.kind === "view" ? (load.view.activity?.latest ?? []) : [];
  const now = load.kind === "view" ? load.loadedAt : 0;
  return (
    <Panel label={m.web_latest_scans_9b1123fe()}>
      <h2 className="pb-1.5 text-[15px] font-semibold leading-5 text-base-content">
        {m.web_latest_scans_9b1123fe()}
      </h2>
      {latest.length === 0 ? (
        <p className="pb-3 text-sm leading-[1.5] text-muted">
          {m.web_scans_will_appear_here_as_they_93c10995()}
        </p>
      ) : (
        <ul className="flex flex-col">
          {latest.map((scan) => (
            <li key={scan.domain} className="border-b border-border last:border-b-0">
              <Link
                href={`/${locale}/scan/${encodeURIComponent(scan.domain)}`}
                className="group flex items-center gap-3 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <GradeTile grade={scan.result?.grade ?? null} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-semibold leading-[18px] text-base-content transition-colors group-hover:text-primary">
                    {scan.label}
                  </span>
                  <time
                    dateTime={new Date(scan.completedAt).toISOString()}
                    className="font-mono text-[10px] leading-3 tracking-[0.04em] text-muted"
                  >
                    {agoText(scan.completedAt, now)}
                  </time>
                </span>
                <ScanResult result={scan.result} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
};

/** The time of the last public result: the statistics include it. */
export const UpdatedAt = ({
  locale,
  activity,
}: {
  readonly locale: Locale;
  readonly activity: HomeActivity | undefined;
}): ReactElement | null => {
  const last = activity?.latest[0];
  return last === undefined ? null : (
    <p className="hidden text-right text-sm leading-5 text-muted sm:block">
      {m.web_updated_date_at_time_utc_78d748f0({
        date: dayText(last.completedAt, locale),
        time: timeText(last.completedAt),
      })}
    </p>
  );
};
