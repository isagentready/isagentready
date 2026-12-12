/**
 * The result of a report of contract 4.0: the summary, the action plan, the
 * categories grouped by the step of the agent, and the evidence outside the
 * score. Every value comes from the view model. Text from the scanned site is
 * a React text child, so React escapes it.
 */
import { getLocale, m } from "@isagentready/i18n";
import { CodeBlock, type CodeBlockProps } from "@isagentready/ui/atoms/code-block";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Button } from "@isagentready/ui/core/button";
import { FixStepList, type FixStep } from "@isagentready/ui/features/fix-step-list";
import { CategorySection } from "@isagentready/ui/features/category-section";
import { CheckpointRow } from "@isagentready/ui/features/checkpoint-row";
import { NextFixCard, type NextFixScore } from "@isagentready/ui/features/next-fix-card";
import { SkillInstallCard } from "@isagentready/ui/features/platform-install";
import { CheckpointFix, CheckpointInsight } from "@isagentready/ui/features/recommendation-card";
import { ReferenceList } from "@isagentready/ui/features/references";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import type { CategoryFigures } from "@isagentready/scan-page/model";
import { categoryBarBg, type ScoreBand } from "@isagentready/ui/helpers";
import { useEffect, type ReactElement, type ReactNode } from "react";
import { skillPlatforms } from "../../shell/dev-tools.ts";
import { internalDetailHref, type ScanPageSite } from "./paths.ts";
import { categorySummary, profileLabel } from "./copy.ts";
import {
  categoryDesign,
  outcomeLabel,
  reasonText,
  reportOutcome,
  reportGradeBand,
  shownGain,
  stepDesign,
  type PageCategory,
  type PageCheckpoint,
  type PageIssue,
  type PageReport,
} from "./report-copy.ts";
import { Profiles, ReportSummary, type Headline } from "./report-summary.tsx";

type FixStepView = PageCheckpoint["fix"]["steps"][number];
type HighlightLanguage = NonNullable<CodeBlockProps["language"]>;
type CodeKind = NonNullable<FixStepView["code_kind"]>;

/** The title of a code block of a kind, and the language of its highlighting. */
const codeKinds: Readonly<
  Record<CodeKind, { readonly title: () => string; readonly language: HighlightLanguage }>
> = {
  json: { title: () => "JSON", language: "json" },
  html: { title: () => "HTML", language: "html" },
  nginx: { title: () => "nginx", language: "plain" },
  markdown: { title: () => "Markdown", language: "plain" },
  xml: { title: () => "XML", language: "html" },
  javascript: { title: () => "JavaScript", language: "javascript" },
  robots_txt: { title: () => "robots.txt", language: "plain" },
  http_headers: { title: m.web_http_headers_c00b6c8d, language: "plain" },
  dns_record: { title: m.web_dns_record_fcc37fa7, language: "plain" },
  text: { title: m.web_text_4ade3134, language: "plain" },
};

const stepOf = (step: FixStepView): FixStep => ({
  order: step.order,
  action: step.action,
  code:
    step.code_example === null || step.code_kind === null
      ? null
      : {
          code: step.code_example,
          title: codeKinds[step.code_kind].title(),
          language: codeKinds[step.code_kind].language,
        },
});

/** The fix steps of a checkpoint, without the summary that the recommendation already shows. */
const FixSteps = ({
  checkpoint: cp,
}: {
  readonly checkpoint: PageCheckpoint;
}): ReactElement | null => {
  const summary =
    cp.fix.summary !== "" && cp.fix.summary !== cp.recommendation ? cp.fix.summary : null;
  if (summary === null && cp.fix.steps.length === 0) return null;
  return (
    <div className="space-y-2 text-sm" data-fix="">
      <p className="font-semibold">{m.web_recommended_fix_db6e9e1d()}</p>
      {summary !== null && <p>{summary}</p>}
      {cp.fix.steps.length > 0 && <FixStepList steps={cp.fix.steps.map(stepOf)} />}
    </div>
  );
};

/** How to check the fix: the command in a shell code block, then the expected result. */
const Verification = ({
  verify,
}: {
  readonly verify: PageCheckpoint["verify"];
}): ReactElement | null => {
  if (!verify.command && !verify.expect) return null;
  return (
    <div className="space-y-2 text-sm" data-verify="">
      <p className="font-semibold">{m.web_verify_the_fix_60d98116()}</p>
      {verify.command && (
        <CodeBlock
          code={verify.command}
          language="plain"
          title={m.web_shell_9250cf07()}
          showLanguage={false}
          className="mb-0"
        />
      )}
      {verify.expect && <p>{m.methodology_expected_expect_e3078f87({ expect: verify.expect })}</p>}
    </div>
  );
};

