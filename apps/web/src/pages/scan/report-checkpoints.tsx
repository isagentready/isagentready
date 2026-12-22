/**
 * Every checkpoint of a 4.0 report in its category, with the profile filter, the result filter and
 * the notice for a link to a checkpoint that a filter hid.
 */
import { m } from "@isagentready/i18n";
import { CategorySection } from "@isagentready/ui/features/category-section";
import { ProfileFilter, type ProfileOption } from "@isagentready/ui/features/profile-filter";
import { SegmentedFilter } from "@isagentready/ui/features/segmented-filter";
import type { ReactElement, ReactNode } from "react";
import { CheckpointResult } from "./checkpoint-detail.tsx";
import { profileLabel } from "./copy.ts";
import { MoreRows } from "./more-rows.tsx";
import {
  categoryDesign,
  reasonText,
  reportGradeBand,
  stepDesign,
  type PageCategory,
  type PageCheckpoint,
  type PageReport,
  type ReportResults,
} from "./report-copy.ts";
import {
  allCheckpoints,
  categoryPoints,
  checkpointLine,
  countResults,
  resultTexts,
  sectionHeading,
} from "./report-figures.ts";

type Status = PageCheckpoint["status"];
export type StatusFilter = "all" | Status;

/** The notice for a link to a checkpoint that the result filter hid. */
export type ClearedFilter = { readonly checkpoint: string; readonly filter: Status };

/** The filters on the checkpoints, and how to change them. */
export type CheckpointView = {
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  readonly status: StatusFilter;
  readonly onStatus: (status: StatusFilter) => void;
  readonly cleared: ClearedFilter | null;
};

/** The order of the checkpoint rows and of the result filter. */
const statusOrder: ReadonlyArray<Status> = ["fail", "partial", "pass", "skip", "not_measured"];

const statusLabels: Readonly<Record<StatusFilter, () => string>> = {
  all: m.web_all_be0bca06,
  fail: m.web_fail_36964a8f,
  partial: m.web_partial_6fc229a0,
  pass: m.web_pass_cbacfc16,
  skip: m.web_skip_fcab8728,
  not_measured: m.web_not_measured_0f06cd50,
};

/** The purpose profiles of a report. */
type ProfileReport = Pick<
  PageReport,
  "profiles" | "profile_checkpoints" | "overall_score" | "categories"
>;

/** The checkpoints under the profile filter. */
const inProfile = (
  profiles: ProfileReport | null,
  checkpoints: ReadonlyArray<PageCheckpoint>,
  lens: string | null,
): ReadonlyArray<PageCheckpoint> => {
  if (lens === null || profiles === null) return checkpoints;
  const ids = profiles.profile_checkpoints[lens] ?? [];
  return checkpoints.filter((checkpoint) => ids.includes(checkpoint.checkpoint_id));
};

/** The checkpoints in the order of their result. The sort keeps the report order inside a result. */
const byResult = (checkpoints: ReadonlyArray<PageCheckpoint>): ReadonlyArray<PageCheckpoint> =>
  checkpoints.toSorted(
    (left, right) => statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status),
  );

const categorySummary = (
  category: PageCategory,
  checkpoints: ReadonlyArray<PageCheckpoint>,
): string | null => {
  if (category.state === "not_applicable") {
    return category.id === "agent_interfaces"
      ? m.web_not_applicable_no_api_or_mcp_f509a453()
      : null;
  }
  if (category.state === "unavailable") {
    return reasonText(category.unavailable_reason) ?? m.default_unavailable_71d96937();
  }
  const counts = countResults(checkpoints);
  if (counts.pass === checkpoints.length) {
    return m.web_count_pass_all_checks_passed_e875ef4e({ count: counts.pass });
  }
  return [
    m.web_count_pass_00422012({ count: counts.pass }),
    m.web_count_partial_caef8594({ count: counts.partial }),
    m.web_count_fail_4c42379b({ count: counts.fail }),
    ...resultTexts(counts, ["skip", "not_measured"]),
  ].join(", ");
};

/** The number of rows that a category shows before "Show all checks". */
const shownRows = 5;
/** The number of categories that start open without a filter. */
const openCategories = 2;

/** The text in place of the points. A scored category without public points shows no text. */
const stateTexts: Readonly<Partial<Record<PageCategory["state"], () => string>>> = {
  not_applicable: m.default_not_applicable_71bf4fd9,
  unavailable: m.default_unavailable_71d96937,
};

