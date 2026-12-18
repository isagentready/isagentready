/** The spec section: the three stages, the strengths, the checkpoints and the AR practices. */
import { m } from "@isagentready/i18n";
import { Badge, type BadgeVariant } from "@isagentready/ui/atoms/badge";
import { TabPanel, Tabs } from "@isagentready/ui/atoms/tabs";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { useState, type ReactElement } from "react";
import type { MethodologyPageData } from "../../server/methodology.ts";
import {
  evidenceLabel,
  stageLabel,
  stageSummary,
  strengthLabel,
  strengthSourceLabel,
  strengthVariant,
} from "../methodology-labels.ts";
import { SectionIntro } from "../page-intro.tsx";
import { checkpointHref, CheckpointLinks, MethodDisclosure } from "./parts.tsx";

/** The first and the last AR practice of a stage, for example `AR-FIND-01 to AR-FIND-04`. */
const practiceRange = (practices: MethodologyPageData["practices"], stage: string): string => {
  const ids = practices
    .map((practice) => practice.id)
    .filter((id) => id.startsWith(`AR-${stage.toUpperCase()}-`));
  const first = ids[0] ?? "";
  const last = ids.at(-1) ?? "";
  return first === last ? first : m.web_from_to_to_95bd1eaf({ from: first, to: last });
};

const strengthMeanings = [
  ["MUST", m.web_required_when_applicable_fd9a2283],
  ["SHOULD", m.web_recommended_e467256e],
  ["MAY", m.web_optional_12494b63],
  [null, m.web_no_strength_f9c724e9],
] as const;

const StrengthCard = (): ReactElement => (
  <div
    data-verification-scope=""
    className="flex flex-col gap-2 rounded-2xl border border-border bg-base-200 px-[18px] py-4 lg:w-[320px] lg:shrink-0"
  >
    <h3 className="text-[15px] leading-5 font-semibold text-base-content">
      {m.web_strength_c3422216()}
    </h3>
    <p className="text-[13px] leading-5 text-base-content">
      {strengthMeanings.map(([strength, meaning]) => (
        <span key={strength}>
          <b className="font-bold">{strengthLabel(strength)}</b>
          {`: ${meaning()}. `}
        </span>
      ))}
    </p>
    <p className="text-xs leading-[18px] text-muted">
      {m.methodology_scores_do_not_certify_agentready_conformance_aed1792a()}
    </p>
  </div>
);