/**
 * The checkpoint page with the stable id and the legacy ids, then the sources. A link to a page
 * of the site opens that page in the locale of the scan page.
 */
const references = (cp: PageCheckpoint): ReadonlyArray<{ title: string; url: string }> => {
  const locale = getLocale();
  return [
    {
      title:
        cp.legacy_ids.length === 0
          ? `${m.default_checkpoint_58f0eb01()} ${cp.checkpoint_id}`
          : `${m.default_checkpoint_58f0eb01()} ${cp.checkpoint_id} (${cp.legacy_ids.join(", ")})`,
      url: internalDetailHref(cp.detail_url, locale),
    },
    ...cp.references.map((reference) => ({
      ...reference,
      url: internalDetailHref(reference.url, locale),
    })),
  ];
};

const rowStatus = (status: PageCheckpoint["status"]): "pass" | "partial" | "fail" | "skip" =>
  status === "not_measured" ? "skip" : status;

const rowMeta = (cp: PageCheckpoint): string | null => {
  if (cp.status === "not_measured") return m.rendering_not_measured_0f06cd50();
  if (cp.role === "usage_preference") {
    return cp.status === "pass" ? m.web_declared_904f76b9() : m.web_not_declared_1c82b452();
  }
  return cp.status === "skip" ? m.default_not_applicable_71bf4fd9() : null;
};

/** The points of a checkpoint row, or `null` when the row shows none. */
const rowPoints = (cp: PageCheckpoint, showPoints: boolean): string | null =>
  showPoints && cp.score !== null && cp.max_score !== null && cp.status !== "skip"
    ? `${cp.score}/${cp.max_score}`
    : null;

/** The message of the reason of a failing checkpoint. */
const ReasonLine = ({ reason }: { readonly reason: string | null }): ReactElement | null =>
  reason === null ? null : (
    <p className="text-sm text-base-content/80" data-reason="">
      <span className="font-semibold">{`${m.web_reason_a1303037()}: `}</span>
      {reason}
    </p>
  );

/** The fix of a failing checkpoint, or why the checkpoint matters. */
const CheckpointBody = ({
  checkpoint: cp,
}: {
  readonly checkpoint: PageCheckpoint;
}): ReactElement =>
  (cp.status === "fail" || cp.status === "partial") && cp.recommendation !== null ? (
    <CheckpointFix description={cp.recommendation} why={cp.why} references={references(cp)}>
      <IssueFix checkpoint={cp} />
    </CheckpointFix>
  ) : (
    <CheckpointInsight why={cp.why} references={references(cp)} />
  );

/** One checkpoint: the status, the points, the details and, when it fails, the fix. */
const CheckpointResult = ({
  checkpoint: cp,
  showPoints,
}: {
  readonly checkpoint: PageCheckpoint;
  readonly showPoints: boolean;
}): ReactElement => (
  <CheckpointRow
    id={`cp-${cp.checkpoint_id}`}
    label={cp.name}
    status={rowStatus(cp.status)}
    icon={cp.status === "not_measured" ? "ph-clock-countdown-bold" : undefined}
    meta={rowMeta(cp)}
    points={rowPoints(cp, showPoints)}
    detail={cp.details}
    data-checkpoint={cp.checkpoint_id}
    data-reason-code={cp.reason_code ?? undefined}
  >
    <ReasonLine reason={cp.reason} />
    <CheckpointBody checkpoint={cp} />
  </CheckpointRow>
);

const issueCheckpoint = (report: PageReport, issue: PageIssue): PageCheckpoint | undefined =>
  report.categories
    .flatMap((category) => category.checkpoints)
    .find((checkpoint) => checkpoint.checkpoint_id === issue.checkpoint_id);

/**
 * The score change of a fix: the value that the summary shows and the first
 * key of the order. A fix that does not change the rounded headline score
 * shows no number, because checkpoint points are another unit. A page with
 * another headline, such as WebMCP Audit, shows no change of the site score.
 */
const issuePoints = (issue: PageIssue, showGain: boolean): string | null =>
  showGain ? shownGain(issue) : null;

