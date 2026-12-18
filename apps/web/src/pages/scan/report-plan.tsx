/** The action plan of a 4.0 report: the next fix on the dark panel, then the other fixes. */
import { m } from "@isagentready/i18n";
import { CheckpointRow } from "@isagentready/ui/features/checkpoint-row";
import {
  NextFixCard,
  type NextFixEstimate,
  type NextFixVerification,
} from "@isagentready/ui/features/next-fix-card";
import type { ReactElement } from "react";
import { CheckpointDetail, FixDetails, fixCode } from "./checkpoint-detail.tsx";
import { MoreRows } from "./more-rows.tsx";
import { shownGain, type PageCheckpoint, type PageIssue, type PageReport } from "./report-copy.ts";
import { allCheckpoints } from "./report-figures.ts";
import { actionOf } from "./report-summary.tsx";

const checkpointOf = (report: PageReport, issue: PageIssue): PageCheckpoint | undefined =>
  allCheckpoints(report).find((checkpoint) => checkpoint.checkpoint_id === issue.checkpoint_id);

const categoryLabel = (report: PageReport, issue: PageIssue): string | null =>
  report.categories.find((category) => category.id === issue.category)?.label ?? null;

const gradeAt = (report: PageReport, score: number): string | null =>
  report.grade_bands
    .toSorted((left, right) => right.min_score - left.min_score)
    .find((band) => score >= band.min_score)?.grade ?? null;

/**
 * The points of the category before and after the fix. The headline score is the sum of the
 * category points, so a fix adds the same number of points to its category.
 */
const categoryChange = (report: PageReport, issue: PageIssue): NextFixEstimate["category"] => {
  const category = report.categories.find((item) => item.id === issue.category);
  const impact = issue.score_impact;
  if (category?.state !== "scored" || impact === null) return null;
  const { share, percentage } = category;
  if (share === null || percentage === null) return null;
  const before = (share * percentage) / 100;
  return {
    label: category.label,
    before: Math.round(before),
    after: Math.round(Math.min(before + impact.exact_score_delta, share)),
    max: Math.round(share),
  };
};

const estimateOf = (report: PageReport, issue: PageIssue): NextFixEstimate | null => {
  const impact = issue.score_impact;
  return impact === null
    ? null
    : {
        before: { score: impact.score_before, grade: gradeAt(report, impact.score_before) },
        after: { score: impact.score_after, grade: gradeAt(report, impact.score_after) },
        gain: shownGain(issue),
        category: categoryChange(report, issue),
      };
};

const isText = (text: string | null | undefined): text is string =>
  text !== null && text !== undefined && text !== "";

/** The command that checks the fix and what it shows, or `null` when the checkpoint has neither. */
const verificationOf = (checkpoint: PageCheckpoint | undefined): NextFixVerification | null => {
  const command = checkpoint?.verify.command;
  const expect = checkpoint?.verify.expect;
  if (!isText(command) && !isText(expect)) return null;
  return {
    command: isText(command) ? command : null,
    note: isText(expect) ? m.methodology_expected_expect_e3078f87({ expect }) : null,
  };
};

/** The code of the fix, with the file and the domain in its first line. */
const planCode = (
  checkpoint: PageCheckpoint | undefined,
  domain: string,
): { readonly title: string; readonly text: string } | null => {
  const code = checkpoint === undefined ? null : fixCode(checkpoint);
  return code === null ? null : { title: `${code.title}, ${domain}`, text: code.text };
};

const RescanButton = ({
  action,
  domain,
}: {
  readonly action: string;
  readonly domain: string;
}): ReactElement => (
  <form action={action} method="post" data-rescan-form="">
    <input type="hidden" name="scan[url]" value={domain} />
    <input type="hidden" name="rescan" value="1" />
    <button
      type="submit"
      className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-primary bg-primary px-3.5 py-2 text-[13px] font-semibold leading-[17px] text-primary-content hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
    >
      <span className="ph-arrow-clockwise-bold size-3.5 shrink-0" aria-hidden="true" />
      {m.web_rescan_after_deploy_f0ace920()}
    </button>
  </form>
);

