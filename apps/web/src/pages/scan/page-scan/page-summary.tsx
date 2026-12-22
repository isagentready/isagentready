/** The summary of a page report: the results per step of the agent, the first fixes and the site. */
import { m } from "@isagentready/i18n";
import type { PageReportView, PageScanView } from "@isagentready/scan-page/page-scan";
import { TopFixList } from "@isagentready/ui/features/next-fix-card";
import type { ScoreBand } from "@isagentready/ui/helpers";
import type { ReactElement } from "react";
import { cx } from "../cx.ts";
import { latestPath } from "../paths.ts";
import {
  reportGradeBand,
  stepDesign,
  type PageCategory,
  type PageCheckpoint,
} from "../report-copy.ts";
import { bandFill, bandText, countResults, resultTexts, scanMoment } from "../report-figures.ts";
import { outlinePill } from "../report-header.tsx";
import { fixEstimate, topFixes } from "../report-summary.tsx";
import { StartScanForm } from "../rescan-form.tsx";

const card =
  "flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 px-5 py-5 sm:rounded-[24px] sm:px-[30px] sm:py-7";

type Counted = "pass" | "partial" | "fail";

const counted: ReadonlyArray<Counted> = ["pass", "partial", "fail"];

const segmentFill: Readonly<Record<Counted, string>> = {
  pass: bandFill.green,
  partial: bandFill.orange,
  fail: bandFill.red,
};

const isCounted = (status: PageCheckpoint["status"]): status is Counted =>
  status === "pass" || status === "partial" || status === "fail";

/** The results that count. A category that does not apply or is not measured has none. */
const countedCheckpoints = (
  categories: PageReportView["categories"],
): ReadonlyArray<PageCheckpoint> =>
  categories
    .filter(({ state }) => state === "scored")
    .flatMap(({ checkpoints }) => checkpoints.filter(({ status }) => isCounted(status)));

/** One step of the agent: its category, one segment for each check, and the open results. */
const StepRow = ({
  category,
  step,
  onFollow,
}: {
  readonly category: PageCategory;
  readonly step: string;
  readonly onFollow: (href: string) => boolean;
}): ReactElement => {
  const counts = countResults(countedCheckpoints([category]));
  const segments = counted.flatMap((status) =>
    Array.from({ length: counts[status] }, (_, index) => ({ status, key: `${status}-${index}` })),
  );
  const open = resultTexts(counts, ["fail", "partial"]);
  const href = `#cat-${category.id}`;
  return (
    <li className="flex flex-1 flex-col justify-center border-t border-border">
      <a
        href={href}
        onClick={(event) => {
          if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
            if (onFollow(href)) event.preventDefault();
          }
        }}
        className="group/step flex flex-col gap-2.5 rounded-lg py-4 focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <span className="flex items-baseline justify-between gap-4">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
            <span className="font-display text-[22px] font-extrabold leading-7 tracking-[-0.02em] text-base-content group-hover/step:underline">
              {step}
            </span>
            <span className="text-[13px] leading-[18px] text-muted">{category.label}</span>
          </span>
          <span className="shrink-0 text-right text-[13px] font-semibold leading-[18px] text-base-content">
            {open.length > 0
              ? open.join(", ")
              : segments.length > 0
                ? m.web_all_checks_passed_65533d2d()
                : category.state === "not_applicable"
                  ? m.default_not_applicable_71bf4fd9()
                  : m.rendering_not_measured_0f06cd50()}
          </span>
        </span>
        {segments.length > 0 && (
          <span className="flex h-2 w-full gap-1" aria-hidden="true">
            {segments.map(({ key, status }) => (
              <span key={key} className={cx("h-full flex-1 rounded-full", segmentFill[status])} />
            ))}
          </span>
        )}
      </a>
    </li>
  );
};

type Band = NonNullable<PageReportView["score_bands"]>[number]["band"];

const bandDesign: Readonly<
  Record<Band, { readonly color: ScoreBand; readonly label: () => string }>
> = {
  good: { color: "green", label: m.web_good_60fabaa2 },
  fair: { color: "orange", label: m.web_fair_2c963ad1 },
  poor: { color: "red", label: m.web_poor_f8eef2df },
};