/** The fix steps, the verification and the sources of the checkpoint of an issue. */
const IssueFix = ({ checkpoint: cp }: { readonly checkpoint: PageCheckpoint }): ReactElement => (
  <div className="space-y-3">
    <FixSteps checkpoint={cp} />
    <Verification verify={cp.verify} />
  </div>
);

const IssueRow = ({
  report,
  issue,
  showGain,
}: {
  readonly report: PageReport;
  readonly issue: PageIssue;
  readonly showGain: boolean;
}): ReactElement => {
  const cp = issueCheckpoint(report, issue);
  return (
    <CheckpointRow
      id={`qw-${issue.checkpoint_id}`}
      label={issue.name}
      status={issue.status}
      points={issuePoints(issue, showGain)}
      pointsTone="gain"
      meta={report.categories.find((category) => category.id === issue.category)?.label ?? null}
      detail={issue.evidence}
    >
      <CheckpointFix
        description={issue.recommendation}
        references={cp === undefined ? [] : references(cp)}
      >
        {cp !== undefined && <IssueFix checkpoint={cp} />}
      </CheckpointFix>
    </CheckpointRow>
  );
};

/** The score now and after the first fix, or `null` when the card shows no score box. */
const scoreChange = (
  issue: PageIssue,
  showGain: boolean,
): { readonly before: NextFixScore; readonly after: NextFixScore } | null => {
  const impact = showGain ? issue.score_impact : null;
  return impact === null
    ? null
    : {
        before: { label: m.web_now_838cadfd(), value: impact.score_before },
        after: { label: m.web_after_the_fix_9f2c27bb(), value: impact.score_after },
      };
};

/** The first fix of the action plan, with its steps and sources. */
const FirstFix = ({
  report,
  issue,
  showGain,
  action,
}: {
  readonly report: PageReport;
  readonly issue: PageIssue;
  readonly showGain: boolean;
  readonly action: ReactNode;
}): ReactElement => {
  const checkpoint = issueCheckpoint(report, issue);
  const change = scoreChange(issue, showGain);
  return (
    <NextFixCard
      id={`qw-${issue.checkpoint_id}`}
      eyebrow={m.web_fix_this_next_aff6a033()}
      title={issue.name}
      priority={issue.priority}
      priorityLabel={
        issue.priority === "high" ? m.default_high_2133ec5f() : m.default_medium_a26ffe4c()
      }
      context={report.categories.find((item) => item.id === issue.category)?.label}
      evidence={issue.evidence}
      recommendation={issue.recommendation}
      before={change?.before ?? null}
      after={change?.after ?? null}
      action={action}
    >
      {checkpoint !== undefined && (
        <div className="space-y-3 pt-1">
          <IssueFix checkpoint={checkpoint} />
          <ReferenceList references={references(checkpoint)} />
        </div>
      )}
    </NextFixCard>
  );
};

/**
 * The action plan: the first fix with the score now and after the fix, then
 * the other fixes. Without `showGain`, the plan shows no change of the site
 * score, because the page shows another score as its headline.
 */
const ActionPlan = ({
  report,
  showGain,
}: {
  readonly report: PageReport;
  readonly showGain: boolean;
}): ReactElement | null => {
  const [first, ...rest] = report.issues;
  if (first === undefined) return null;
  const install = (
    <SkillInstallCard variant="inline" platforms={skillPlatforms} category="quick_wins" />
  );
  return (
    <section id="report-issues" aria-labelledby="action-plan-heading" className="space-y-4">
      <h2 id="action-plan-heading" className="text-editorial-heading text-xl">
        {m.default_action_plan_347f564c()}
      </h2>
      <FirstFix
        report={report}
        issue={first}
        showGain={showGain}
        action={rest.length === 0 ? install : null}
      />
      {rest.length > 0 && (
        <div className="overflow-hidden rounded-[1.25rem] border border-base-content/10 bg-base-200/60">
          <h3 className="border-b border-base-content/[0.07] px-4 py-3 text-sm font-semibold">
            {m.web_then_count_more_action_ordered_by_7ecbf03e({ count: rest.length })}
          </h3>
          {rest.map((issue) => (
            <IssueRow key={issue.checkpoint_id} report={report} issue={issue} showGain={showGain} />
          ))}
          {install}
        </div>
      )}
    </section>
  );
};