const CategoryResult = ({
  category,
  checkpoints,
  step,
  index,
  filtered,
  opened,
}: {
  readonly category: PageCategory;
  readonly checkpoints: ReadonlyArray<PageCheckpoint>;
  readonly step: string;
  readonly index: number;
  readonly filtered: boolean;
  /** The checkpoint that a link opened. */
  readonly opened: string | null;
}): ReactElement => {
  const shown = filtered ? checkpoints : checkpoints.slice(0, shownRows);
  const hidden = checkpoints.slice(shown.length);
  const open = filtered || index <= openCategories;
  const first =
    open && !filtered
      ? shown.find((item) => item.status === "partial" || item.status === "fail")
      : undefined;
  const row = (checkpoint: PageCheckpoint): ReactElement => {
    const linked = checkpoint.checkpoint_id === opened;
    return (
      <CheckpointResult
        key={checkpoint.checkpoint_id}
        checkpoint={checkpoint}
        category={category.label}
        open={linked || checkpoint === first}
        className={
          linked ? "my-3 rounded-[14px] border-2 border-primary px-4 last:border-b-2" : undefined
        }
      />
    );
  };
  return (
    <CategorySection
      id={`cat-${category.id}`}
      open={open}
      label={category.label}
      category={categoryDesign(category.id).tone}
      points={categoryPoints(category)}
      state={stateTexts[category.state]?.() ?? null}
      failureSummary={categorySummary(category, category.checkpoints)}
      index={index}
      step={step}
      attributes={{ "data-category-state": category.state }}
    >
      {shown.map(row)}
      {hidden.length > 0 && (
        <MoreRows
          summary={m.web_count_more_check_results_0a768cad({
            count: hidden.length,
            results: resultTexts(countResults(hidden), statusOrder).join(", "),
          })}
          action={m.web_show_all_count_checks_49952a5e({ count: checkpoints.length })}
          className="sm:px-5"
        >
          {hidden.map(row)}
        </MoreRows>
      )}
    </CategorySection>
  );
};

type Profile = PageReport["profiles"][keyof PageReport["profiles"]];

const profileOption = (id: string, profile: Profile): ProfileOption => {
  const available = profile.state === "scored" && profile.score !== null;
  return {
    id,
    label: profileLabel(id),
    note:
      profile.state === "not_applicable"
        ? m.web_no_applicable_checks_74fb475e()
        : m.web_purpose_profile_c02e2f0e(),
    value:
      available && profile.score !== null
        ? String(profile.score)
        : profile.state === "not_applicable"
          ? m.default_n_a_2a62c25b()
          : m.default_unavailable_71d96937(),
    band: reportGradeBand(profile.grade) ?? null,
    available,
  };
};

/** What the pressed profile does, or why a profile cannot filter the results. */
const profileNote = (report: ProfileReport, lens: string | null, domain: string): string => {
  const score = report.overall_score ?? 0;
  if (lens !== null) {
    return m.web_profile_highlights_the_count_check_in_bb6829e5({
      profile: profileLabel(lens),
      count: inProfile(report, allCheckpoints(report), lens).length,
      score,
    });
  }
  const missing = Object.entries(report.profiles).find(
    ([, profile]) => profile.state === "not_applicable",
  );
  return missing === undefined
    ? m.web_select_a_profile_to_see_only_332ed486({ score })
    : m.web_profile_has_no_applicable_checks_on_5965174d({
        profile: profileLabel(missing[0]),
        domain,
        score,
      });
};

const Profiles = ({
  report,
  domain,
  view,
  children,
}: {
  readonly report: ProfileReport;
  readonly domain: string;
  readonly view: CheckpointView;
  /** The result filter, on the line of the note. */
  readonly children: ReactNode;
}): ReactElement => (
  <div
    id="report-profiles"
    data-readiness-profiles=""
    data-active-profile-filter={view.lens ?? undefined}
    className="flex flex-col gap-2.5 sm:gap-3"
  >
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <ProfileFilter
        label={m.web_filter_the_detailed_results_by_profile_1f061ee0()}
        active={view.lens}
        onSelect={view.onLens}
        profiles={Object.entries(report.profiles).map(([id, profile]) =>
          profileOption(id, profile),
        )}
        className="max-sm:-mx-4 max-sm:max-w-[100vw] max-sm:overflow-x-auto max-sm:px-5 max-sm:py-0.5"
      />
      {view.lens !== null && (
        <button
          type="button"
          onClick={() => view.onLens(null)}
          className="cursor-pointer text-[13px] font-semibold leading-4 text-base-content underline decoration-1 underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          {m.web_clear_profile_094b82e1()}
        </button>
      )}
    </div>
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <p
        role="status"
        className="flex items-start gap-2 text-[13px] leading-[18px] text-muted max-sm:px-1"
      >
        <span
          className="ph-info-bold mt-[2px] size-3.5 shrink-0 max-sm:hidden"
          aria-hidden="true"
        />
        {profileNote(report, view.lens, domain)}
      </p>
      {children}
    </div>
  </div>
);

