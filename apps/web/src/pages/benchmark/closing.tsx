import { m } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { FOCUS } from "../compare/parts.tsx";
import { cx } from "../scan/cx.ts";

const limitationMessages: ReadonlyMap<string, () => string> = new Map([
  ["self_selection", m.default_the_sample_contains_sites_submitted_to_dd3827a0],
  [
    "public_submission_coverage",
    m.default_only_eligible_previously_submitted_public_sites_9b911a28,
  ],
  ["industry_label_quality", m.default_industry_labels_may_be_missing_broad_e62c1c86],
  [
    "geographic_language_imbalance",
    m.default_the_sample_may_overrepresent_particular_geographies_5b56ea3c,
  ],
  ["automation_blocking", m.default_some_sites_block_automated_rescans_even_8a83e41d],
  ["rescan_attrition", m.default_failed_and_unavailable_rescans_remain_in_e4ec5391],
  ["fixed_sample_not_whole_web", m.default_this_fixed_sample_is_not_an_d10842f2],
]);

const limitationText = (code: string): string => limitationMessages.get(code)?.() ?? code;

export const Limitations = ({
  codes,
}: {
  readonly codes: ReadonlyArray<string>;
}): ReactElement | null =>
  codes.length === 0 ? null : (
    <section
      aria-labelledby="limitations-title"
      className="flex flex-col gap-5 rounded-[20px] border border-border bg-base-200 px-5 py-7 sm:px-8 lg:flex-row lg:gap-12"
    >
      <h2
        id="limitations-title"
        className="shrink-0 font-display text-[28px] font-extrabold leading-[34px] tracking-[-0.02em] text-base-content lg:w-[300px]"
      >
        {m.default_limitations_015c3204()}
      </h2>
      <ul className="flex min-w-0 list-disc flex-col gap-[10px] pl-5 font-body text-[15px] leading-[150%] text-base-content marker:text-muted">
        {[...new Set(codes)].map((code) => (
          <li key={code}>{limitationText(code)}</li>
        ))}
      </ul>
    </section>
  );

const tileTitle =
  "font-display text-lg font-extrabold leading-[22px] tracking-normal text-base-content";

/** Which address to use in a citation: only the address of the edition keeps its content. */
export const Cite = ({
  report,
  latestPath,
  permanentPath,
}: {
  readonly report: BenchmarkReportView;
  readonly latestPath: string;
  readonly permanentPath: string;
}): ReactElement => (
  <section
    aria-labelledby="cite-title"
    className="flex flex-col gap-4 rounded-[20px] border border-border bg-base-200 px-5 py-7 sm:px-8"
  >
    <h2
      id="cite-title"
      className="font-body text-base font-semibold leading-5 tracking-normal text-base-content"
    >
      {m.web_cite_the_edition_not_the_latest_f2f9121b()}
    </h2>
    <div className="grid gap-4 md:grid-cols-2 md:gap-6">
      <div className="flex min-w-0 flex-col gap-2 rounded-[14px] bg-base-100 p-[18px]">
        <h3 className={tileTitle}>{m.web_latest_page_3db1cc0b()}</h3>
        <p className="break-words font-mono text-xs leading-4 text-base-content">{latestPath}</p>
        <p className="text-sm leading-[150%] text-muted">
          {m.web_shows_the_newest_published_edition_the_d785601d()}
        </p>
      </div>
      <div className="flex min-w-0 flex-col items-start gap-2 rounded-[14px] border border-primary/25 bg-score-high-tint p-[18px]">
        <h3 className={tileTitle}>{m.default_permanent_report_url_3246cb66()}</h3>
        <Link
          href={permanentPath}
          className={cx(
            "relative max-w-full break-words font-mono text-xs leading-4 text-primary underline underline-offset-[3px] after:absolute after:inset-x-0 after:-inset-y-3.5",
            FOCUS,
          )}
        >
          {permanentPath}
        </Link>
        <p className="text-sm leading-[150%] text-base-content">
          {m.web_pinned_to_one_immutable_snapshot_of_33ba24d6({ version: report.version })}
        </p>
      </div>
    </div>
  </section>
);
