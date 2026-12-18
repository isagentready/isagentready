/** The scoring section: the access gate, the weights, the grade bands and the purpose profiles. */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Link } from "@isagentready/ui/link";
import { Fragment, type ReactElement, type ReactNode } from "react";
import type { MethodologyPageData } from "../../server/methodology.ts";
import { categoryLabel, percent, profileLabel, stageLabel } from "../methodology-labels.ts";
import { SectionIntro } from "../page-intro.tsx";
import { cardClass, checkpointHref, MethodDisclosure } from "./parts.tsx";

type CategoryStyle = {
  readonly color: string;
  /** The stage and the condition of a category. Versions before `2027-01` have none. */
  readonly rule?: { readonly stage: string; readonly condition: () => string };
};

const categoryStyles: Readonly<Record<string, CategoryStyle>> = {
  access_discovery: {
    color: "bg-cat-discovery",
    rule: { stage: "find", condition: m.web_always_applies_d184f3f6 },
  },
  readable_content: {
    color: "bg-cat-semantics",
    rule: { stage: "read", condition: m.web_always_applies_d184f3f6 },
  },
  interaction: {
    color: "bg-cat-interaction",
    rule: { stage: "act", condition: m.web_conditional_only_when_the_page_has_118ab465 },
  },
  agent_interfaces: {
    color: "bg-cat-protocols",
    rule: { stage: "act", condition: m.web_conditional_only_when_the_site_has_de16771e },
  },
  discovery: { color: "bg-cat-discovery" },
  structured_data: { color: "bg-cat-search" },
  semantics: { color: "bg-cat-semantics" },
  agent_protocols: { color: "bg-cat-protocols" },
  security: { color: "bg-cat-security" },
};

const categoryStyle = (category: string): CategoryStyle =>
  categoryStyles[category] ?? { color: "bg-cat-security" };

const bandTones = {
  high: { tint: "bg-score-high-tint", text: "text-score-high-text" },
  mid: { tint: "bg-score-mid-tint", text: "text-score-mid-text" },
  low: { tint: "bg-score-low-tint", text: "text-score-low-text" },
} as const;

const bandTone = (grade: string): (typeof bandTones)[keyof typeof bandTones] => {
  if (grade === "C") {
    return bandTones.mid;
  }
  return grade.startsWith("A") || grade === "B" ? bandTones.high : bandTones.low;
};

const GateRow = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex justify-between gap-4">
    <dt className="text-sm leading-5 text-[#c3c7d0]">{label}</dt>
    <dd className="font-mono text-[13px] leading-5 text-ink-content">{children}</dd>
  </div>
);

const GateCard = ({
  locale,
  gate,
}: {
  readonly locale: string;
  readonly gate: NonNullable<MethodologyPageData["accessGate"]>;
}): ReactElement => (
  <div
    data-access-gate=""
    className="flex flex-col gap-4 rounded-[20px] bg-ink p-5 sm:p-7 lg:w-[340px] lg:shrink-0"
  >
    <h3 className="font-display text-[22px] leading-[26px] font-extrabold tracking-[-0.02em] text-ink-content sm:text-[26px] sm:leading-[30px]">
      {m.web_step_0_can_the_scanner_read_09eab5fd()}
    </h3>
    <p className="text-[15px] leading-6 text-[#c3c7d0]">
      {m.web_when_the_access_gate_fails_the_7f50fb05()}
    </p>
    <dl className="flex flex-col gap-2 border-t border-ink-content/12 pt-4">
      <GateRow label={m.web_gate_checkpoint_c6c9729a()}>
        <Link
          href={checkpointHref(locale, gate.id)}
          aria-label={`${gate.legacyId} ${gate.name}`}
          className="rounded underline decoration-1 underline-offset-[3px] hover:text-card-teal"
        >
          {gate.legacyId}
        </Link>
      </GateRow>
      <GateRow label={m.web_result_on_fail_9c05826d()}>
        <span className="text-brand-coral">{m.web_not_measurable_bd6f7669()}</span>
      </GateRow>
    </dl>
  </div>
);