/** The page score with its band and without a letter: only a site gets a letter. */
const PageScore = ({
  score,
  bands,
}: {
  readonly score: number;
  readonly bands: NonNullable<PageReportView["score_bands"]>;
}): ReactElement => {
  const band = bands
    .toSorted((left, right) => right.min_score - left.min_score)
    .find(({ min_score }) => score >= min_score)?.band;
  const design = band === undefined ? null : bandDesign[band];
  return (
    <div data-page-score="" className="flex items-end justify-between gap-4">
      <p className="flex items-end gap-1.5">
        <span className="sr-only">{`${m.web_page_score_4f5767ea()} `}</span>
        <span className="font-display text-[104px] font-extrabold leading-[78%] tracking-[-0.055em] text-base-content tabular-nums sm:text-[136px]">
          {score}
        </span>
        <span className="font-mono text-lg font-medium leading-[22px] text-muted">/100</span>
      </p>
      {design !== null && (
        <span className={cx("text-xl font-bold leading-6", bandText[design.color])}>
          {design.label()}
        </span>
      )}
    </div>
  );
};

/** The results with their colour, so the segments of the steps need no other key. */
const ResultKey = ({ report }: { readonly report: PageReportView }): ReactElement => {
  const counts = countResults(countedCheckpoints(report.categories));
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
      {counted
        .filter((status) => counts[status] > 0)
        .map((status) => (
          <li
            key={status}
            className="flex items-center gap-2 text-[13px] leading-[18px] text-muted"
          >
            <span
              className={cx("size-2.5 shrink-0 rounded-full", segmentFill[status])}
              aria-hidden="true"
            />
            {resultTexts(counts, [status])}
          </li>
        ))}
    </ul>
  );
};

/** The number of checks that pass, while the page has no public score. */
const PassCount = ({ report }: { readonly report: PageReportView }): ReactElement => {
  const checkpoints = countedCheckpoints(report.categories);
  return (
    <p data-pass-count="" className="flex flex-wrap items-end gap-x-3 gap-y-2">
      <span className="font-display text-[88px] font-extrabold leading-[78%] tracking-[-0.055em] text-base-content tabular-nums sm:text-[120px]">
        {checkpoints.filter(({ status }) => status === "pass").length}
      </span>
      <span className="max-w-[160px] text-lg font-bold leading-6 text-base-content">
        {m.web_of_count_check_passes_696dd9e9({ count: checkpoints.length })}
      </span>
    </p>
  );
};

const ResultCard = ({
  report,
  onFollow,
}: {
  readonly report: PageReportView;
  readonly onFollow: (href: string) => boolean;
}): ReactElement => (
  <div data-page-result="" className={card}>
    <div className="flex flex-col gap-7 pb-6 sm:pt-4">
      {report.page_score !== null && report.score_bands !== null ? (
        <PageScore score={report.page_score} bands={report.score_bands} />
      ) : (
        <PassCount report={report} />
      )}
      <ResultKey report={report} />
    </div>
    <ul className="flex flex-1 flex-col">
      {report.journey.flatMap((step) =>
        report.categories
          .filter((category) => step.categories.includes(category.id))
          .map((category) => (
            <StepRow
              key={category.id}
              category={category}
              step={stepDesign[step.step].label()}
              onFollow={onFollow}
            />
          )),
      )}
    </ul>
  </div>
);

const gradeTiles: Readonly<Record<ScoreBand, string>> = {
  green: "border-score-high bg-score-high-tint text-score-high-text",
  orange: "border-score-mid bg-score-mid-tint text-score-mid-text",
  red: "border-score-low bg-score-low-tint text-score-low-text",
};

type Site = NonNullable<PageReportView["site"]>;