const FirstFix = ({
  report,
  issue,
  showGain,
  domain,
  rescanAction,
}: {
  readonly report: PageReport;
  readonly issue: PageIssue;
  readonly showGain: boolean;
  readonly domain: string;
  readonly rescanAction: string | null;
}): ReactElement => {
  const checkpoint = checkpointOf(report, issue);
  const title = actionOf(report, issue);
  const category = categoryLabel(report, issue) ?? "";
  return (
    <NextFixCard
      id={`qw-${issue.checkpoint_id}`}
      title={title}
      priority={issue.priority}
      context={m.web_category_checkpoint_id_e78269d8({ category, id: issue.checkpoint_id })}
      description={[issue.evidence, issue.recommendation]
        .filter(isText)
        .filter((text) => text !== title)}
      code={planCode(checkpoint, domain)}
      estimate={showGain ? estimateOf(report, issue) : null}
      verification={verificationOf(checkpoint)}
      rescan={rescanAction === null ? null : <RescanButton action={rescanAction} domain={domain} />}
    >
      {checkpoint !== undefined && (
        <FixDetails checkpoint={checkpoint} showVerification={false} className="mt-6" />
      )}
    </NextFixCard>
  );
};

const IssueRow = ({
  report,
  issue,
  showGain,
}: {
  readonly report: PageReport;
  readonly issue: PageIssue;
  readonly showGain: boolean;
}): ReactElement => {
  const checkpoint = checkpointOf(report, issue);
  return (
    <CheckpointRow
      id={`qw-${issue.checkpoint_id}`}
      label={issue.name}
      status={issue.status}
      checkpointId={issue.checkpoint_id}
      points={showGain ? shownGain(issue) : null}
      pointsTone="gain"
      meta={categoryLabel(report, issue)}
      detail={checkpoint === undefined ? issue.evidence : null}
    >
      {checkpoint !== undefined && <CheckpointDetail checkpoint={checkpoint} />}
    </CheckpointRow>
  );
};

const shownRows = 5;

/**
 * The action plan. Without `showGain`, the plan shows no change of the site score, because the
 * page shows another score as its headline.
 */
export const ActionPlan = ({
  report,
  showGain,
  domain,
  rescanAction,
}: {
  readonly report: PageReport;
  readonly showGain: boolean;
  readonly domain: string;
  readonly rescanAction: string | null;
}): ReactElement | null => {
  const [first, ...rest] = report.issues;
  if (first === undefined) return null;
  const row = (issue: PageIssue): ReactElement => (
    <IssueRow key={issue.checkpoint_id} report={report} issue={issue} showGain={showGain} />
  );
  const hidden = rest.slice(shownRows);
  return (
    <section id="report-issues" aria-labelledby="action-plan-heading" className="mt-12">
      <h2 id="action-plan-heading" className="sr-only">
        {m.web_action_plan_347f564c()}
      </h2>
      <FirstFix
        report={report}
        issue={first}
        showGain={showGain}
        domain={domain}
        rescanAction={rescanAction}
      />
      {rest.length > 0 && (
        <div className="mt-4 rounded-[20px] border border-border bg-base-200 px-4 pt-4 pb-2.5 sm:px-[26px] sm:pt-[22px]">
          <h3 className="border-b border-border pb-[18px] text-[20px] font-bold leading-6 text-base-content">
            {m.web_then_count_more_fix_ordered_by_e16eb473({ count: rest.length })}
          </h3>
          {rest.slice(0, shownRows).map(row)}
          {hidden.length > 0 && (
            <MoreRows
              summary={m.web_count_more_fix_bd42c761({ count: hidden.length })}
              action={m.web_see_all_count_fixes_in_the_415ce1a3({ count: rest.length })}
            >
              {hidden.map(row)}
            </MoreRows>
          )}
        </div>
      )}
    </section>
  );
};
