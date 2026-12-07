/**
 * The benchmark research pages:
 * `/:locale/research/state-of-agent-ready-web` and
 * `/:locale/research/state-of-agent-ready-web/:version`.
 *
 * A port of `IsagentreadyWeb.BenchmarkLive` and `benchmark_live.html.heex`.
 * Every table, metric and limitation renders on the server without JavaScript.
 * The score distribution chart loads D3 lazily on the client, and the stage
 * tabs switch checkpoint panels on click or keyboard navigation.
 */
import { m } from "@isagentready/i18n";
import type {
  BenchmarkCheckpointGroup,
  BenchmarkReportView,
  BenchmarkStageId,
} from "@isagentready/rankings-page/benchmark-model";
import { Badge } from "@isagentready/ui/atoms/badge";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { type Tab, TabPanel, Tabs } from "@isagentready/ui/atoms/tabs";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { BarChart } from "@isagentready/ui/charts";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { useState, type ReactElement } from "react";
import type { BenchmarkLoad } from "../server/benchmark-page.ts";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";

const stageNames: Readonly<Record<BenchmarkStageId, () => string>> = {
  find: m.default_find_c62a34f0,
  read: m.default_read_66329e47,
  act: m.default_act_d7ff2701,
  other: m.default_other_6d1bbdaf,
};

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

const limitationCopy = (code: string): string => {
  const message = limitationMessages.get(code);
  return message === undefined ? code : message();
};

const metadataText = (value: string | number | null): string =>
  value === null ? "-" : String(value);

const rescanWindowText = (start: string | null, end: string | null): string =>
  start !== null && end !== null ? m.web_start_to_end_0a5fd53b({ start, end }) : "-";

const stageTabsOf = (groups: ReadonlyArray<BenchmarkCheckpointGroup>): ReadonlyArray<Tab> =>
  groups.map((group) => ({
    id: group.id,
    label: stageNames[group.id](),
    badge: String(group.rows.length),
  }));

const MetadataField = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): ReactElement => (
  <div className="min-w-0">
    <dt className="text-xs font-medium text-base-content/65">{label}</dt>
    <dd className="mt-1 font-semibold break-words">{value}</dd>
  </div>
);

const BenchmarkMetadata = ({ report }: { readonly report: BenchmarkReportView }): ReactElement => (
  <section
    aria-label={m.default_report_methodology_and_sample_metadata_2b10f434()}
    className="mt-8"
  >
    <Card surface="default" size="md">
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 tabular-nums">
        <MetadataField label={m.default_report_version_2cafe0b9()} value={report.version} />
        <MetadataField
          label={m.default_methodology_version_0502a0c2()}
          value={report.methodologyVersion}
        />
        <MetadataField
          label={m.default_cohort_version_3541230e()}
          value={metadataText(report.cohortVersion)}
        />
        <MetadataField
          label={m.default_analysis_version_9bc122f1()}
          value={report.analysisVersion}
        />
        <MetadataField
          label={m.default_selection_cutoff_805bd7f0()}
          value={metadataText(report.selectionCutoff)}
        />
        <MetadataField
          label={m.default_published_9837e283()}
          value={metadataText(report.publishedAt)}
        />
        <MetadataField
          label={m.default_cohort_members_2f5927dd()}
          value={metadataText(report.cohortMembers)}
        />
        <MetadataField
          label={m.default_completed_scans_262c2242()}
          value={metadataText(report.completedScans)}
        />
        <MetadataField
          label={m.default_rescan_window_97df551d()}
          value={rescanWindowText(report.actualWindowStart, report.actualWindowEnd)}
        />
        <MetadataField
          label={m.default_selection_algorithm_9e8a76da()}
          value={metadataText(report.selectionAlgorithm)}
        />
        <MetadataField
          label={m.default_sampling_frame_b492927f()}
          value={metadataText(report.samplingFrame)}
        />
      </dl>
    </Card>
  </section>
);

