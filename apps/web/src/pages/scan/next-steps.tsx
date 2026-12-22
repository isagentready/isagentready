/** The last section of a report: the coding assistant, the skills, the exports and the badge. */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { CommandText } from "@isagentready/ui/atoms/command-text";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { useState, type ReactElement, type ReactNode } from "react";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { cx } from "./cx.ts";
import { ExportSection } from "./export-section.tsx";
import { LeadForm, type LeadFormState } from "./lead-form.tsx";
import { badgeUrl, scanUrl, type ScanPageSite } from "./paths.ts";
import type { PageReport } from "./report-copy.ts";
import { isHighBand, sectionHeading, sectionNote } from "./report-figures.ts";

type Result = NonNullable<ScanPage["result"]>;

type Finding = {
  readonly id: string;
  readonly name: string;
  readonly status: "fail" | "partial";
};

/** The failed and partial findings of the report, in the order of the action plan. */
const findingsOf = (result: Result): ReadonlyArray<Finding> =>
  "issues" in result
    ? result.issues.map((issue) => ({
        id: issue.checkpoint_id,
        name: issue.name,
        status: issue.status,
      }))
    : result.actions.flatMap((action) =>
        action.status === "fail" || action.status === "partial"
          ? [{ id: action.id, name: action.name, status: action.status }]
          : [],
      );

const shownFindings = 3;

/** The title of the dark panel and the question for the agent. */
const agentTexts = (
  findings: ReadonlyArray<Finding>,
  domain: string,
): { readonly title: string; readonly prompt: string } => {
  const count = findings.length;
  if (findings.every((finding) => finding.status === "partial")) {
    return {
      title:
        count === 1
          ? m.web_let_your_agent_fix_the_partial_2579db56()
          : m.web_let_your_agent_fix_the_count_362c06c9({ count }),
      prompt: m.web_fix_the_partial_findings_on_domain_7e39df92({ domain }),
    };
  }
  return {
    title:
      count === 1
        ? m.web_let_your_agent_fix_the_finding_71a136a7()
        : m.web_let_your_agent_fix_the_count_41e4f59a({ count }),
    prompt: m.web_fix_the_findings_on_domain_236460b5({ domain }),
  };
};

const findingStates = {
  fail: { label: m.web_fail_36964a8f, tone: "text-score-low-text" },
  partial: { label: m.web_partial_6fc229a0, tone: "text-score-mid-text" },
} satisfies Record<Finding["status"], { label: () => string; tone: string }>;

/** What the agent reads: the first findings and the call that gets them. */
const FindingsPanel = ({
  findings,
  domain,
}: {
  readonly findings: ReadonlyArray<Finding>;
  readonly domain: string;
}): ReactElement => (
  <aside className="flex min-w-0 flex-col rounded-[16px] bg-base-200 p-5 sm:p-6 lg:w-[400px] lg:shrink-0">
    <p className="text-[15px] font-bold leading-5 text-base-content">
      {m.web_what_your_agent_reads_from_this_80cb9d92()}
    </p>
    <p className="mt-1 text-sm leading-5 text-muted">
      {m.web_each_finding_comes_with_its_fix_15998e23()}
    </p>
    <ul className="mt-4 flex flex-col border-t border-border">
      {findings.slice(0, shownFindings).map((finding) => (
        <li
          key={finding.id}
          className="flex items-baseline justify-between gap-3 border-b border-border py-3"
        >
          <span className="min-w-0 text-sm font-semibold leading-5 break-words text-base-content">
            {finding.name}
          </span>
          <span
            className={cx(
              "shrink-0 text-[13px] font-semibold leading-[18px]",
              findingStates[finding.status].tone,
            )}
          >
            {findingStates[finding.status].label()}
          </span>
        </li>
      ))}
    </ul>
    <p className="mt-auto pt-5 font-mono text-xs leading-[18px] break-words text-muted">
      {`get_scan_results({ domain: "${domain}", only_failing: true })`}
    </p>
  </aside>
);