/** The grade and the score of the newest site scan. */
const SiteGrade = ({ site }: { readonly site: Site }): ReactElement | null =>
  site.overall_score === null || site.letter_grade === null ? null : (
    <p className="flex shrink-0 items-center gap-3">
      <span
        className={cx(
          "flex size-[52px] items-center justify-center rounded-[14px] border-2 font-display text-[30px] font-extrabold leading-none",
          gradeTiles[reportGradeBand(site.letter_grade) ?? "red"],
        )}
      >
        <span className="sr-only">{`${m.web_grade_3f78665e()} `}</span>
        {site.letter_grade}
      </span>
      <span className="font-display text-[34px] font-extrabold leading-none tracking-[-0.03em] text-base-content tabular-nums">
        {site.overall_score}
        <span className="ml-1 font-mono text-[13px] font-medium tracking-normal text-muted">
          /100
        </span>
      </span>
    </p>
  );

const siteLine = (site: Site): string => {
  const moment = scanMoment(site.scanned_at);
  return [
    moment === null
      ? site.url
      : m.web_url_scanned_date_b6cefcb8({ url: site.url, date: moment.day }),
    ...(site.other_scheme ? [m.web_the_site_scan_used_another_scheme_c44a94d1()] : []),
  ].join(" ");
};

/** The newest result of the whole site. It is context: no part of it changes the page result. */
export const SiteCard = ({
  page,
  site,
  locale,
}: {
  readonly page: Pick<PageScanView, "domain">;
  readonly site: Site | null;
  readonly locale: string;
}): ReactElement => (
  <section
    data-site-card={site === null ? "none" : "scanned"}
    aria-labelledby="site-card-heading"
    className="flex min-w-0 flex-col gap-5 rounded-[20px] border border-border bg-base-200 p-5 sm:rounded-[24px] sm:px-[30px] sm:py-6 lg:flex-row lg:items-center lg:gap-8"
  >
    {site !== null && <SiteGrade site={site} />}
    <div className="min-w-0 flex-1">
      <h2
        id="site-card-heading"
        className="font-display text-[22px] font-extrabold leading-[115%] tracking-[-0.015em] text-base-content"
      >
        {site === null ? m.web_no_site_scan_yet_da64bb9e() : m.web_the_whole_site_fa034e00()}
      </h2>
      <p className="mt-1.5 max-w-[640px] text-sm leading-[150%] text-muted">
        {m.web_site_wide_checks_such_as_robots_38b28aa2()}
      </p>
      {site !== null && (
        <p className="mt-1.5 text-[13px] leading-[18px] wrap-anywhere text-muted">
          {siteLine(site)}
        </p>
      )}
    </div>
    {site === null ? (
      <StartScanForm target={{ action: `/${locale}/scan`, url: page.domain }}>
        <button type="submit" className={outlinePill}>
          <span className="ph-scan-bold size-[15px] shrink-0" aria-hidden="true" />
          {m.web_scan_the_whole_site_53dbc77d()}
        </button>
      </StartScanForm>
    ) : (
      <a
        href={latestPath(locale, page.domain)}
        className={cx(outlinePill, "self-start lg:self-auto")}
      >
        {m.web_open_the_site_report_4903fafb()}
        <span className="ph-arrow-right-bold size-[15px] shrink-0" aria-hidden="true" />
      </a>
    )}
  </section>
);

export const PageSummary = ({
  report,
  onFollow,
}: {
  readonly report: PageReportView;
  readonly onFollow: (href: string) => boolean;
}): ReactElement => {
  const showGain = report.page_score !== null;
  const fixes = topFixes(report, showGain);
  const total = report.issues.length;
  return (
    <div
      className={cx(
        "grid grid-cols-1 gap-6",
        fixes.length > 0 && "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]",
      )}
    >
      <ResultCard report={report} onFollow={onFollow} />
      {fixes.length > 0 && (
        <TopFixList
          title={
            fixes.length === 1
              ? m.web_fix_this_first_d93d793c()
              : m.web_fix_these_count_first_e9f65aab({ count: fixes.length })
          }
          fixes={fixes}
          estimate={fixEstimate(report, showGain)}
          more={{
            href: "#report-issues",
            label:
              total === 1
                ? m.web_see_the_fix_in_the_action_40647577()
                : m.web_see_all_count_fixes_in_the_415ce1a3({ count: total }),
          }}
        />
      )}
    </div>
  );
};