/** The notice for a link to a checkpoint that the result filter hid. */
const ClearedNotice = ({
  cleared,
  onStatus,
}: {
  readonly cleared: ClearedFilter;
  readonly onStatus: CheckpointView["onStatus"];
}): ReactElement => {
  const filter = statusLabels[cleared.filter]();
  return (
    <div
      role="status"
      data-cleared-filter=""
      className="flex flex-wrap items-center gap-3 rounded-[20px] border border-border bg-score-high-tint px-5 py-3.5 text-sm leading-[18px] text-base-content sm:px-6"
    >
      <span className="ph-link-bold size-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">
        {m.web_opened_id_the_filter_filter_hid_7ebd7581({ id: cleared.checkpoint, filter })}
      </span>
      <button
        type="button"
        onClick={() => onStatus(cleared.filter)}
        className="cursor-pointer font-semibold text-primary underline decoration-1 underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
      >
        {m.web_show_only_filter_again_d419da15({ filter })}
      </button>
    </div>
  );
};

const ResultFilter = ({
  checkpoints,
  view,
}: {
  readonly checkpoints: ReadonlyArray<PageCheckpoint>;
  readonly view: CheckpointView;
}): ReactElement => {
  const counts = countResults(checkpoints);
  const statuses = statusOrder.filter((status) => status !== "not_measured" || counts[status] > 0);
  return (
    <SegmentedFilter
      label={m.web_filter_the_checkpoints_by_result_80082943()}
      active={view.status}
      onSelect={view.onStatus}
      options={[
        { value: "all", label: statusLabels.all(), count: checkpoints.length },
        ...statuses.map((status) => ({
          value: status,
          label: statusLabels[status](),
          count: counts[status],
        })),
      ]}
      data-status-filter=""
      className="shrink-0 self-start lg:self-end"
    />
  );
};

/** The categories grouped by the step of the agent, each with its checkpoints. */
const Categories = ({
  report,
  profiles,
  view,
}: {
  readonly report: ReportResults;
  readonly profiles: ProfileReport | null;
  readonly view: CheckpointView;
}): ReactElement => {
  const filtered = view.lens !== null || view.status !== "all";
  const matching = (category: PageCategory): ReadonlyArray<PageCheckpoint> =>
    byResult(inProfile(profiles, category.checkpoints, view.lens)).filter(
      (checkpoint) => view.status === "all" || checkpoint.status === view.status,
    );
  const groups = report.journey
    .map((step) => ({
      step: step.step,
      categories: report.categories
        .map((category, index) => ({ category, index: index + 1, rows: matching(category) }))
        .filter(
          ({ category, rows }) =>
            step.categories.includes(category.id) && (!filtered || rows.length > 0),
        ),
    }))
    .filter((group) => group.categories.length > 0);
  if (groups.length === 0) {
    return (
      <p className="rounded-[20px] border border-border bg-base-200 px-5 py-6 text-sm text-muted sm:px-[26px]">
        {m.web_no_checkpoint_has_this_result_c0e28cbf()}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2.5 sm:gap-3.5">
      {groups.map((group) => (
        <div
          key={group.step}
          data-journey-group={group.step}
          className="flex flex-col gap-2.5 sm:gap-3.5"
        >
          <h3 className="sr-only">{stepDesign[group.step].label()}</h3>
          {group.categories.map(({ category, index, rows }) => (
            <CategoryResult
              key={`${category.id}-${view.lens ?? "all"}-${view.status}`}
              category={category}
              checkpoints={rows}
              step={stepDesign[group.step].label()}
              index={index}
              filtered={filtered}
              opened={view.cleared?.checkpoint ?? null}
            />
          ))}
        </div>
      ))}
    </div>
  );
};

/** Every checkpoint of the score, with its evidence. */
export const DetailedResults = ({
  report,
  profiles,
  domain,
  view,
  className,
}: {
  readonly report: ReportResults;
  /** The report whose profiles filter the checkpoints. `null` shows no profile filter. */
  readonly profiles: ProfileReport | null;
  readonly domain: string;
  readonly view: CheckpointView;
  readonly className: string;
}): ReactElement => {
  const filter = (
    <ResultFilter
      checkpoints={inProfile(profiles, allCheckpoints(report), view.lens)}
      view={view}
    />
  );
  return (
    <section id="category-results" className={className}>
      <div className="flex flex-col gap-4 sm:gap-[22px]">
        <div className="flex flex-col gap-2 max-sm:px-1 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
          <h2 className={sectionHeading}>{m.web_every_checkpoint_with_evidence_3f71f0f5()}</h2>
          <p className="text-[13px] leading-[18px] text-muted">{checkpointLine(report)}</p>
        </div>
        {profiles !== null ? (
          <Profiles report={profiles} domain={domain} view={view}>
            {filter}
          </Profiles>
        ) : (
          filter
        )}
        {view.cleared !== null && <ClearedNotice cleared={view.cleared} onStatus={view.onStatus} />}
        <Categories report={report} profiles={profiles} view={view} />
      </div>
    </section>
  );
};