const figures = (checkpoints: ReadonlyArray<PageCheckpoint>): CategoryFigures => {
  const count = (status: PageCheckpoint["status"]): number =>
    checkpoints.filter((cp) => cp.status === status).length;
  const failed = count("fail");
  const partial = count("partial");
  return {
    display_score: null,
    failed,
    partial,
    passed: count("pass"),
    skipped: count("skip") + count("not_measured"),
    bonus_opportunities: 0,
    has_failures: failed + partial > 0,
    checkpoint_ids: [],
  };
};

const categoryMeta = (
  category: PageCategory,
  checkpoints: ReadonlyArray<PageCheckpoint>,
  blocked: boolean,
): string | null => {
  if (blocked) return m.web_not_scored_the_scanner_could_not_c1a301ab();
  if (category.state === "not_applicable") {
    return category.id === "agent_interfaces"
      ? m.web_not_applicable_no_api_or_mcp_f509a453()
      : null;
  }
  if (category.state === "unavailable") {
    return reasonText(category.unavailable_reason) ?? m.default_unavailable_71d96937();
  }
  const notMeasured = checkpoints.filter((cp) => cp.status === "not_measured").length;
  const summary = categorySummary(figures(checkpoints));
  return notMeasured > 0
    ? `${summary} · ${m.web_count_not_measured_b2050cfc({ count: notMeasured })}`
    : summary;
};

const categoryState = (category: PageCategory, blocked: boolean): string => {
  if (blocked) return m.rendering_not_measured_0f06cd50();
  return category.state === "not_applicable"
    ? m.default_not_applicable_71bf4fd9()
    : m.default_unavailable_71d96937();
};

/** The icon of a category and the color band of its grade. */
const appearanceOf = (category: PageCategory): { icon: string; band?: ScoreBand } => {
  const band = reportGradeBand(category.grade);
  return band === undefined
    ? { icon: categoryDesign(category.id).icon }
    : { icon: categoryDesign(category.id).icon, band };
};

/** The order of the checkpoint rows: failed, partial, passed, then not applicable and not measured. */
const statusRank: Readonly<Record<PageCheckpoint["status"], number>> = {
  fail: 0,
  partial: 1,
  pass: 2,
  skip: 3,
  not_measured: 4,
};

/** The checkpoints of a category in the order of their state. The sort keeps the report order inside a state. */
const byState = (checkpoints: ReadonlyArray<PageCheckpoint>): ReadonlyArray<PageCheckpoint> =>
  checkpoints.toSorted((left, right) => statusRank[left.status] - statusRank[right.status]);

/** The checkpoints of a category under the profile filter. */
const visibleCheckpoints = (
  report: PageReport,
  category: PageCategory,
  lens: string | null,
): ReadonlyArray<PageCheckpoint> => {
  const ids = lens === null ? null : (report.profile_checkpoints[lens] ?? []);
  return ids === null
    ? category.checkpoints
    : category.checkpoints.filter((cp) => ids.includes(cp.checkpoint_id));
};

const CategoryResult = ({
  report,
  category,
  lens,
}: {
  readonly report: PageReport;
  readonly category: PageCategory;
  readonly lens: string | null;
}): ReactElement | null => {
  const blocked = report.outcome.status === "not_measurable";
  const checkpoints = byState(visibleCheckpoints(report, category, lens));
  if (lens !== null && checkpoints.length === 0) return null;
  const scored = category.state === "scored" && !blocked;
  return (
    <CategorySection
      id={`cat-${category.id}`}
      label={category.label}
      category={categoryDesign(category.id).tone}
      appearance={appearanceOf(category)}
      score={scored ? category.percentage : null}
      weight={scored ? category.weight : null}
      state={categoryState(category, blocked)}
      failureSummary={categoryMeta(category, checkpoints, blocked)}
      open={lens !== null}
      data-category-state={category.state}
    >
      {blocked ? (
        <p className="px-4 py-3 text-sm text-base-content/70">
          {m.web_not_scored_the_scanner_could_not_c1a301ab()}
        </p>
      ) : (
        <>
          {checkpoints.map((cp) => (
            <CheckpointResult key={cp.checkpoint_id} checkpoint={cp} showPoints />
          ))}
          {checkpoints.some((cp) => cp.status === "fail" || cp.status === "partial") && (
            <SkillInstallCard variant="inline" platforms={skillPlatforms} category={category.id} />
          )}
        </>
      )}
    </CategorySection>
  );
};

