/** The score of a 4.0 report: the large card, and the strip in the header of a high score. */
import { getLocale, m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { GradeScale, type GradeScaleBand } from "@isagentready/ui/features/grade-scale";
import { categoryBarBg, formatInteger, type ScoreBand } from "@isagentready/ui/helpers";
import type { ReactElement } from "react";
import { dayText } from "../home/format.ts";
import { cx } from "./cx.ts";
import { snapshotPath } from "./paths.ts";
import {
  categoryDesign,
  reportGradeBand,
  stepDesign,
  type PageCategory,
  type PageReport,
} from "./report-copy.ts";
import { gradeWord } from "../grade-words.ts";
import { bandFill, bandText } from "./report-figures.ts";

/** The score that the summary shows: the headline, or one category on WebMCP Audit. */
export type Headline = {
  readonly label: string;
  readonly score: number | null;
  readonly grade: string | null;
  /** The text in place of a missing score, for example "Not measurable". */
  readonly missing: string;
  /** True when the headline is the site score, so the summary shows its categories and its gains. */
  readonly site: boolean;
};

const gradeTiles: Readonly<Record<ScoreBand, string>> = {
  green: "border-score-high bg-score-high-tint text-score-high-text",
  orange: "border-score-mid bg-score-mid-tint text-score-mid-text",
  red: "border-score-low bg-score-low-tint text-score-low-text",
};

const GradeLetter = ({
  grade,
  className,
}: {
  readonly grade: string | null;
  readonly className: string;
}): ReactElement => (
  <p
    data-result-grade=""
    className={cx(
      "flex shrink-0 items-center justify-center border-[3px] font-display font-extrabold leading-none tracking-[-0.02em]",
      className,
    )}
  >
    <span className="sr-only">{`${m.web_grade_3f78665e()} `}</span>
    {grade}
  </p>
);

const gradeBands = (report: PageReport): ReadonlyArray<GradeScaleBand> =>
  report.grade_bands.map((band) => ({
    grade: band.grade,
    min: band.min_score,
    band: reportGradeBand(band.grade) ?? "red",
  }));

const gradeBandsText = (report: PageReport): string =>
  m.web_grade_bands_bands_0c91cfcf({
    bands: report.grade_bands
      .map((band) => m.web_grade_from_min_a77405ea({ grade: band.grade, min: band.min_score }))
      .join(", "),
  });

/** The next grade with the points to go, or that the score has the highest grade. */
const NextGrade = ({
  report,
  score,
}: {
  readonly report: PageReport;
  readonly score: number;
}): ReactElement => {
  const next = report.grade_bands
    .toSorted((left, right) => left.min_score - right.min_score)
    .find((band) => band.min_score > score);
  return (
    <div
      data-next-grade=""
      className="mt-6 flex w-full flex-wrap items-center justify-between gap-2 rounded-[14px] border border-border bg-base-100 px-4 py-3.5"
    >
      <span className="flex items-center gap-2 text-[15px] font-bold leading-5 text-base-content">
        <span className="ph-trend-up-bold size-4 shrink-0 text-primary" aria-hidden="true" />
        {next === undefined
          ? m.web_highest_grade_9e62bd26()
          : m.web_next_grade_grade_at_min_1e9efdf9({ grade: next.grade, min: next.min_score })}
      </span>
      {next !== undefined && (
        <span className="shrink-0 rounded-full border border-score-high/65 bg-score-high-tint px-[9px] py-1 text-[13px] font-semibold leading-4 text-score-high-text">
          {m.web_count_point_to_go_8194f3fa({ count: next.min_score - score })}
        </span>
      )}
    </div>
  );
};

/** The place in the rankings, for example `Top 1%, rank #1 of 5,137`. */
const rankText = ({ rank, total }: NonNullable<ScanPage["position"]>): string => {
  const place = { rank: formatInteger(rank), total: formatInteger(total) };
  const percent = Math.ceil((rank / total) * 100);
  if (percent !== 1) return m.web_rank_rank_of_total_d15a8b8f(place);
  // A narrow strip breaks the line only after the comma.
  return m
    .web_top_percent_rank_rank_of_total_c247d4dd({ ...place, percent })
    .replaceAll(/(?<!,) /gu, "\u00A0");
};

/** The place in the rankings, the share of websites after it and the median score. */
const RankLine = ({
  position: { rank, total, median },
}: {
  readonly position: NonNullable<ScanPage["position"]>;
}): ReactElement => (
  <p data-rank="" className="mt-3.5 text-[13px] leading-[18px] text-muted">
    {m.web_rank_rank_of_total_ranked_above_72d8c9ae({
      rank: formatInteger(rank),
      total: formatInteger(total),
      percent: Math.floor(((total - rank) / total) * 100),
      median,
    })}
  </p>
);

type HistoryBar = {
  readonly id: string;
  readonly score: number;
  readonly grade: string | null;
  readonly day: string;
  readonly month: string;
  readonly current: boolean;
};

const shownScans = 5;

/** The last scans with a score, the oldest first. */
const historyBars = (page: ScanPage): ReadonlyArray<HistoryBar> =>
  page.history
    .flatMap((entry) => {
      const time = entry.completed_at === null ? Number.NaN : Date.parse(entry.completed_at);
      if (entry.overall_score === null || Number.isNaN(time)) return [];
      const [day = "", month = ""] = dayText(time, getLocale()).split(" ");
      return [
        {
          id: entry.id,
          score: entry.overall_score,
          grade: entry.report_grade ?? null,
          day: `${day} ${month}`,
          month,
          current: entry.id === page.scan.id,
        },
      ];
    })
    .slice(0, shownScans)
    .toReversed();

/** The change since the first bar. A scan without a report grade used another methodology. */
const historyChange = (bars: ReadonlyArray<HistoryBar>): string | null => {
  const first = bars[0];
  const last = bars.at(-1);
  if (first === undefined || last === undefined || first === last) return null;
  if (bars.some((bar) => bar.grade === null) || last.score <= first.score) return null;
  return m.web_points_since_month_88be09ea({
    points: `+${last.score - first.score}`,
    month: first.month,
  });
};

/** The last scores as bars. Each bar links to its scan. */
const ScoreHistory = ({
  page,
  locale,
}: {
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement | null => {
  const bars = historyBars(page);
  if (bars.length < 2) return null;
  const change = historyChange(bars);
  const months = new Set(bars.map((bar) => bar.month));
  return (
    <div
      data-score-history=""
      className="mt-auto flex w-full flex-col gap-3.5 border-t border-border pt-[22px]"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold leading-[18px] text-base-content">
          {m.web_score_history_last_count_scans_968d1e15({ count: bars.length })}
        </p>
        {change !== null && (
          <span className="text-[13px] font-semibold leading-4 text-score-high-text">{change}</span>
        )}
      </div>
      <ol className="flex h-[104px] w-full items-end gap-2.5">
        {bars.map((bar) => (
          <li key={bar.id} className="min-w-0 flex-1 basis-0">
            <a
              href={snapshotPath(locale, page.domain, bar.id)}
              aria-current={bar.current ? "page" : undefined}
              className="flex flex-col items-center gap-1.5 rounded-[6px] focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              <span
                className={cx(
                  "font-mono text-[11px] leading-[14px]",
                  bar.current ? "font-semibold text-base-content" : "text-muted",
                )}
              >
                {bar.score}
              </span>
              <span
                className={cx(
                  "w-full shrink-0 rounded-[6px]",
                  bar.current
                    ? bandFill[reportGradeBand(bar.grade) ?? "red"]
                    : "bg-base-content/10",
                )}
                style={{ height: `${Math.max(Math.round(bar.score * 0.64), 2)}px` }}
                aria-hidden="true"
              />
              <span className="font-mono text-[10px] uppercase leading-3 tracking-[0.02em] whitespace-nowrap text-muted">
                {months.size === bars.length ? bar.month : bar.day}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** The score, the grade, the grade scale, the next grade and the last scores. */
export const ScoreCard = ({
  report,
  headline,
  score,
  page,
  locale,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly score: number;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => {
  const band = reportGradeBand(headline.grade) ?? "red";
  const word = gradeWord(headline.grade);
  return (
    <div
      data-result-score=""
      className="flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 px-5 pt-5 pb-5 sm:rounded-[24px] sm:px-[30px] sm:pt-7 sm:pb-[26px]"
    >
      {!headline.site && (
        <p className="text-sm font-semibold leading-[18px] text-muted">{headline.label}</p>
      )}
      <div className="flex w-full items-end justify-between gap-4 sm:mt-[26px]">
        <p className="flex items-end gap-1.5">
          {headline.site && <span className="sr-only">{`${headline.label} `}</span>}
          <span className="font-display text-[104px] font-extrabold leading-[78%] tracking-[-0.055em] text-base-content tabular-nums sm:text-[168px]">
            {score}
          </span>
          <span className="font-mono text-lg font-medium leading-[22px] text-muted sm:mb-1.5">
            /100
          </span>
        </p>
        <div className="flex flex-col items-center gap-2.5">
          <GradeLetter
            grade={headline.grade}
            className={cx(
              "size-16 rounded-[18px] text-[40px] sm:size-[88px] sm:rounded-[22px] sm:text-[56px]",
              gradeTiles[band],
            )}
          />
          {word !== null && (
            <span className={cx("text-sm font-bold leading-[18px]", bandText[band])}>{word}</span>
          )}
        </div>
      </div>
      <GradeScale
        className="mt-[34px] w-full"
        bands={gradeBands(report)}
        score={score}
        label={gradeBandsText(report)}
      />
      <NextGrade report={report} score={score} />
      {headline.site && page.position !== undefined && <RankLine position={page.position} />}
      <div className="h-[26px] shrink-0" />
      <ScoreHistory page={page} locale={locale} />
    </div>
  );
};

const stepOfCategory = (report: PageReport, category: PageCategory): string => {
  if (category.id === "agent_interfaces") return "API";
  const step = report.journey.find((item) => item.categories.includes(category.id));
  return step === undefined ? category.label : stepDesign[step.step].label();
};

/** The score of one category as a short bar with the name of its step. */
const StripBar = ({
  report,
  category,
}: {
  readonly report: PageReport;
  readonly category: PageCategory;
}): ReactElement => {
  const score = category.state === "scored" ? category.percentage : null;
  return (
    <li
      data-strip-category={category.id}
      className={cx("flex min-w-0 flex-col gap-1.5 lg:w-[92px]", score === null && "opacity-60")}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] uppercase leading-3 tracking-[0.08em] text-muted lg:font-medium">
          <span className="sr-only">{`${category.label} `}</span>
          <span aria-hidden="true">{stepOfCategory(report, category)}</span>
        </span>
        <span className="font-mono text-[11px] font-semibold uppercase leading-[14px] text-base-content">
          {score ??
            (category.state === "unavailable"
              ? m.default_unavailable_71d96937()
              : m.default_n_a_2a62c25b())}
        </span>
      </span>
      <span
        className={cx(
          "flex h-[5px] w-full shrink-0 rounded-full",
          score === null ? "border border-dashed border-[var(--field-border)]" : "bg-base-300",
        )}
        aria-hidden="true"
      >
        {score !== null && (
          <span
            className={cx("h-full rounded-full", categoryBarBg(categoryDesign(category.id).tone))}
            style={{ width: `${score}%` }}
          />
        )}
      </span>
    </li>
  );
};

/** The score, the grade and the category scores in one row of the header. */
export const ScoreStrip = ({
  report,
  headline,
  score,
  position,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly score: number;
  readonly position: ScanPage["position"];
}): ReactElement => {
  const band = reportGradeBand(headline.grade) ?? "red";
  const word = gradeWord(headline.grade);
  return (
    <div
      data-result-score=""
      className="flex w-full flex-col gap-[18px] rounded-[20px] border border-border bg-base-200 p-5 max-lg:rounded-b-none max-lg:border-b-0 lg:flex-row lg:items-center lg:gap-5 lg:rounded-[22px] lg:px-7 lg:py-[22px]"
    >
      <div className="flex flex-wrap items-center gap-3.5 lg:flex-nowrap lg:gap-5">
        <p className="flex items-end gap-1">
          <span className="sr-only">{`${headline.label} `}</span>
          <span className="font-display text-[64px] font-extrabold leading-[84%] tracking-[-0.05em] text-base-content tabular-nums lg:text-[88px]">
            {score}
          </span>
          <span className="font-mono text-[13px] font-medium leading-[18px] text-muted lg:text-sm">
            /100
          </span>
        </p>
        <GradeLetter
          grade={headline.grade}
          className={cx(
            "size-[52px] rounded-[14px] text-[30px] lg:size-[60px] lg:rounded-[16px] lg:text-[36px]",
            "border-score-high bg-score-high text-[#06231c]",
          )}
        />
        <div className="flex min-w-0 flex-col gap-1">
          {word !== null && (
            <span className={cx("text-[17px] font-bold leading-[22px] lg:text-lg", bandText[band])}>
              {word}
            </span>
          )}
          {headline.site && position !== undefined && (
            <span
              data-rank=""
              className="font-mono text-[10px] font-medium uppercase leading-[14px] tracking-[0.06em] text-muted lg:text-[11px]"
            >
              {rankText(position)}
            </span>
          )}
          {!headline.site && (
            <span className="text-[13px] leading-[18px] text-muted">{headline.label}</span>
          )}
        </div>
      </div>
      {headline.site && (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-3.5 lg:ml-auto lg:flex lg:items-center lg:gap-4">
          {report.categories.map((category) => (
            <StripBar key={category.id} report={report} category={category} />
          ))}
        </ul>
      )}
    </div>
  );
};
