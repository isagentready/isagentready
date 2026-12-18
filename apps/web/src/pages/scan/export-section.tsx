/**
 * The exports of a completed report: the Markdown of `PublicReport.Markdown` and the prompt of
 * `PublicReport.Prompt` for a coding assistant. Phoenix serves the Markdown only through
 * `Accept: text/markdown` and has no prompt action; the task of this page adds both. The download
 * links work without JavaScript. The copy action loads the prompt only when the visitor asks.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { AsyncCopyButton } from "@isagentready/ui/core/async-copy-button";
import type { ReactElement } from "react";
import { latestPath, snapshotPath } from "./paths.ts";
import { loadScanExport } from "./server-functions.ts";

/** The path of the page with the export query. */
const exportHref = (page: ScanPage, locale: string, format: "markdown" | "prompt"): string =>
  `${page.snapshot ? snapshotPath(locale, page.domain, page.scan.id) : latestPath(locale, page.domain)}?export=${format}`;

/** Loads the prompt. The promise rejects with the `ApiError` when the prompt does not load. */
const loadPrompt = (page: ScanPage, locale: string, site: string): Promise<string> =>
  loadScanExport({
    data: {
      domain: page.domain,
      scanId: page.snapshot ? page.scan.id : "",
      compareTo: "",
      locale,
      site,
      format: "prompt",
    },
  }).then((result) => (result.ok ? result.data.text : Promise.reject(result.error)));

const downloads = [
  { format: "prompt", label: m.web_prompt_file_a170515d },
  { format: "markdown", label: m.web_markdown_file_2c131e0c },
] as const;

export const ExportSection = ({
  page,
  locale,
  site,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly site: string;
}): ReactElement => (
  <div id="report-exports" className="mt-1.5 flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="[&_button]:h-auto [&_button]:min-h-6 [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-sm [&_button]:font-semibold [&_button]:leading-5 [&_button]:text-primary [&_button]:shadow-none [&_button]:hover:underline">
        <AsyncCopyButton
          load={() => loadPrompt(page, locale, site)}
          snippet="report-prompt"
          variant="link"
          success={m.web_prompt_copied_3b3b758b()}
          failure={m.web_could_not_copy_the_prompt_d4d32bdd()}
        >
          {m.web_copy_prompt_b7b898d4()}
        </AsyncCopyButton>
      </div>
      {downloads.map((download) => (
        <a
          key={download.format}
          href={exportHref(page, locale, download.format)}
          rel="nofollow"
          className="inline-flex min-h-6 items-center gap-1.5 text-sm font-semibold leading-5 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="ph-download-simple-bold size-4 shrink-0" aria-hidden="true" />
          {download.label()}
        </a>
      ))}
    </div>
    <p className="text-[13px] leading-[150%] text-muted">
      {m.web_the_prompt_holds_text_from_the_39878dab()}
    </p>
  </div>
);
