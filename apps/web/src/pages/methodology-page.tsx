import { m } from "@isagentready/i18n";
import { Badge, type BadgeVariant } from "@isagentready/ui/atoms/badge";
import { Callout } from "@isagentready/ui/atoms/callout";
import { Tabs, TabPanel } from "@isagentready/ui/atoms/tabs";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { Fragment, useState, type ReactElement } from "react";
import {
  categoryLabel,
  evidenceLabel,
  percent,
  profileLabel,
  stageLabel,
  stageSummary,
  strengthLabel,
  strengthSourceLabel,
  strengthVariant,
} from "./methodology-labels.ts";
import type { CheckpointLink, MethodologyPageData } from "../server/methodology.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import { type Head, notFoundHead, pageHead } from "../shell/head.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { localeUrl } from "../shell/site.ts";

const stageIcons: Readonly<Record<string, string>> = {
  find: "ph-magnifying-glass-duotone",
  read: "ph-book-open-text-duotone",
  act: "ph-cursor-click-duotone",
};

const gradeVariant = (grade: string): BadgeVariant =>
  grade === "A+" || grade === "A" || grade === "B" ? "green" : grade === "C" ? "orange" : "red";

const LinkList = ({
  locale,
  items,
}: {
  readonly locale: string;
  readonly items: ReadonlyArray<CheckpointLink>;
}): ReactElement => (
  <>
    {items.map((item, index) => (
      <span key={item.id}>
        {index > 0 && <span>, </span>}
        <TextLink href={`/${locale}/methodology/checkpoints/${item.id}`} size="sm">
          {item.name}
        </TextLink>
      </span>
    ))}
  </>
);

const versionHref = (locale: string, version: string, currentVersion: string): string =>
  version === currentVersion
    ? `/${locale}/methodology`
    : `/${locale}/methodology/${encodeURIComponent(version)}`;

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

/** Document head for a historical methodology version route. */
export const methodologyVersionHead = (
  match: HeadMatch,
  loaderData: MethodologyPageData | null | undefined,
): Head => {
  if (loaderData === undefined || loaderData === null) {
    return notFoundHead(match);
  }
  const site = shellSite(match.context.shell);
  const { version } = loaderData;
  return pageHead(match, {
    pageTitle: `${m.methodology_methodology_0d8d520a()} ${version}`,
    seo: {
      title: `${m.methodology_methodology_0d8d520a()} ${version}`,
      description: m.methodology_how_isagentready_checks_websites_for_ai_c4f701ca(),
      robots: "noindex, follow",
      url: localeUrl(site, match.context.locale, `/methodology/${encodeURIComponent(version)}`),
    },
  });
};