const WeightRow = ({
  category,
  weight,
}: {
  readonly category: string;
  readonly weight: number;
}): ReactElement => {
  const { color, rule } = categoryStyle(category);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-3 last:border-b-0 sm:flex-nowrap">
      <dt className="flex min-w-0 flex-1 items-center gap-3 text-base leading-5 font-semibold text-base-content sm:w-[246px] sm:flex-none sm:gap-4">
        <span className={`size-2.5 shrink-0 rounded-[3px] ${color}`} aria-hidden="true" />
        {categoryLabel(category)}
      </dt>
      {rule !== undefined && (
        <>
          <dd className="w-14 shrink-0 font-mono text-xs leading-4 tracking-[0.08em] text-muted uppercase max-sm:hidden [&:lang(nl)]:tracking-normal">
            {stageLabel(rule.stage)}
          </dd>
          <dd className="text-sm leading-5 text-muted max-sm:order-last max-sm:w-full max-sm:pl-[22px] sm:flex-1">
            {rule.condition()}
          </dd>
        </>
      )}
      <dd className="ml-auto w-16 shrink-0 text-right font-display text-2xl leading-7 font-extrabold text-base-content tabular-nums">
        {percent(weight)}
      </dd>
    </div>
  );
};

type GradeBand = MethodologyPageData["scoring"]["gradeBands"][number];

/** One tile for each grade, with the scores that it covers. The bands go from high to low. */
const GradeTiles = ({ bands }: { readonly bands: ReadonlyArray<GradeBand> }): ReactElement => (
  <ul className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
    {bands.map((band, index) => {
      const above = bands[index - 1];
      const { tint, text } = bandTone(band.grade);
      return (
        <li
          key={band.grade}
          data-grade-band={band.grade}
          className={`flex flex-1 items-baseline gap-2.5 rounded-[12px] px-3.5 py-3 whitespace-nowrap ${tint}`}
        >
          <span className={`font-display text-[28px] leading-7 font-extrabold ${text}`}>
            {band.grade}
          </span>
          <span className="font-mono text-[13px] leading-4 text-base-content">
            {m.web_from_to_to_95bd1eaf({
              from: band.minScore,
              to: above === undefined ? 100 : above.minScore - 1,
            })}
          </span>
        </li>
      );
    })}
  </ul>
);

const WeightsCard = ({
  scoring,
}: {
  readonly scoring: MethodologyPageData["scoring"];
}): ReactElement => (
  <div
    id="methodology-weights"
    data-scoring-policy=""
    className={`flex min-w-0 flex-1 scroll-mt-28 flex-col gap-5 p-5 sm:p-7 ${cardClass}`}
  >
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
      <h3 className="text-[15px] leading-5 font-semibold text-base-content">
        {m.web_headline_score_count_categories_100_58feea85({ count: scoring.weights.length })}
      </h3>
      <p className="font-mono text-xs leading-4 text-muted">
        {m.methodology_version_version_579c32cc({ version: scoring.version })}
      </p>
    </div>
    <div className="flex h-3.5 gap-[3px] overflow-hidden rounded-full" aria-hidden="true">
      {scoring.weights.map(({ category, weight }) => (
        <div
          key={category}
          className={categoryStyle(category).color}
          style={{ flexGrow: weight * 100, flexBasis: 0 }}
        />
      ))}
    </div>
    <dl className="flex flex-col">
      {scoring.weights.map(({ category, weight }) => (
        <WeightRow key={category} category={category} weight={weight} />
      ))}
    </dl>
    <GradeTiles bands={scoring.gradeBands} />
  </div>
);

const profileRules = [
  ["ai_search_visibility", m.web_all_headline_checkpoints_of_access_and_4f5d32e3],
  ["browser_agent_usability", m.web_1_2_1_5_3_1_794082ff],
  ["api_tool_readiness", m.web_all_of_agent_interfaces_plus_1_7687657b],
] as const;

/** The rule of each purpose profile of `2027-01`. The disclosure below lists the checkpoints. */
const ProfilesCard = (): ReactElement => (
  <div className={`flex min-w-0 flex-1 flex-col gap-4 p-5 sm:p-7 ${cardClass}`}>
    <h3 className="text-[15px] leading-5 font-semibold text-base-content">
      {m.web_purpose_profiles_which_checkpoints_count_toward_d633bd3a()}
    </h3>
    <dl className="flex flex-col">
      {profileRules.map(([profile, rule]) => (
        <div
          key={profile}
          className="flex flex-col gap-x-4 gap-y-1 border-b border-border py-3 last:border-b-0 sm:flex-row"
        >
          <dt className="text-[15px] leading-5 font-semibold text-base-content sm:w-[220px] sm:shrink-0">
            {profileLabel(profile)}
          </dt>
          <dd className="min-w-0 text-sm leading-5 text-muted">{rule()}</dd>
        </div>
      ))}
    </dl>
  </div>
);