const SamplingSection = ({ report }: { readonly report: BenchmarkReportView }): ReactElement => (
  <section className="mt-10" aria-labelledby="sampling-title">
    <h2 id="sampling-title" className="text-editorial-heading text-2xl">
      {m.default_sampling_by_industry_bd4d583f()}
    </h2>
    <Card surface="default" size="sm" className="mt-4">
      <div data-research-table-scroll="" tabIndex={0} className="overflow-x-auto">
        <table
          data-research-table=""
          className="table min-w-[36rem]"
          aria-label={m.default_sampling_frame_by_industry_table_79cc33c2()}
        >
          <thead>
            <tr>
              <th>{m.default_industry_c7d9cec1()}</th>
              <th className="text-right">{m.default_requested_3eece3dd()}</th>
              <th className="text-right">{m.default_selected_c22e5822()}</th>
              <th className="text-right">{m.default_eligible_fec72426()}</th>
            </tr>
          </thead>
          <tbody>
            {report.stratumRows.map((row) => (
              <tr key={row.stratum} className="hover:bg-base-content/[0.03]">
                <td className="font-medium">{row.stratum}</td>
                <td className="text-right tabular-nums">{metadataText(row.requested)}</td>
                <td className="text-right tabular-nums">{metadataText(row.actual)}</td>
                <td className="text-right tabular-nums">{metadataText(row.eligible)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  </section>
);

const AttritionSection = ({ report }: { readonly report: BenchmarkReportView }): ReactElement => (
  <section className="mt-10" aria-labelledby="attrition-title">
    <h2 id="attrition-title" className="text-editorial-heading text-2xl">
      {m.default_completion_and_attrition_4732a9f0()}
    </h2>
    <div className="mt-4 space-y-4">
      <Card surface="default" size="sm">
        <div data-research-table-scroll="" tabIndex={0} className="overflow-x-auto">
          <table
            data-research-table=""
            className="table min-w-[28rem]"
            aria-label={m.default_completion_and_attrition_table_7f91b4d4()}
          >
            <thead>
              <tr>
                <th>{m.default_outcome_049ef361()}</th>
                <th className="text-right">{m.default_sites_6a7b7c31()}</th>
              </tr>
            </thead>
            <tbody>
              {report.attritionRows.map((row) => (
                <tr key={row.key} className="hover:bg-base-content/[0.03]">
                  <td className="font-medium">{row.key}</td>
                  <td className="text-right tabular-nums">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {report.reasonRows.length > 0 && (
        <Card surface="default" size="sm">
          <div data-research-table-scroll="" tabIndex={0} className="overflow-x-auto">
            <table
              data-research-table=""
              className="table min-w-[28rem]"
              aria-label={m.default_attrition_reason_table_ddf62e3f()}
            >
              <thead>
                <tr>
                  <th>{m.default_reason_code_0b2e3864()}</th>
                  <th className="text-right">{m.default_sites_6a7b7c31()}</th>
                </tr>
              </thead>
              <tbody>
                {report.reasonRows.map((row) => (
                  <tr key={row.key} className="hover:bg-base-content/[0.03]">
                    <td className="font-medium">{row.key}</td>
                    <td className="text-right tabular-nums">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  </section>
);

const DistributionSection = ({
  report,
}: {
  readonly report: BenchmarkReportView;
}): ReactElement => (
  <section className="mt-10" aria-labelledby="profile-distribution-title">
    <h2 id="profile-distribution-title" className="text-editorial-heading text-2xl">
      {m.default_profile_score_distribution_a6bb2680()}
    </h2>
    <Card surface="default" size="md" className="mt-4">
      <BarChart id="benchmark-profile-distribution" data={report.scoreBins} showValues />
    </Card>
    <Card surface="default" size="sm" className="mt-4">
      <div data-research-table-scroll="" tabIndex={0} className="overflow-x-auto">
        <table
          data-research-table=""
          className="table min-w-[28rem]"
          aria-label={m.default_profile_score_distribution_table_92320584()}
        >
          <thead>
            <tr>
              <th>{m.default_score_range_eb49a2ea()}</th>
              <th className="text-right">{m.default_completed_sites_426d0e74()}</th>
            </tr>
          </thead>
          <tbody>
            {report.scoreBins.map((bin) => (
              <tr key={bin.label} className="hover:bg-base-content/[0.03]">
                <td className="font-medium tabular-nums">{bin.label}</td>
                <td className="text-right tabular-nums">{bin.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  </section>
);

const StatusHeader = ({
  dotClass,
  label,
}: {
  readonly dotClass: string;
  readonly label: string;
}): ReactElement => (
  <th className="text-right">
    <span className="inline-flex items-center justify-end gap-1.5">
      <span className={`size-2 rounded-full ${dotClass}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  </th>
);

const CheckpointsSection = ({
  groups,
}: {
  readonly groups: ReadonlyArray<BenchmarkCheckpointGroup>;
}): ReactElement | null => {
  const [activeStage, setActiveStage] = useState<BenchmarkStageId>(groups[0]?.id ?? "find");
  if (!groups.some((group) => group.rows.length > 0)) {
    return null;
  }
  const current = groups.some((group) => group.id === activeStage)
    ? activeStage
    : (groups[0]?.id ?? "find");
  const selectStage = (tab: string): void => {
    const matched = groups.find((group) => group.id === tab);
    if (matched !== undefined) {
      setActiveStage(matched.id);
    }
  };
  return (
    <section className="mt-10" aria-labelledby="checkpoints-title">
      <h2 id="checkpoints-title" className="text-editorial-heading text-2xl">
        {m.default_stable_checkpoint_outcomes_5397cd9b()}
      </h2>
      <Tabs
        id="research-stage-tabs"
        mode="tabs"
        ariaLabel={m.default_stages_be7ee844()}
        active={current}
        tabs={stageTabsOf(groups)}
        onChange={selectStage}
        className="mt-4"
      />
      <p className="mt-3 text-sm text-base-content/70">
        {m.default_each_cell_shows_the_site_count_b4f6e69b()}
      </p>
      {groups.map((group) => (
        <TabPanel
          key={group.id}
          tabsId="research-stage-tabs"
          tab={group.id}
          active={group.id === current}
        >
          <Card surface="default" size="sm" className="mt-4">
            <div data-research-table-scroll="" tabIndex={0} className="overflow-x-auto">
              <table
                data-research-table=""
                data-stage={group.id}
                className="table min-w-[36rem]"
                aria-label={m.default_stable_checkpoint_outcome_rates_table_d0cdfcb9()}
              >
                <thead>
                  <tr>
                    <th>{m.default_checkpoint_58f0eb01()}</th>
                    <StatusHeader dotClass="bg-success" label={m.default_passed_6928f697()} />
                    <StatusHeader dotClass="bg-warning" label={m.default_partial_6fc229a0()} />
                    <StatusHeader dotClass="bg-error" label={m.default_failed_312c054e()} />
                    <StatusHeader
                      dotClass="bg-base-content/40"
                      label={m.default_skipped_39ee0b09()}
                    />
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr
                      key={row.id}
                      data-checkpoint-row={row.id}
                      className="hover:bg-base-content/[0.03]"
                    >
                      <td>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {row.path === null ? (
                            <span>{row.name}</span>
                          ) : (
                            <TextLink href={row.path}>{row.name}</TextLink>
                          )}
                          {row.arIds.map((arId) => (
                            <Badge key={arId} variant="outline" size="sm">
                              {arId}
                            </Badge>
                          ))}
                        </span>
                      </td>
                      <td className="text-right tabular-nums" data-status="pass">
                        {row.rates.pass.count}{" "}
                        <span className="text-base-content/65">({row.rates.pass.rate})</span>
                      </td>
                      <td className="text-right tabular-nums" data-status="partial">
                        {row.rates.partial.count}{" "}
                        <span className="text-base-content/65">({row.rates.partial.rate})</span>
                      </td>
                      <td className="text-right tabular-nums" data-status="fail">
                        {row.rates.fail.count}{" "}
                        <span className="text-base-content/65">({row.rates.fail.rate})</span>
                      </td>
                      <td className="text-right tabular-nums" data-status="skip">
                        {row.rates.skip.count}{" "}
                        <span className="text-base-content/65">({row.rates.skip.rate})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </TabPanel>
      ))}
    </section>
  );
};

const BenchmarkEmpty = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <div className="content-product px-4 sm:px-6 py-12 sm:py-16">
      <DisplayHeading level="h1" size="md" editorial>
        {m.default_state_of_the_agent_ready_web_bf288b5b()}
      </DisplayHeading>
      <EmptyState
        icon="ph-chart-line-up"
        headingLevel="h2"
        title={m.default_research_report_coming_soon_9ba915e2()}
        description={m.default_the_latest_research_report_is_not_cd5f0712()}
        editorial
        className="mt-8 rounded-[1.25rem] border border-base-content/10 bg-base-200/50 px-6"
      >
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="primary" href={`/${context.locale}/rankings`}>
            {m.default_explore_current_rankings_652a1d6a()}
          </Button>
          <Button variant="outline" href={`/${context.locale}/methodology`}>
            {m.default_read_the_methodology_29720e1f()}
          </Button>
        </div>
      </EmptyState>
    </div>
    <PageFooter context={context} />
  </>
);

const BenchmarkReportPage = ({
  context,
  report,
}: {
  readonly context: PageContext;
  readonly report: BenchmarkReportView;
}): ReactElement => {
  const permanentPath = `/${context.locale}/research/state-of-agent-ready-web/${encodeURIComponent(report.version)}`;
  return (
    <>
      <div className="content-product px-4 sm:px-6 py-12 sm:py-16">
        <DisplayHeading level="h1" size="md" editorial>
          {m.default_state_of_the_agent_ready_web_bf288b5b()}
        </DisplayHeading>
        <p className="mt-4 max-w-3xl leading-relaxed text-base-content/80">
          {m.default_this_report_describes_a_fixed_sample_0eaca66b()}
        </p>
        <BenchmarkMetadata report={report} />
        <SamplingSection report={report} />
        <AttritionSection report={report} />
        <DistributionSection report={report} />
        <CheckpointsSection key={report.version} groups={report.checkpointGroups} />
        <section className="mt-10" aria-labelledby="limitations-title">
          <h2 id="limitations-title" className="text-editorial-heading text-2xl">
            {m.default_limitations_015c3204()}
          </h2>
          <Card surface="default" size="md" className="mt-4">
            <ul className="max-w-3xl list-disc space-y-2 pl-6 leading-relaxed text-base-content/80">
              {report.limitations.map((code, index) => (
                <li key={`${code}-${index}`}>{limitationCopy(code)}</li>
              ))}
            </ul>
          </Card>
        </section>
        <p className="mt-10">
          <TextLink href={permanentPath}>{m.default_permanent_report_url_3246cb66()}</TextLink>
        </p>
      </div>
      <PageFooter context={context} />
    </>
  );
};

const BenchmarkUnavailable = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <section className="content-product px-4 sm:px-6 py-16">
      <AlertCard
        editorial
        headingLevel="h1"
        icon="ph-warning-bold"
        iconColor="error"
        title={m.web_could_not_load_the_research_report_6e910161()}
        description={m.default_something_went_wrong_please_try_refreshing_f2830ace()}
      />
    </section>
    <PageFooter context={context} />
  </>
);

const isLoad = (value: unknown): value is BenchmarkLoad =>
  typeof value === "object" && value !== null && "kind" in value;

/** Route component for the benchmark research index and version routes. */
export const BenchmarkRouteView = ({
  context,
  loaded,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
}): ReactElement | null => {
  if (!isLoad(loaded)) {
    return null;
  }
  switch (loaded.kind) {
    case "empty":
      return <BenchmarkEmpty context={context} />;
    case "report":
      return <BenchmarkReportPage context={context} report={loaded.report} />;
    case "not-found":
    case "unavailable":
      return <BenchmarkUnavailable context={context} />;
    default: {
      const exhaustive: never = loaded;
      return exhaustive;
    }
  }
};