/** The install command of the MCP server for one client. */
const ConnectCommand = (): ReactElement | null => {
  const [active, setActive] = useState(mcpPlatforms[0]?.id);
  const platform = mcpPlatforms.find((item) => item.id === active);
  if (platform === undefined) return null;
  return (
    <>
      <div
        role="group"
        aria-label={m.web_choose_your_mcp_client_70ca3b90()}
        className="mt-2.5 flex gap-[22px] border-b border-border"
      >
        {mcpPlatforms.map((item) => {
          const pressed = item.id === active;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={pressed ? "true" : "false"}
              onClick={() => setActive(item.id)}
              className={cx(
                "-mb-px cursor-pointer border-b-2 pb-2.5 text-sm leading-[18px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11",
                pressed
                  ? "border-primary font-semibold text-base-content"
                  : "border-transparent font-medium text-muted hover:text-base-content",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-[12px] bg-base-300 py-2 pr-2 pl-[18px]">
        <code className="min-w-0 flex-1 font-mono text-[13px] leading-5 text-base-content">
          <CommandText command={platform.command} />
        </code>
        <CopyButton
          key={platform.id}
          text={platform.command}
          snippet="command"
          withText
          className="!bg-primary !font-bold !text-primary-content"
        />
      </div>
    </>
  );
};

/** The way to fix the findings with a coding assistant, on the dark panel. */
const AgentPanel = ({
  findings,
  domain,
}: {
  readonly findings: ReadonlyArray<Finding>;
  readonly domain: string;
}): ReactElement => {
  const { title, prompt } = agentTexts(findings, domain);
  return (
    <div
      id="developer-remediation"
      data-theme="dark"
      className="flex flex-col gap-8 rounded-[20px] bg-ink p-5 text-base-content sm:rounded-[24px] sm:p-10 lg:flex-row lg:gap-12"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <h3 className="font-display text-[28px] font-extrabold leading-[108%] tracking-[-0.025em] text-base-content sm:text-[34px]">
          {title}
        </h3>
        <p className="mt-3 max-w-[520px] text-base leading-[155%] text-muted">
          {m.web_connect_isagentready_once_your_agent_fixes_eccd4687()}
        </p>
        <p className="mt-8 text-[15px] font-bold leading-5 text-base-content">
          {m.web_connect_isagentready_once_fcb76d8a()}
        </p>
        <ConnectCommand />
        <p className="mt-7 text-[15px] font-bold leading-5 text-base-content">
          {m.web_then_ask_your_agent_24929bf9()}
        </p>
        <div className="mt-2.5 flex items-center gap-3 rounded-[12px] border border-border py-2 pr-2 pl-[18px]">
          <p className="min-w-0 flex-1 text-lg font-semibold leading-6 break-words text-base-content">
            {`“${prompt}”`}
          </p>
          <CopyButton
            text={prompt}
            withText
            className="border border-border !bg-transparent !text-base-content"
          />
        </div>
      </div>
      <FindingsPanel findings={findings} domain={domain} />
    </div>
  );
};

export const StepCard = ({
  title,
  text,
  className,
  children,
}: {
  readonly title: string;
  readonly text: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <div
    className={cx(
      "flex min-w-0 flex-col gap-1.5 rounded-[20px] border border-border bg-base-200 p-5 sm:p-6",
      className,
    )}
  >
    <h3 className="text-base font-bold leading-[22px] text-base-content">{title}</h3>
    <p className="text-sm leading-[150%] text-muted">{text}</p>
    {children}
  </div>
);

/** `readiness_badge/1`. */
const ReadinessBadge = ({
  domain,
  locale,
  site,
}: {
  readonly domain: string;
  readonly locale: string;
  readonly site: ScanPageSite;
}): ReactElement => {
  const badge = badgeUrl(site, domain);
  const link = scanUrl(site, locale, domain, null);
  return (
    <section id="readiness-badge">
      <ResultDisclosure
        icon="ph-seal-check-bold"
        title={m.default_add_this_badge_to_your_readme_63d4d861()}
        subtitle={m.default_show_the_latest_ranked_grade_and_1b9e26d6()}
      >
        <div className="space-y-4">
          <img
            src={`/badge/${domain}.svg`}
            alt={m.default_ai_readiness_badge_for_domain_707707a6({ domain })}
            height="20"
            className="h-5 w-auto"
          />
          <p className="text-sm text-base-content/80">
            {m.default_the_badge_shows_the_grade_from_4b0c1476()}
          </p>
          <div className="[&>.code-block:last-child]:mb-0">
            <CodeBlock
              code={`[![AI-ready](${badge})](${link})`}
              language="plain"
              title="Markdown"
            />
            <CodeBlock
              code={`<a href="${link}"><img src="${badge}" alt="AI-ready"></a>`}
              language="html"
              title="HTML"
            />
          </div>
        </div>
      </ResultDisclosure>
    </section>
  );
};

/** The skills, the one-off prompt and the ways to share the result. */
const StepCards = ({
  page,
  locale,
  site,
  hasBadge,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly site: ScanPageSite;
  readonly hasBadge: boolean;
}): ReactElement => {
  const skills = skillPlatforms[0];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_340px]">
      {skills !== undefined && (
        <StepCard
          title={m.web_prefer_skills_f8dd41ea()}
          text={m.web_install_the_isagentready_skills_in_claude_09ec130f()}
        >
          <div className="mt-1.5 flex items-start justify-between gap-2">
            <code className="min-w-0 font-mono text-xs leading-[18px] text-base-content">
              <CommandText command={skills.command} />
            </code>
            <CopyButton
              text={skills.command}
              snippet="command"
              size="sm"
              variant="ghost"
              className="-my-3 -mr-3 shrink-0"
            />
          </div>
        </StepCard>
      )}
      <StepCard
        title={m.web_no_mcp_client_ab86e924()}
        text={m.web_copy_a_one_off_prompt_with_ff5b0ed7()}
      >
        <ExportSection page={page} locale={locale} site={site} />
      </StepCard>
      <StepCard
        title={m.web_share_the_result_36a4d7c6()}
        text={
          hasBadge
            ? m.web_get_the_pdf_report_by_email_22dc39c9()
            : m.web_get_the_pdf_report_by_email_b5b8bd47()
        }
      >
        <a
          href="#detailed-report-request"
          className="mt-1.5 inline-flex min-h-6 items-center self-start text-sm font-semibold leading-5 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {hasBadge ? m.web_pdf_and_badge_788b786d() : m.web_pdf_report_40edb4c7()}
        </a>
      </StepCard>
    </div>
  );
};

const linkClass =
  "inline-flex min-h-6 items-center gap-1.5 font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

/** The links to the JSON of the report and to the audit of more pages. */
const ReportLinks = ({
  page,
  report,
  locale,
  site,
}: {
  readonly page: ScanPage;
  readonly report: PageReport | null;
  readonly locale: string;
  readonly site: ScanPageSite;
}): ReactElement => (
  <div className="flex flex-wrap gap-x-6 gap-y-2 px-1 text-sm leading-5">
    {report !== null && !page.snapshot && (
      <a
        href={`/api/v2/scans/${page.domain}/report?locale=${locale}`}
        type="application/json"
        title={m.web_report_contract_version_8b594908({ version: report.contract_version })}
        className={linkClass}
      >
        <span className="ph-download-simple-bold size-4 shrink-0" aria-hidden="true" />
        {m.web_download_the_report_as_json_f0dbece4()}
      </a>
    )}
    {site !== "webmcpaudit" && (
      <a id="site-audit-link" href={`/${locale}/audits`} className={linkClass}>
        {m.default_audit_more_pages_with_a_site_3e0a0272()}
        <span className="ph-arrow-right-bold size-4 shrink-0" aria-hidden="true" />
      </a>
    )}
  </div>
);

const headingOf = (result: Result, site: ScanPageSite): string =>
  site !== "webmcpaudit" && result.overall_score !== null && isHighBand(result.letter_grade)
    ? m.web_keep_it_at_score_49bac5c5({ score: result.overall_score })
    : m.default_next_steps_94bfe0ed();

/** The line next to the heading: what the agent can fix, else what the visitor can do. */
const introOf = (findings: number, hasBadge: boolean): string => {
  if (findings > 0) return m.web_let_your_coding_assistant_fix_what_73f305cf();
  return hasBadge
    ? m.web_export_the_report_share_it_or_f11e0d4a()
    : m.web_export_the_report_or_share_it_e739fb5b();
};

/** `next_steps/1`. A report without findings shows no agent panel. */
export const NextSteps = ({
  page,
  result,
  locale,
  site,
  leadState,
  className,
}: {
  readonly page: ScanPage;
  readonly result: Result;
  readonly locale: string;
  readonly site: ScanPageSite;
  readonly leadState?: LeadFormState | undefined;
  readonly className: string;
}): ReactElement => {
  const findings = findingsOf(result);
  const hasBadge = page.badge_available && site !== "webmcpaudit";
  return (
    <section id="next-steps" aria-labelledby="next-steps-heading" className={className}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <h2 id="next-steps-heading" className={sectionHeading}>
          {headingOf(result, site)}
        </h2>
        <p className={cx(sectionNote, "lg:w-[380px] lg:shrink-0")}>
          {introOf(findings.length, hasBadge)}
        </p>
      </div>
      <div className="mt-6 flex flex-col gap-4 lg:mt-10">
        {findings.length > 0 && <AgentPanel findings={findings} domain={page.domain} />}
        <StepCards page={page} locale={locale} site={site} hasBadge={hasBadge} />
        <div className={cx("grid grid-cols-1 items-start gap-4", hasBadge && "lg:grid-cols-2")}>
          <section className="report-request-section">
            <ResultDisclosure
              id="detailed-report-request"
              icon="ph-file-pdf-bold"
              title={m.default_request_a_detailed_report_2ae6a809()}
              subtitle={m.default_optional_follow_up_with_a_personalized_6260e32b()}
              open={leadState !== undefined}
            >
              <LeadForm
                scanId={page.scan.id}
                domain={page.domain}
                locale={locale}
                site={site}
                initial={leadState}
              />
            </ResultDisclosure>
          </section>
          {hasBadge && <ReadinessBadge domain={page.domain} locale={locale} site={site} />}
        </div>
        <ReportLinks
          page={page}
          report={"contract_version" in result ? result : null}
          locale={locale}
          site={site}
        />
      </div>
    </section>
  );
};