const CheckpointList = ({
  locale,
  data,
}: {
  readonly locale: string;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const [activeStage, setActiveStage] = useState("find");
  return (
    <MethodDisclosure
      id="methodology-checkpoints"
      title={m.methodology_checkpoints_7542a476()}
      subtitle={m.methodology_grouped_by_stage_371e3f9e()}
      open
      data-checkpoint-lists=""
    >
      <Tabs
        id="methodology-stage-tabs"
        mode="tabs"
        ariaLabel={m.methodology_stages_be7ee844()}
        active={activeStage}
        onChange={setActiveStage}
        className="w-fit max-w-full bg-base-300!"
        tabs={data.stages.map((stage) => ({
          id: stage,
          label: stageLabel(stage),
          badge: String(data.byStage[stage]?.length ?? 0),
        }))}
      />
      {data.stages.map((stage) => (
        <TabPanel
          key={stage}
          tabsId="methodology-stage-tabs"
          tab={stage}
          active={stage === activeStage}
          className="mt-3"
        >
          <ul className="divide-y divide-border">
            {(data.byStage[stage] ?? []).map((definition) => (
              <li
                key={definition.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                data-checkpoint-row={definition.id}
              >
                <TextLink href={checkpointHref(locale, definition.id)}>{definition.name}</TextLink>
                <span className="flex flex-wrap items-center gap-1.5">
                  {definition.arPracticeIds.map((arId) => (
                    <Badge key={arId} variant="outline" size="sm">
                      {arId}
                    </Badge>
                  ))}
                  <Badge variant={strengthVariant(definition.strength)} size="sm">
                    {strengthLabel(definition.strength)}
                  </Badge>
                  <span className="text-xs text-muted">
                    {strengthSourceLabel(definition.strengthSource)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </TabPanel>
      ))}
    </MethodDisclosure>
  );
};

type StrengthEntry = {
  readonly strength: string | null;
  readonly variant: BadgeVariant;
  readonly text: () => string;
};

const strengthLegend: ReadonlyArray<StrengthEntry> = [
  {
    strength: "MUST",
    variant: "coral",
    text: m.methodology_an_ar_must_is_required_when_d21c0e02,
  },
  {
    strength: "SHOULD",
    variant: "teal",
    text: m.methodology_recommended_by_the_mapped_ar_practice_62208b5d,
  },
  {
    strength: "MAY",
    variant: "subtle",
    text: m.methodology_optional_absence_alone_is_not_a_1bc1acb2,
  },
  {
    strength: null,
    variant: "subtle",
    text: m.methodology_policy_information_it_has_no_strength_8b23e33a,
  },
];

const evidenceLegend = [
  ["measured_study", m.methodology_a_study_measured_the_effect_on_568cc1e8],
  ["scanner_data", m.methodology_scanner_data_shows_adoption_or_failure_74ce0096],
  ["recommendation", m.methodology_a_standard_or_expert_guidance_only_4876d9fe],
] as const;

const Legend = (): ReactElement => (
  <MethodDisclosure
    id="methodology-legend"
    title={m.methodology_strength_and_evidence_ca42a118()}
    subtitle={m.methodology_how_to_read_a_checkpoint_f2f0f8e3()}
  >
    <dl className="grid gap-x-8 gap-y-4 text-sm leading-[22px] text-muted sm:grid-cols-2">
      {strengthLegend.map(({ strength, variant, text }) => (
        <div key={strength}>
          <dt>
            <Badge variant={variant} size="sm">
              {strengthLabel(strength)}
            </Badge>
          </dt>
          <dd className="mt-1">{text()}</dd>
        </div>
      ))}
      {evidenceLegend.map(([type, text]) => (
        <div key={type}>
          <dt className="font-semibold text-base-content">{evidenceLabel(type)}</dt>
          <dd className="mt-1">{text()}</dd>
        </div>
      ))}
    </dl>
    <p className="mt-4 text-sm leading-[22px] text-muted">
      {m.methodology_ar_strengths_come_from_agentready_org_2b95d0fe()}
    </p>
  </MethodDisclosure>
);

const Practices = ({
  locale,
  practices,
}: {
  readonly locale: string;
  readonly practices: MethodologyPageData["practices"];
}): ReactElement => (
  <MethodDisclosure
    id="methodology-practices"
    title={m.methodology_agentready_org_practices_0ffb32c9()}
    subtitle={m.methodology_how_our_checkpoints_map_to_the_3a59282d()}
    data-ar-practices=""
  >
    <ul className="divide-y divide-border text-sm leading-[22px] text-muted">
      {practices.map((practice) => (
        <li key={practice.id} className="py-3 first:pt-0 last:pb-0" data-ar-practice={practice.id}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" size="sm">
              {practice.id}
            </Badge>
            <span className="font-semibold text-base-content">{practice.name}</span>
            <Badge variant={strengthVariant(practice.strength)} size="sm" className="ml-auto">
              {strengthLabel(practice.strength)}
            </Badge>
          </div>
          <p className="mt-2 text-base-content">{practice.scope}</p>
          <p className="mt-1">{practice.limitations}</p>
          {practice.checkpoints.length > 0 && (
            <p className="mt-1">
              <CheckpointLinks locale={locale} items={practice.checkpoints} />
            </p>
          )}
        </li>
      ))}
    </ul>
  </MethodDisclosure>
);

export const SpecSection = ({
  locale,
  data,
}: {
  readonly locale: string;
  readonly data: MethodologyPageData;
}): ReactElement => (
  <section aria-labelledby="methodology-spec" className="flex flex-col gap-5 max-sm:pt-4 sm:pt-8">
    <SectionIntro
      headingId="methodology-spec"
      title={m.web_find_then_read_then_act_042a3956()}
      lead={m.methodology_evaluate_find_then_read_then_act_cdd3ad4c()}
    />
    <div className="flex flex-col gap-5 lg:flex-row">
      <dl className="grid min-w-0 flex-1 gap-5 sm:grid-cols-3" data-stage-list="">
        {data.stages.map((stage) => (
          <div key={stage} className="flex flex-col gap-2 border-t border-base-300 pt-4">
            <dt className="font-display text-2xl leading-7 font-extrabold text-base-content">
              {stageLabel(stage)}
            </dt>
            <dd className="text-[15px] leading-6 text-muted">{stageSummary(stage)}</dd>
            <dd className="font-mono text-xs leading-4 text-base-content">
              {practiceRange(data.practices, stage)}
            </dd>
          </div>
        ))}
      </dl>
      <StrengthCard />
    </div>
    <div className="flex flex-col gap-3 pt-3">
      <CheckpointList locale={locale} data={data} />
      <Legend />
      <Practices locale={locale} practices={data.practices} />
    </div>
  </section>
);