/** The categories grouped by the step of the agent. */
const DetailedResults = ({
  report,
  lens,
  onLens,
  showProfiles,
}: {
  readonly report: PageReport;
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  readonly showProfiles: boolean;
}): ReactElement => (
  <section id="category-results" className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <DisplayHeading level="h2" size="sm" editorial>
        {m.default_detailed_results_a4a0be61()}
      </DisplayHeading>
      {lens !== null && (
        <div
          data-active-profile-filter={lens}
          className="flex flex-wrap items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.06] py-1 pl-3.5 pr-1 text-sm"
        >
          <span className="ph-funnel-bold size-3.5 text-primary" aria-hidden="true" />
          <span className="font-semibold text-base-content">{profileLabel(lens)}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon="ph-x-bold"
            onClick={() => onLens(null)}
            className="min-h-9"
          >
            {m.default_all_applicable_checks_265e9cac()}
          </Button>
        </div>
      )}
    </div>
    {showProfiles && report.outcome.status === "scored" && (
      <Profiles report={report} lens={lens} onLens={onLens} />
    )}
    {report.journey.map((step) => {
      const categories = report.categories.filter(
        (category) =>
          step.categories.includes(category.id) &&
          (lens === null || visibleCheckpoints(report, category, lens).length > 0),
      );
      return categories.length === 0 ? null : (
        <div key={step.step} className="space-y-3" data-journey-group={step.step}>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-base-content/70">
            <span className={`${stepDesign[step.step].icon} size-4`} aria-hidden="true" />
            {stepDesign[step.step].label()}
          </h3>
          {categories.map((category) => (
            <CategoryResult
              key={`${category.id}-${lens ?? "all"}`}
              report={report}
              category={category}
              lens={lens}
            />
          ))}
        </div>
      );
    })}
  </section>
);

const panelIcons = {
  bonus: "ph-sparkle-bold",
  informational: "ph-flask-bold",
  hygiene: "ph-lock-key-bold",
  usage_preferences: "ph-hand-palm-bold",
} satisfies Record<PageReport["panels"][number]["id"], string>;

const PanelCounts = ({ panel }: { readonly panel: PageReport["panels"][number] }): ReactElement => {
  const counts = figures(panel.checkpoints);
  return (
    <div className="flex items-center gap-4 border-b border-base-content/[0.07] px-4 py-3 text-sm">
      {panel.adoption_percentage !== null ? (
        <>
          <span className="text-score text-2xl">{`${panel.adoption_percentage}%`}</span>
          <span
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-base-content/[0.08]"
            aria-hidden="true"
          >
            <span
              className={`block h-full rounded-full ${categoryBarBg("protocols")}`}
              style={{ width: `${panel.adoption_percentage}%` }}
            />
          </span>
          <span className="sr-only">
            {m.web_adoption_percentage_6867092f({ percentage: panel.adoption_percentage })}
          </span>
        </>
      ) : panel.id === "usage_preferences" ? (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <b className="text-success">{counts.passed}</b>
            {` ${m.web_declared_904f76b9()}`}
          </span>
          <span>
            <b>{counts.skipped}</b>
            {` ${m.web_not_declared_1c82b452()}`}
          </span>
        </span>
      ) : (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <b className="text-success">{counts.passed}</b>
            {` ${m.default_passed_6928f697()}`}
          </span>
          {counts.partial > 0 && (
            <span>
              <b className="text-warning">{counts.partial}</b>
              {` ${m.default_partial_6fc229a0()}`}
            </span>
          )}
          {counts.failed > 0 && (
            <span>
              <b className="text-error">{counts.failed}</b>
              {` ${m.default_failed_312c054e()}`}
            </span>
          )}
        </span>
      )}
    </div>
  );
};

/** The evidence outside the score: bonus, experimental, hygiene and usage preferences. */
const Panels = ({
  report,
  site,
}: {
  readonly report: PageReport;
  readonly site: ScanPageSite;
}): ReactElement | null =>
  report.panels.length === 0 ? null : (
    <section id="report-panels" className="space-y-4">
      <DisplayHeading level="h2" size="sm" editorial>
        {m.web_beyond_the_score_48016951()}
      </DisplayHeading>
      <p className="-mt-2 text-sm text-base-content/70">
        {m.web_these_checks_do_not_change_the_2e12a6b0()}
      </p>
      <div className="grid items-start gap-3 md:grid-cols-2">
        {report.panels.map((panel) => (
          <ResultDisclosure
            key={panel.id}
            id={`panel-${panel.id}`}
            icon={panelIcons[panel.id]}
            title={panel.label}
            subtitle={panel.note}
            className="[&>div]:p-0"
          >
            {site !== "webmcpaudit" && <PanelCounts panel={panel} />}
            {panel.checkpoints
              .filter((cp) => cp.status !== "skip" || panel.id === "usage_preferences")
              .map((cp) => (
                <CheckpointResult
                  key={cp.checkpoint_id}
                  checkpoint={cp}
                  showPoints={panel.id === "bonus"}
                />
              ))}
          </ResultDisclosure>
        ))}
      </div>
    </section>
  );