const supplementalRoles = [
  ["bonus", m.methodology_bonus_bf556a26, "text-base-content"],
  ["informational", m.methodology_informational_41f01aaa, "text-base-content"],
  ["hygiene", m.scanner_web_security_hygiene_7794a6ec, "text-cat-security"],
  ["usage_preference", m.web_ai_usage_preference_6670d343, "text-base-content"],
] as const;

const SupplementalCard = (): ReactElement => (
  <div className="flex flex-col gap-3.5 rounded-[20px] bg-base-300 p-5 sm:p-7 lg:w-[400px] lg:shrink-0">
    <h3 className="text-[15px] leading-5 font-semibold text-base-content">
      {m.web_supplemental_checks_no_score_effect_fa0144dc()}
    </h3>
    <p className="text-sm leading-[22px] text-muted">
      {m.web_the_score_uses_weights_and_points_e6d5e8fe()}
    </p>
    <ul className="flex flex-wrap gap-2">
      {supplementalRoles.map(([role, label, color]) => (
        <li
          key={role}
          className={`rounded-full bg-white px-3 py-1.5 text-[13px] leading-4 font-semibold dark:bg-base-100 ${color}`}
        >
          {label()}
        </li>
      ))}
    </ul>
  </div>
);

type ProfileRow = MethodologyPageData["profileMapping"][number];

const ProfileCheckpoints = ({
  locale,
  row,
}: {
  readonly locale: string;
  readonly row: ProfileRow;
}): ReactElement => {
  const groups = [
    ["scored", m.methodology_scored_a2774751(), row.scored],
    ["experimental", m.methodology_informational_no_score_effect_7c0b35e0(), row.experimental],
  ] as const;
  return (
    <div data-profile-mapping={row.profile}>
      <dt className="text-[15px] leading-5 font-semibold text-base-content">
        {profileLabel(row.profile)}
      </dt>
      {groups
        .filter(([, , items]) => items.length > 0)
        .map(([evidence, label, items]) => (
          <dd
            key={evidence}
            className="mt-1.5 text-sm leading-[22px] text-muted"
            data-profile={row.profile}
            data-evidence={evidence}
          >
            <span className="font-semibold">{`${label}: `}</span>
            {items.map((item, index) => (
              <Fragment key={item.legacyId}>
                <span data-checkpoint={item.legacyId}>
                  {index > 0 && <span>, </span>}
                  <TextLink href={checkpointHref(locale, item.id)} size="sm">
                    {item.legacyId}
                  </TextLink>
                </span>
              </Fragment>
            ))}
          </dd>
        ))}
    </div>
  );
};

export const ScoringSection = ({
  locale,
  data,
}: {
  readonly locale: string;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const { accessGate, scoring } = data;
  return (
    <section
      id="scoring"
      aria-labelledby="methodology-scoring"
      className="flex scroll-mt-28 flex-col gap-5 max-sm:pt-4 sm:gap-6 sm:pt-8"
    >
      <SectionIntro
        headingId="methodology-scoring"
        title={m.methodology_weights_and_grades_b9599773()}
        lead={
          accessGate === null
            ? m.methodology_the_score_uses_weights_and_points_68c66ca5()
            : m.web_isagentready_reports_three_purpose_profiles_and_04026e77()
        }
      />
      <div className="flex flex-col gap-5 lg:flex-row">
        {accessGate !== null && <GateCard locale={locale} gate={accessGate} />}
        <WeightsCard scoring={scoring} />
      </div>
      {accessGate !== null && (
        <div className="flex flex-col gap-5 lg:flex-row">
          <ProfilesCard />
          <SupplementalCard />
        </div>
      )}
      <MethodDisclosure
        id="methodology-profile-mapping"
        title={m.methodology_profile_checkpoint_mapping_f5786608()}
        subtitle={m.methodology_which_checkpoints_count_toward_each_readiness_834ffebd()}
      >
        <dl className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          {data.profileMapping.map((row) => (
            <ProfileCheckpoints key={row.profile} locale={locale} row={row} />
          ))}
        </dl>
      </MethodDisclosure>
    </section>
  );
};
