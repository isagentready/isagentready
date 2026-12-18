/** The figures of a 4.0 report that more than one section shows: points, counts and band labels. */
import { getLocale, m } from "@isagentready/i18n";
import type { JourneyStep } from "@isagentready/ui/features/journey-strip";
import type { ScoreBand } from "@isagentready/ui/helpers";
import { dayText, timeText } from "../home/format.ts";
import {
  reportGradeBand,
  stepDesign,
  type PageCategory,
  type PageCheckpoint,
  type PageReport,
} from "./report-copy.ts";

/** The heading of a report section. */
export const sectionHeading =
  "font-display text-[28px] font-extrabold leading-[110%] tracking-[-0.02em] text-wrap text-base-content lg:text-[40px] lg:leading-[105%] lg:tracking-[-0.03em]";

/** The text next to a section heading. */
export const sectionNote = "max-w-[380px] text-[15px] leading-[155%] text-muted";

export const bandText: Readonly<Record<ScoreBand, string>> = {
  green: "text-score-high-text",
  orange: "text-score-mid-text",
  red: "text-score-low-text",
};

export const bandFill: Readonly<Record<ScoreBand, string>> = {
  green: "bg-score-high",
  orange: "bg-score-mid",
  red: "bg-score-low",
};

const bandLabels: Readonly<Record<string, () => string>> = {
  A: m.web_agent_ready_5a428846,
  B: m.web_strong_c70de34c,
  C: m.web_developing_9c26a914,
  D: m.web_emerging_262e902d,
  F: m.web_at_risk_7086c6d9,
};

/** The word for a grade, for example "Developing" for a C. */
export const gradeWord = (grade: string | null): string | null =>
  grade === null ? null : (bandLabels[grade]?.() ?? null);

/** True for a score in the high band. Its report starts with the checkpoints, not with the fixes. */
export const isHighBand = (grade: string | null): boolean => reportGradeBand(grade) === "green";

/** The UTC day and the UTC time of a scan, for example "16 Dec 2026" and "13:12 UTC". */
export const scanMoment = (
  iso: string | null,
): { readonly day: string; readonly time: string } | null => {
  const time = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(time)
    ? null
    : { day: dayText(time, getLocale()), time: `${timeText(time)} UTC` };
};

type Points = { readonly earned: number; readonly max: number };

/** The points of a category in the headline score, or `null` when the category does not count. */
export const categoryPoints = (
  category: Pick<PageCategory, "state" | "share" | "percentage">,
): Points | null =>
  category.state === "scored" && category.share !== null && category.percentage !== null
    ? {
        earned: Math.round((category.percentage * category.share) / 100),
        max: Math.round(category.share),
      }
    : null;

/** The points as text, for example "24 / 35 pts". */
export const pointsText = (points: Points): string =>
  `${points.earned} / ${points.max} ${m.web_pts_0573fe6c()}`;

type ResultCounts = Readonly<Record<PageCheckpoint["status"], number>>;

export const countResults = (checkpoints: ReadonlyArray<PageCheckpoint>): ResultCounts => {
  const count = (status: PageCheckpoint["status"]): number =>
    checkpoints.filter((checkpoint) => checkpoint.status === status).length;
  return {
    pass: count("pass"),
    partial: count("partial"),
    fail: count("fail"),
    skip: count("skip"),
    not_measured: count("not_measured"),
  };
};

const countTexts: Readonly<
  Record<PageCheckpoint["status"], (input: { readonly count: number }) => string>
> = {
  pass: m.web_count_pass_00422012,
  partial: m.web_count_partial_caef8594,
  fail: m.web_count_fail_4c42379b,
  skip: m.web_count_skipped_c5d5413d,
  not_measured: m.web_count_not_measured_b2050cfc,
};

/** The counts of the named results, without the results that the checkpoints do not have. */
export const resultTexts = (
  counts: ResultCounts,
  statuses: ReadonlyArray<PageCheckpoint["status"]>,
): ReadonlyArray<string> =>
  statuses
    .filter((status) => counts[status] > 0)
    .map((status) => countTexts[status]({ count: counts[status] }));

/** "11 pass, 9 partial, 8 fail and 3 skipped". */
export const listText = (items: ReadonlyArray<string>): string =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} ${m.web_and_5f7cbb84()} ${items.at(-1) ?? ""}`;

export const allCheckpoints = (report: PageReport): ReadonlyArray<PageCheckpoint> =>
  report.categories.flatMap((category) => category.checkpoints);

/** The line with the number of checkpoints and their results. */
export const checkpointLine = (report: PageReport): string => {
  const checkpoints = allCheckpoints(report);
  const counts = countResults(checkpoints);
  return m.web_count_checkpoint_results_9bd07178({
    count: checkpoints.length,
    results: listText([
      ...(["pass", "partial", "fail"] as const).map((status) =>
        countTexts[status]({ count: counts[status] }),
      ),
      ...resultTexts(counts, ["skip", "not_measured"]),
    ]),
  });
};

/** The text under a category: what failed, or that every check passed. */
export const categoryOutcome = (checkpoints: ReadonlyArray<PageCheckpoint>): string => {
  const open = resultTexts(countResults(checkpoints), ["fail", "partial"]);
  return open.length === 0 ? m.web_all_checks_passed_85090bb9() : open.join(", ");
};

/**
 * The journey of a scan that read the site: the passed access gate, then each step. `describe`
 * gives the detail and the state of a step from its categories.
 */
export const passedJourney = (
  report: PageReport,
  describe: (categories: ReadonlyArray<PageCategory>) => Pick<JourneyStep, "detail" | "state">,
): ReadonlyArray<JourneyStep> => [
  {
    id: "gate",
    label: m.web_get_in_87af006c(),
    detail: report.access_gate.checkpoint?.details,
    state: { kind: "passed", label: m.web_passed_6928f697() },
  },
  ...report.journey.map((step) => ({
    id: step.step,
    label: stepDesign[step.step].label(),
    ...describe(report.categories.filter((item) => step.categories.includes(item.id))),
  })),
];