/** The methodology line of the summary: how the score is built, or that the scan has none. */
const methodologyLine = (report: PageReport): string =>
  report.outcome.status === "scored"
    ? m.web_methodology_version_weighted_mean_of_the_9b44c82e({
        version: report.methodology_version,
      })
    : m.web_methodology_version_no_score_no_grade_a8a41cf4({ version: report.methodology_version });

/** The headline score of the summary on IsAgentReady. */
const siteHeadline = (report: PageReport): Headline => ({
  label: m.web_headline_score_7c2475b1(),
  score: report.outcome.status === "scored" ? report.overall_score : null,
  grade: report.letter_grade,
  missing: outcomeLabel(report.outcome.status),
  methodology: methodologyLine(report),
  steps: true,
  gains: true,
});

/** The Agent interfaces category as the score of the summary on WebMCP Audit. */
const interfacesHeadline = (report: PageReport): Headline => {
  const category = report.categories.find((item) => item.id === "agent_interfaces");
  const scored = category !== undefined && category.state === "scored";
  return {
    label: category?.label ?? m.web_headline_score_7c2475b1(),
    score: scored ? category.percentage : null,
    grade: scored ? category.grade : null,
    missing: reportOutcome(report, "webmcpaudit"),
    methodology: m.default_methodology_version_cb8cac3d({ version: report.methodology_version }),
    steps: false,
    gains: false,
  };
};

/** The score of the summary: the headline, or the Agent interfaces category on WebMCP Audit. */
const headlineOf = (report: PageReport, site: ScanPageSite): Headline =>
  site === "webmcpaudit" ? interfacesHeadline(report) : siteHeadline(report);

/** Opens an element and each disclosure around it. */
const openAround = (element: HTMLElement | null): void => {
  let current = element;
  while (current !== null) {
    if (current instanceof HTMLDetailsElement) {
      current.open = true;
    }
    current = current.parentElement;
  }
};

/**
 * Opens the section with the id, scrolls to it and moves the focus to its
 * summary. The URL fragment names the section. A second visit to the same
 * fragment works too, because the page does not wait for `hashchange`.
 */
const showSection = (id: string): void => {
  const section = document.getElementById(id);
  if (section === null) return;
  openAround(section);
  if (window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
  section.scrollIntoView({ block: "start" });
  section.querySelector("summary")?.focus({ preventScroll: true });
};

/** Opens the category or checkpoint that the URL fragment names, along with any enclosing disclosures. */
const useOpenFragment = (): void => {
  useEffect(() => {
    const open = (): void =>
      openAround(
        window.location.hash === "" ? null : document.getElementById(window.location.hash.slice(1)),
      );
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
};

export const ReportDetails = ({
  report,
  site,
  locale,
  domain,
  lens,
  onLens,
  rescanAction,
  history,
}: {
  readonly report: PageReport;
  readonly site: ScanPageSite;
  readonly locale: string;
  readonly domain: string;
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  readonly rescanAction: string | null;
  /** The scan history, below the summary. */
  readonly history?: ReactNode;
}): ReactElement => {
  useOpenFragment();
  const headline = headlineOf(report, site);
  return (
    <>
      <ReportSummary
        report={report}
        headline={headline}
        locale={locale}
        domain={domain}
        rescanAction={rescanAction}
        onCategory={(href) => {
          const id = href.slice(1);
          if (document.getElementById(id) !== null) {
            showSection(id);
            return true;
          }
          if (lens === null) return false;
          // The profile filter hides the category. Remove the filter, then
          // move to the category after the sections render again.
          onLens(null);
          window.setTimeout(() => showSection(id), 0);
          return true;
        }}
      />
      {history}
      {report.outcome.status === "scored" && (
        <ActionPlan report={report} showGain={headline.gains} />
      )}
      <DetailedResults
        report={report}
        lens={lens}
        onLens={onLens}
        showProfiles={site !== "webmcpaudit"}
      />
      {report.outcome.status !== "not_measurable" && <Panels report={report} site={site} />}
    </>
  );
};
