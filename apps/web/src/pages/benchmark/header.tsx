import { m } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { FOCUS, LABEL } from "../compare/parts.tsx";
import { cx } from "../scan/cx.ts";
import { stableIdOf } from "./checkpoint-id.ts";
import { countText, dayText, scoredSites, shareText, windowStartText } from "./numbers.ts";
import { ReportName } from "./title.tsx";

type Props = { readonly report: BenchmarkReportView; readonly locale: string };
type Entry = { readonly label: string; readonly value: string };

/** The pass rate of one checkpoint, when the report has it. */
const passRate = (report: BenchmarkReportView, id: string): string | undefined =>
  report.checkpointGroups.flatMap((group) => group.rows).find((row) => stableIdOf(row) === id)
    ?.rates.pass.rate;

const statsOf = ({ report, locale }: Props): ReadonlyArray<Entry> => {
  const entries: ReadonlyArray<{ readonly label: string; readonly value: string | null }> = [
    {
      label: m.web_reached_a_score_12c12a6a(),
      value: shareText(scoredSites(report), report.completedScans, locale),
    },
    { label: m.web_ship_llms_txt_5761fbb5(), value: passRate(report, "ia.llms-txt") ?? null },
    { label: m.web_publish_openapi_fc4f7d82(), value: passRate(report, "ia.openapi") ?? null },
  ];
  return entries.flatMap(({ label, value }) =>
    value === null || value === "-" ? [] : [{ label, value }],
  );
};

const cohortText = ({ report, locale }: Props): string =>
  report.cohortMembers === null || report.completedScans === null
    ? "-"
    : m.web_members_members_completed_completed_3e077ff7({
        members: countText(report.cohortMembers, locale),
        completed: countText(report.completedScans, locale),
      });

const windowText = ({ report, locale }: Props): string => {
  const { actualWindowStart: start, actualWindowEnd: end } = report;
  if (start === null || end === null) {
    return "-";
  }
  return start.slice(0, 10) === end.slice(0, 10)
    ? dayText(end, locale)
    : m.web_start_to_end_0a5fd53b({
        start: windowStartText(start, end, locale),
        end: dayText(end, locale),
      });
};

const frameText = (frame: string | null): string =>
  frame === "eligible_previously_submitted_public_sites"
    ? m.web_eligible_previously_submitted_public_sites_231d1e42()
    : (frame ?? "-");

const sampleText = (report: BenchmarkReportView): string =>
  report.samplingFrame === null && report.selectionAlgorithm === null
    ? "-"
    : m.web_version_edition_sample_frame_algorithm_bf0f7ffe({
        version: report.version,
        frame: frameText(report.samplingFrame),
        algorithm: report.selectionAlgorithm ?? "-",
      });

const metadataOf = (props: Props): ReadonlyArray<Entry> => {
  const { report, locale } = props;
  const day = (iso: string | null): string => (iso === null ? "-" : dayText(iso, locale));
  return [
    { label: m.web_cohort_04655656(), value: cohortText(props) },
    { label: m.web_methodology_0d8d520a(), value: report.methodologyVersion },
    { label: m.default_rescan_window_97df551d(), value: windowText(props) },
    {
      label: m.web_sample_b20a1d09(),
      value: sampleText(report),
    },
    { label: m.default_selection_cutoff_805bd7f0(), value: day(report.selectionCutoff) },
    {
      label: m.web_versions_c1504a1a(),
      value: m.web_report_report_cohort_cohort_analysis_analysis_98b1bd0e({
        report: report.version,
        cohort: report.cohortVersion ?? "-",
        analysis: report.analysisVersion,
      }),
    },
    { label: m.default_published_9837e283(), value: day(report.publishedAt) },
  ];
};

const actionClass = cx(
  "relative flex items-center gap-2 rounded-full px-[14px] py-2 text-[13px] font-semibold leading-[17px] text-base-content",
  "after:absolute after:inset-x-0 after:-inset-y-1.5 hover:bg-base-content/5",
  FOCUS,
);

const Metadata = (props: Props & { readonly permanentPath: string }): ReactElement => (
  <section
    aria-labelledby="report-metadata-title"
    className="w-full shrink-0 rounded-[20px] border border-border bg-base-200 px-6 py-[22px] lg:-mt-[22px] lg:w-[400px]"
  >
    <div className="flex items-center justify-between">
      <h2
        id="report-metadata-title"
        className="font-body text-sm font-semibold leading-[18px] tracking-normal text-base-content"
      >
        {m.web_report_metadata_2c72890a()}
      </h2>
      <span className="ph-info size-[15px] text-muted" aria-hidden="true" />
    </div>
    <dl>
      {metadataOf(props).map(({ label, value }) => (
        <div key={label} className="flex items-center gap-3 border-t border-border py-[11px]">
          <dt className={cx(LABEL, "w-[118px] shrink-0 font-medium text-muted")}>{label}</dt>
          <dd className="min-w-0 break-words text-sm font-semibold leading-[18px] text-base-content">
            {value}
          </dd>
        </div>
      ))}
    </dl>
    <div className="mt-[14px] flex flex-wrap gap-x-2 gap-y-3">
      <Link
        href={props.permanentPath}
        className={cx(actionClass, "shadow-[inset_0_0_0_1px_var(--field-border)]")}
      >
        <span className="ph-link-bold size-[14px]" aria-hidden="true" />
        {m.default_permanent_report_url_3246cb66()}
      </Link>
      <Link
        href={`/${props.locale}/methodology`}
        className={cx(actionClass, "shadow-[inset_0_0_0_1px_var(--color-border)]")}
      >
        <span className="ph-book-open-bold size-[14px]" aria-hidden="true" />
        {m.default_read_the_methodology_29720e1f()}
      </Link>
    </div>
  </section>
);

/** The title, the main numbers and the metadata of a published report. */
export const ReportHeader = (props: Props & { readonly permanentPath: string }): ReactElement => {
  const { report, locale } = props;
  return (
    <div className="flex flex-col items-start gap-8 lg:flex-row lg:gap-10">
      <div className="min-w-0 grow">
        <h1 className="font-display text-[40px] font-extrabold leading-[1.02] tracking-[-0.03em] text-base-content md:text-[60px] lg:text-[80px] lg:leading-[0.92] lg:tracking-[-0.045em]">
          <ReportName />
        </h1>
        <p className="mt-5 max-w-[600px] font-body text-lg leading-[155%] text-muted">
          {m.default_this_report_describes_a_fixed_sample_0eaca66b()}
          {report.completedScans !== null && (
            <>
              {" "}
              {m.web_scored_of_the_completed_completed_rescans_82a0e0d5({
                scored: countText(scoredSites(report), locale),
                completed: countText(report.completedScans, locale),
              })}
            </>
          )}
        </p>
        <dl className="mt-8 flex flex-wrap gap-x-10 gap-y-5">
          {statsOf(props).map(({ label, value }) => (
            <div key={label} className="flex flex-col-reverse justify-end gap-1.5">
              <dt className={cx(LABEL, "font-medium text-muted")}>{label}</dt>
              <dd className="font-display text-[36px] font-extrabold leading-none tracking-[-0.03em] text-base-content">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <Metadata {...props} />
    </div>
  );
};
