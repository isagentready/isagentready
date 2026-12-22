/** The exports of a page report: the prompt for a coding assistant, the Markdown and the JSON. */
import { m } from "@isagentready/i18n";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import { AsyncCopyButton } from "@isagentready/ui/core/async-copy-button";
import type { ReactElement } from "react";
import { cx } from "../cx.ts";
import { StepCard } from "../next-steps.tsx";
import { pageScanPath } from "../paths.ts";
import { sectionHeading, sectionNote } from "../report-figures.ts";
import { loadPageScanPrompt } from "../server-functions.ts";

const linkClass =
  "inline-flex min-h-6 items-center gap-1.5 text-sm font-semibold leading-5 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11";

const Download = ({
  href,
  label,
  type,
}: {
  readonly href: string;
  readonly label: string;
  readonly type?: string | undefined;
}): ReactElement => (
  <a href={href} rel="nofollow" type={type} className={linkClass}>
    <span className="ph-download-simple-bold size-4 shrink-0" aria-hidden="true" />
    {label}
  </a>
);

/** Loads the prompt. The promise rejects with the `ApiError` when the prompt does not load. */
const loadPrompt = (page: PageScanView, locale: string): Promise<string> =>
  loadPageScanPrompt({ data: { domain: page.domain, scanId: page.scan.id, locale } }).then(
    (result) => (result.ok ? result.data.text : Promise.reject(result.error)),
  );

/** The prompt for a coding assistant, to copy or to download. */
const PromptCard = ({
  page,
  locale,
}: {
  readonly page: PageScanView;
  readonly locale: string;
}): ReactElement => (
  <StepCard
    title={m.web_fix_it_with_a_coding_assistant_de2695c0()}
    text={m.web_the_prompt_holds_each_finding_of_ff5e8c45()}
  >
    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="[&_button]:h-auto [&_button]:min-h-6 [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-sm [&_button]:font-semibold [&_button]:leading-5 [&_button]:text-primary [&_button]:shadow-none [&_button]:hover:underline pointer-coarse:[&_button]:min-h-11">
        <AsyncCopyButton
          load={() => loadPrompt(page, locale)}
          snippet="report-prompt"
          variant="link"
          success={m.web_prompt_copied_3b3b758b()}
          failure={m.web_could_not_copy_the_prompt_d4d32bdd()}
        >
          {m.web_copy_prompt_b7b898d4()}
        </AsyncCopyButton>
      </div>
      <Download
        href={`${pageScanPath(locale, page.domain, page.scan.id)}?export=prompt`}
        label={m.web_prompt_file_a170515d()}
      />
    </div>
    <p className="text-[13px] leading-[150%] text-muted">
      {m.web_the_prompt_holds_text_from_the_39878dab()}
    </p>
  </StepCard>
);

export const PageNextSteps = ({
  page,
  prompt,
  locale,
}: {
  readonly page: PageScanView;
  /** The report holds a finding that a coding assistant can fix. */
  readonly prompt: boolean;
  readonly locale: string;
}): ReactElement => {
  const path = pageScanPath(locale, page.domain, page.scan.id);
  return (
    <section id="next-steps" aria-labelledby="next-steps-heading" className="mt-16 lg:mt-[88px]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <h2 id="next-steps-heading" className={sectionHeading}>
          {m.default_next_steps_94bfe0ed()}
        </h2>
        {prompt && (
          <p className={cx(sectionNote, "lg:w-[380px] lg:shrink-0")}>
            {m.web_give_the_findings_to_your_coding_965b7923()}
          </p>
        )}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:mt-10">
        {prompt && <PromptCard page={page} locale={locale} />}
        <StepCard
          title={m.web_download_the_report_5279ab36()}
          text={m.web_markdown_to_read_or_to_share_304de597()}
        >
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <Download href={`${path}?export=markdown`} label={m.web_markdown_file_2c131e0c()} />
            <Download
              href={`/api/v2/page-scans/${page.scan.id}?locale=${locale}`}
              label={m.web_json_893d0a61()}
              type="application/json"
            />
          </div>
        </StepCard>
      </div>
    </section>
  );
};