export const MethodologyPage = ({
  context,
  data,
}: {
  readonly context: PageContext;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const [activeStage, setActiveStage] = useState("find");
  const { locale } = context;
  const isHistorical = data.version !== data.currentVersion;
  const checkpointHref = (id: string): string => `/${locale}/methodology/checkpoints/${id}`;

  return (
    <>
      <div className="content-product px-4 sm:px-6 py-16">
        <h1 className="text-editorial-heading text-4xl sm:text-5xl">
          {m.methodology_methodology_0d8d520a()}
        </h1>
        <p className="mt-4 max-w-3xl text-base-content/80">
          {m.methodology_each_checkpoint_has_a_stable_id_e2441cab()}
        </p>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-base-content/70">
          <Badge variant="subtle" size="sm" data-methodology-version="">
            {data.version}
          </Badge>
          <span>{m.methodology_aligned_with_d0efaf83()}</span>
          <TextLink href="https://www.agentready.org/" variant="primary" size="sm">
            {m.methodology_agentready_org_spec_version_895d3bf9({ version: data.specVersion })}
          </TextLink>
        </p>

        {isHistorical && (
          <div className="mt-6 max-w-3xl" data-historical-version="">
            <Callout type="warning">
              <p>
                {m.web_this_is_an_earlier_methodology_version_da1f1af7({
                  version: data.currentVersion,
                })}
              </p>
              <p className="mt-2">
                <TextLink
                  href={`/${locale}/methodology`}
                  variant="primary"
                  size="sm"
                  trailingIcon="ph-arrow-right"
                >
                  {m.methodology_current_version_version_0cd0a48f({ version: data.currentVersion })}
                </TextLink>
              </p>
            </Callout>
          </div>
        )}

        <nav
          aria-label={m.methodology_methodology_0d8d520a()}
          className="mt-6 flex flex-wrap items-center gap-2"
        >
          {(
            [
              ["#methodology-spec", m.methodology_the_spec_f37afee5()],
              ["#scoring", m.methodology_scoring_policy_276ffaf2()],
              ["#changelog", m.methodology_changelog_ca46b7d7()],
            ] as const
          ).map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="inline-flex items-center rounded-full bg-base-content/[0.04] px-3.5 py-1.5 text-xs font-medium text-base-content/75 hover:bg-base-content/[0.08] hover:text-base-content transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="mt-6 max-w-3xl" data-verification-scope="">
          <Callout type="note">
            <p>{m.methodology_scores_do_not_certify_agentready_conformance_aed1792a()}</p>
            <p className="mt-2">{m.methodology_evaluate_find_then_read_then_act_cdd3ad4c()}</p>
          </Callout>
        </div>

        <section aria-labelledby="methodology-spec" className="mt-12 scroll-mt-24">
          <h2 id="methodology-spec" className="text-editorial-heading text-2xl scroll-mt-24">
            {m.methodology_the_spec_f37afee5()}
          </h2>
          <dl className="mt-6 grid gap-4 sm:grid-cols-3" data-stage-list="">
            {data.stages.map((stage) => (
              <Card key={stage} surface="default" size="sm">
                <dt className="flex items-center gap-2 font-display font-bold">
                  <span
                    className={`${stageIcons[stage] ?? "ph-circle-duotone"} size-4 text-primary shrink-0`}
                    aria-hidden="true"
                  />
                  <span>{stageLabel(stage)}</span>
                </dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-base-content/70">
                  {stageSummary(stage)}
                </dd>
              </Card>
            ))}
          </dl>

          <div className="mt-6 space-y-3">
            <ResultDisclosure
              id="methodology-checkpoints"
              icon="ph-list-checks"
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
                  className="mt-4"
                >
                  <ul className="divide-y divide-base-content/[0.07]">
                    {(data.byStage[stage] ?? []).map((definition) => (
                      <li
                        key={definition.id}
                        className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                        data-checkpoint-row={definition.id}
                      >
                        <TextLink href={checkpointHref(definition.id)}>{definition.name}</TextLink>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {definition.arPracticeIds.map((arId) => (
                            <Badge key={arId} variant="outline" size="sm">
                              {arId}
                            </Badge>
                          ))}
                          <Badge variant={strengthVariant(definition.strength)} size="sm">
                            {strengthLabel(definition.strength)}
                          </Badge>
                          <span className="text-xs text-base-content/70">
                            {strengthSourceLabel(definition.strengthSource)}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </TabPanel>
              ))}
            </ResultDisclosure>

            <ResultDisclosure
              id="methodology-legend"
              icon="ph-info"
              title={m.methodology_strength_and_evidence_ca42a118()}
              subtitle={m.methodology_how_to_read_a_checkpoint_f2f0f8e3()}
            >
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt>
                    <Badge variant="coral" size="sm">
                      {strengthLabel("MUST")}
                    </Badge>
                  </dt>
                  <dd className="mt-1">{m.methodology_an_ar_must_is_required_when_d21c0e02()}</dd>
                </div>
                <div>
                  <dt>
                    <Badge variant="teal" size="sm">
                      {strengthLabel("SHOULD")}
                    </Badge>
                  </dt>
                  <dd className="mt-1">
                    {m.methodology_recommended_by_the_mapped_ar_practice_62208b5d()}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Badge variant="subtle" size="sm">
                      {strengthLabel("MAY")}
                    </Badge>
                  </dt>
                  <dd className="mt-1">
                    {m.methodology_optional_absence_alone_is_not_a_1bc1acb2()}
                  </dd>
                </div>
                <div>
                  <dt>
                    <Badge variant="subtle" size="sm">
                      {strengthLabel(null)}
                    </Badge>
                  </dt>
                  <dd className="mt-1">
                    {m.methodology_policy_information_it_has_no_strength_8b23e33a()}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">{evidenceLabel("measured_study")}</dt>
                  <dd className="mt-1">
                    {m.methodology_a_study_measured_the_effect_on_568cc1e8()}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">{evidenceLabel("scanner_data")}</dt>
                  <dd className="mt-1">
                    {m.methodology_scanner_data_shows_adoption_or_failure_74ce0096()}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">{evidenceLabel("recommendation")}</dt>
                  <dd className="mt-1">
                    {m.methodology_a_standard_or_expert_guidance_only_4876d9fe()}
                  </dd>
                </div>
              </dl>
              <p className="mt-4 text-sm text-base-content/70">
                {m.methodology_ar_strengths_come_from_agentready_org_2b95d0fe()}
              </p>
            </ResultDisclosure>

            <ResultDisclosure
              id="methodology-practices"
              icon="ph-books"
              title={m.methodology_agentready_org_practices_0ffb32c9()}
              subtitle={m.methodology_how_our_checkpoints_map_to_the_3a59282d()}
              data-ar-practices=""
            >
              <ul className="divide-y divide-base-content/[0.07] text-sm">
                {data.practices.map((practice) => (
                  <li key={practice.id} className="py-2.5" data-ar-practice={practice.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" size="sm">
                        {practice.id}
                      </Badge>
                      <span className="font-semibold">{practice.name}</span>
                      <Badge
                        variant={strengthVariant(practice.strength)}
                        size="sm"
                        className="ml-auto"
                      >
                        {strengthLabel(practice.strength)}
                      </Badge>
                    </div>
                    <p className="mt-2 text-base-content/80">{practice.scope}</p>
                    <p className="mt-1 text-base-content/70">{practice.limitations}</p>
                    {practice.checkpoints.length > 0 && (
                      <p className="mt-1 text-base-content/70">
                        <LinkList locale={locale} items={practice.checkpoints} />
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </ResultDisclosure>
          </div>
        </section>

        <section id="scoring" aria-labelledby="methodology-scoring" className="mt-12 scroll-mt-24">
          <h2 id="methodology-scoring" className="text-editorial-heading text-2xl">
            {m.methodology_scoring_policy_276ffaf2()}
          </h2>
          <p className="mt-4 max-w-3xl text-base-content/80">
            {data.accessGate !== null
              ? m.web_isagentready_reports_three_purpose_profiles_and_04026e77()
              : m.methodology_the_score_uses_weights_and_points_68c66ca5()}
          </p>

          {data.accessGate !== null && (
            <Card surface="default" size="sm" className="mt-6 max-w-3xl" data-access-gate="">
              <div className="flex items-start gap-3">
                <span
                  className="ph-shield-check-duotone size-5 shrink-0 text-primary mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-base font-bold">
                      {m.web_access_gate_26e4b67c()}
                    </h3>
                    <Badge variant="subtle" size="sm">
                      {data.accessGate.legacyId}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-base-content/80">
                    {m.web_when_the_access_gate_fails_the_7f50fb05()}
                  </p>
                  <p className="mt-2 text-sm">
                    <TextLink
                      href={checkpointHref(data.accessGate.id)}
                      variant="primary"
                      size="sm"
                      trailingIcon="ph-arrow-right"
                    >
                      {data.accessGate.name}
                    </TextLink>
                  </p>
                </div>
              </div>
            </Card>
          )}

          <div className="mt-6">
            <ResultDisclosure
              id="methodology-weights"
              icon="ph-scales"
              title={m.methodology_weights_and_grades_b9599773()}
              subtitle={m.methodology_version_version_579c32cc({ version: data.scoring.version })}
              open
              data-scoring-policy=""
            >
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                {data.scoring.weights.map(({ category, weight }) => (
                  <div
                    key={category}
                    className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5"
                  >
                    <dt className="font-medium">{categoryLabel(category)}</dt>
                    <dd className="font-semibold tabular-nums">{percent(weight)}</dd>
                    <dd
                      className="col-span-2 h-1.5 w-full rounded-full bg-base-content/10 overflow-hidden"
                      aria-hidden="true"
                    >
                      <div
                        className="h-full rounded-full bg-primary/75"
                        style={{ width: `${Math.round(weight * 100)}%` }}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="mt-5 flex flex-wrap gap-2">
                {data.scoring.gradeBands.map((band) => (
                  <Badge key={band.grade} variant={gradeVariant(band.grade)} size="sm">
                    {`${band.grade} ${band.minScore}+`}
                  </Badge>
                ))}
              </div>
              <p className="mt-4 text-sm">
                <TextLink href={`/api/v2/methodology/${data.scoring.version}/scoring`} size="sm">
                  {m.methodology_scoring_document_json_577a2562()}
                </TextLink>
              </p>
            </ResultDisclosure>

            <ResultDisclosure
              id="methodology-profile-mapping"
              icon="ph-funnel"
              title={m.methodology_profile_checkpoint_mapping_f5786608()}
              subtitle={m.methodology_which_checkpoints_count_toward_each_readiness_834ffebd()}
              className="mt-3"
            >
              <dl className="grid gap-4 text-sm md:grid-cols-2">
                {data.profileMapping.map((row) => (
                  <div key={row.profile} data-profile-mapping={row.profile}>
                    <dt className="font-bold">{profileLabel(row.profile)}</dt>
                    {(
                      [
                        ["scored", m.methodology_scored_a2774751(), row.scored],
                        [
                          "experimental",
                          m.methodology_informational_no_score_effect_7c0b35e0(),
                          row.experimental,
                        ],
                      ] as const
                    )
                      .filter(([, , items]) => items.length > 0)
                      .map(([evidence, label, items]) => (
                        <dd
                          key={evidence}
                          className="mt-1 text-base-content/70"
                          data-profile={row.profile}
                          data-evidence={evidence}
                        >
                          <span className="font-semibold">{`${label}: `}</span>
                          {items.map((item, index) => (
                            <Fragment key={item.legacyId}>
                              <span data-checkpoint={item.legacyId}>
                                {index > 0 && <span>, </span>}
                                <TextLink href={checkpointHref(item.id)} size="sm">
                                  {item.legacyId}
                                </TextLink>
                              </span>
                            </Fragment>
                          ))}
                        </dd>
                      ))}
                  </div>
                ))}
              </dl>
            </ResultDisclosure>
          </div>
        </section>

        <section
          id="changelog"
          aria-labelledby="methodology-changelog"
          className="mt-12 scroll-mt-24"
        >
          <h2 id="methodology-changelog" className="text-editorial-heading text-2xl">
            {m.methodology_changelog_ca46b7d7()}
          </h2>
          <div className="mt-6">
            <ResultDisclosure
              id="changelog-versions"
              icon="ph-clock-counter-clockwise"
              title={m.methodology_version_history_946384a9()}
              subtitle={m.methodology_current_version_version_0cd0a48f({
                version: data.currentVersion,
              })}
            >
              <div className="divide-y divide-base-content/[0.07]">
                {data.changelog.map((entry) => (
                  <article
                    key={entry.version}
                    id={`changelog-${entry.version}`}
                    data-changelog-entry={entry.version}
                    className="py-4 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <TextLink
                        href={versionHref(locale, entry.version, data.currentVersion)}
                        variant={entry.version === data.version ? "primary" : "default"}
                        size="sm"
                        aria-current={entry.version === data.version ? "page" : undefined}
                      >
                        <Badge
                          variant={entry.version === data.version ? "teal" : "subtle"}
                          size="sm"
                        >
                          {entry.version}
                        </Badge>
                      </TextLink>
                      <p className="text-sm font-medium text-base-content">{entry.summary}</p>
                    </div>
                    <dl className="mt-3 space-y-2.5 text-sm">
                      {(
                        [
                          [m.methodology_introduced_53b66054(), entry.introduced],
                          [m.methodology_revised_f2794f85(), entry.revised],
                          [m.methodology_retired_91c70c10(), entry.retired],
                        ] as const
                      )
                        .filter(([, ids]) => ids.length > 0)
                        .map(([label, ids]) => (
                          <div key={label}>
                            <dt className="text-xs font-medium text-base-content/65">{label}</dt>
                            <dd className="mt-1 text-base-content/80">
                              <LinkList locale={locale} items={ids} />
                            </dd>
                          </div>
                        ))}
                    </dl>
                  </article>
                ))}
              </div>
            </ResultDisclosure>
          </div>
        </section>
      </div>
      <PageFooter context={context} />
    </>
  );
};
