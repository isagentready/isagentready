/**
 * The exports of a completed report: the Markdown of `PublicReport.Markdown` and the prompt of
 * `PublicReport.Prompt` for a coding assistant. Phoenix serves the Markdown only through
 * `Accept: text/markdown` and has no prompt action; the task of this page adds both. The download
 * links work without JavaScript. The copy action loads the prompt only when the visitor asks.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { useState, type ReactElement } from "react";
import { latestPath, snapshotPath } from "./paths.ts";
import { loadScanExport } from "./server-functions.ts";
import { dispatchSnippetCopied } from "@isagentready/ui/usage-events";

type CopyStatus = "idle" | "copied" | "failed";

/** The path of the page with the export query. */
const exportHref = (page: ScanPage, locale: string, format: "markdown" | "prompt"): string =>
  `${page.snapshot ? snapshotPath(locale, page.domain, page.scan.id) : latestPath(locale, page.domain)}?export=${format}`;

const copyPrompt = async (page: ScanPage, locale: string, site: string): Promise<CopyStatus> => {
  const result = await loadScanExport({
    data: {
      domain: page.domain,
      scanId: page.snapshot ? page.scan.id : "",
      compareTo: "",
      locale,
      site,
      format: "prompt",
    },
  }).catch(() => null);
  if (result === null || !result.ok) {
    return "failed";
  }
  return navigator.clipboard.writeText(result.data.text).then(
    (): CopyStatus => "copied",
    (): CopyStatus => "failed",
  );
};

export const ExportSection = ({
  page,
  locale,
  site,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly site: string;
}): ReactElement => {
  const [status, setStatus] = useState<CopyStatus>("idle");
  return (
    <section id="report-exports">
      <ResultDisclosure
        icon="ph-export-bold"
        title={m.web_markdown_or_a_prompt_for_your_cd22eefa()}
        subtitle={m.web_markdown_for_your_notes_or_a_e92de77b()}
      >
        <div className="space-y-4">
          <p className="text-sm text-base-content/80">
            {m.web_the_prompt_holds_text_from_the_39878dab()}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              icon="ph-copy-bold"
              onClick={(event) => {
                // A fixed id only: the prompt holds the scanned domain.
                dispatchSnippetCopied(event.currentTarget, {
                  snippet: "report-prompt",
                  row: undefined,
                });
                void copyPrompt(page, locale, site).then(setStatus);
              }}
            >
              {m.web_copy_the_prompt_2fce9585()}
            </Button>
            <span role="status" aria-live="polite" className="text-sm">
              {status === "copied" && m.web_prompt_copied_3b3b758b()}
              {status === "failed" && m.web_could_not_copy_the_prompt_d4d32bdd()}
            </span>
          </div>
          <ul className="space-y-1 text-sm">
            <li>
              <TextLink
                href={exportHref(page, locale, "prompt")}
                icon="ph-download-simple-bold"
                className="min-h-6"
              >
                {m.web_download_the_prompt_96e0c4a2()}
              </TextLink>
            </li>
            <li>
              <TextLink
                href={exportHref(page, locale, "markdown")}
                icon="ph-download-simple-bold"
                className="min-h-6"
              >
                {m.web_download_markdown_858538ac()}
              </TextLink>
            </li>
          </ul>
        </div>
      </ResultDisclosure>
    </section>
  );
};
