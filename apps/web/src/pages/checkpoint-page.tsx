/** The page of one checkpoint: why it matters, how to fix it, how to verify it, and its details. */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";
import type { CheckpointLink, CheckpointPageData } from "../server/methodology.ts";
import { InfoNote } from "./info-note.tsx";
import { InkCode, InkCommand } from "./ink-code.tsx";
import { MetaBar } from "./meta-bar.tsx";
import {
  categoryLabel,
  evidenceLabel,
  mappingLabel,
  scoreRoleLabel,
  stageLabel,
  strengthLabel,
  strengthSourceLabel,
} from "./methodology-labels.ts";
import { PageIntro, productPageClass } from "./page-intro.tsx";
import { catalogTool, type ToolKey } from "./tools/copy.ts";

type Definition = CheckpointPageData["definition"];

const cardClass = "rounded-[20px] border border-border bg-base-200";

const headingClass =
  "scroll-mt-28 font-display text-2xl leading-7 font-extrabold tracking-[-0.02em] text-base-content sm:text-[28px] sm:leading-8";

const cardHeadingClass =
  "scroll-mt-28 font-display text-2xl leading-7 font-extrabold tracking-[-0.02em] text-base-content";

/** `code_language/1`: the language of the code block, or `plain`. */
const codeLanguage = (language: string | null): "json" | "html" | "javascript" | "plain" =>
  language === "json" || language === "html" || language === "javascript" ? language : "plain";

/** The free tool that tests a checkpoint, by its legacy id. */
const checkpointTools: Readonly<Record<string, ToolKey>> = {
  "1.1": "robots",
  "1.2": "robots",
  "1.4": "llms",
  "2.1": "structured-data",
  "2.2": "structured-data",
  "ia.site-identity-schema": "structured-data",
  "2.3": "structured-data",
  "2.4": "structured-data",
  "2.6": "structured-data",
  "2.7": "structured-data",
  "2.8": "structured-data",
};

const present = (value: string | null): value is string => value !== null && value !== "";

/** A label in the middle of a sentence or a list. */
const inline = (label: string): string => `${label.charAt(0).toLowerCase()}${label.slice(1)}`;

const jumpLinks = [
  ["#checkpoint-why", m.methodology_why_it_matters_a013e77a],
  ["#checkpoint-fix", m.methodology_how_to_fix_it_c6a57080],
  ["#checkpoint-verify", m.methodology_verify_0c32eb9e],
  ["#checkpoint-details", m.methodology_details_6ed9c8a3],
] as const;

export const CheckpointHeader = ({
  locale,
  definition,
}: {
  readonly locale: string;
  readonly definition: Definition;
}): ReactElement => {
  const facts = [
    inline(evidenceLabel(definition.evidenceType)),
    ...(definition.category === null ? [] : [categoryLabel(definition.category)]),
  ];
  return (
    <>
      <PageIntro
        trail={[
          { label: m.default_home_5f47dfe0(), href: `/${locale}/` },
          { label: m.methodology_methodology_0d8d520a(), href: `/${locale}/methodology` },
        ]}
        current={definition.name}
        headingId="checkpoint-heading"
        title={definition.name}
        lead={definition.why}
      />
      <MetaBar
        pill={
          definition.id === definition.legacyId
            ? definition.id
            : `${definition.id} (${definition.legacyId})`
        }
        linksLabel={m.web_on_this_page_19c98a95()}
        links={jumpLinks.map(([href, label]) => ({ href, label: label() }))}
      >
        <span className="text-sm leading-5 text-muted" data-checkpoint-facts="">
          {`${m.web_stage_stage_00d2a3d4({ stage: stageLabel(definition.stage) })}, `}
          <span className="font-semibold text-base-content">
            {strengthLabel(definition.strength)}
          </span>
          {`, ${facts.join(", ")}`}
        </span>
      </MetaBar>
    </>
  );
};

const VerificationScope = ({
  practices,
}: {
  readonly practices: CheckpointPageData["practices"];
}): ReactElement => (
  <div
    className={`flex flex-col gap-3 rounded-2xl! p-5 text-sm leading-5 text-muted ${cardClass}`}
    data-verification-scope=""
  >
    <p>{m.methodology_scores_do_not_certify_agentready_conformance_aed1792a()}</p>
    {practices.map((practice) => (
      <p key={practice.id}>
        <span className="font-mono text-xs font-medium text-base-content">
          {`${practice.id}: `}
        </span>
        {practice.limitations}
      </p>
    ))}
  </div>
);

export const RetiredNote = ({
  locale,
  retired,
  replacedBy,
}: {
  readonly locale?: string | undefined;
  readonly retired: string | null;
  readonly replacedBy?: CheckpointLink | null | undefined;
}): ReactElement | null =>
  retired === null ? null : (
    <div data-retired-note="">
      <InfoNote
        text={m.methodology_this_checkpoint_is_retired_since_date_f4c4caf6({ date: retired })}
        link={
          replacedBy === null || replacedBy === undefined || locale === undefined
            ? null
            : {
                href: `/${locale}/methodology/checkpoints/${replacedBy.id}`,
                label: replacedBy.name,
              }
        }
      />
    </div>
  );

const WhySection = ({ why }: { readonly why: string }): ReactElement => (
  <section aria-labelledby="checkpoint-why" className="flex flex-col gap-3 sm:px-1">
    <h2 id="checkpoint-why" className={headingClass}>
      {m.methodology_why_it_matters_a013e77a()}
    </h2>
    <p className="max-w-[680px] text-base leading-[26px] text-base-content/80">{why}</p>
  </section>
);

const FixStep = ({
  index,
  step,
}: {
  readonly index: number;
  readonly step: Definition["fix"]["steps"][number];
}): ReactElement => (
  <li className="flex gap-3.5">
    <span
      className="size-7 shrink-0 rounded-full bg-ink text-center font-mono text-[13px] leading-7 text-ink-content tabular-nums"
      aria-hidden="true"
    >
      {index + 1}
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
      <p className="text-[15px] leading-6 text-base-content">{step.action}</p>
      {present(step.codeExample) && (
        <InkCode code={step.codeExample} language={codeLanguage(step.language)} />
      )}
    </div>
  </li>
);

const ToolRow = ({
  locale,
  toolKey,
}: {
  readonly locale: string;
  readonly toolKey: ToolKey;
}): ReactElement => {
  const tool = catalogTool(toolKey);
  return (
    <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[12px] bg-base-300 px-4 py-3.5">
      <span className="text-[15px] leading-5 font-semibold text-base-content">
        {m.methodology_test_it_with_the_free_tool_ee20f317()}
      </span>
      <TextLink
        href={`/${locale}${tool.path}`}
        variant="primary"
        size="sm"
        trailingIcon="ph-arrow-right-bold"
        className="leading-5 font-bold"
      >
        {tool.title()}
      </TextLink>
    </p>
  );
};

export const FixSection = ({
  locale,
  definition,
}: {
  readonly locale: string;
  readonly definition: Definition;
}): ReactElement => {
  const toolKey = checkpointTools[definition.legacyId];
  return (
    <section
      aria-labelledby="checkpoint-fix"
      className={`flex flex-col gap-[18px] p-5 sm:p-7 ${cardClass}`}
    >
      <h2 id="checkpoint-fix" className={headingClass}>
        {m.methodology_how_to_fix_it_c6a57080()}
      </h2>
      <p className="text-base leading-6 font-medium text-base-content">{definition.fix.summary}</p>
      <ol className="flex flex-col gap-[18px]" data-fix-steps="">
        {definition.fix.steps.map((step, index) => (
          <FixStep key={step.action} index={index} step={step} />
        ))}
      </ol>
      {toolKey !== undefined && <ToolRow locale={locale} toolKey={toolKey} />}
    </section>
  );
};

export const VerifySection = ({
  verify,
}: {
  readonly verify: Definition["verify"];
}): ReactElement => (
  <section
    aria-labelledby="checkpoint-verify"
    data-theme="dark"
    className="flex flex-col gap-3 rounded-[20px] bg-ink! p-5 sm:p-7"
  >
    <h2 id="checkpoint-verify" className={cardHeadingClass}>
      {m.methodology_verify_0c32eb9e()}
    </h2>
    {present(verify.command) && (
      <div className="flex flex-col gap-3" data-verify-command="">
        <InkCommand command={verify.command} tone="plain" />
        <p className="text-sm leading-[22px] text-[#c3c7d0]">
          {m.methodology_expected_expect_e3078f87({ expect: verify.expect ?? "" })}
        </p>
      </div>
    )}
    <p className="text-sm leading-5 font-bold text-primary">
      {m.methodology_run_a_new_scan_for_this_863040ff()}
    </p>
    <InkCommand command={verify.rescan} tone="plain" />
  </section>
);

const Fact = ({
  label,
  mono = false,
  children,
}: {
  readonly label: string;
  readonly mono?: boolean | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex flex-col justify-between gap-x-6 gap-y-1 border-b border-border py-2.5 last:border-b-0 sm:flex-row">
    <dt className="shrink-0 text-sm leading-5 text-muted">{label}</dt>
    <dd
      className={`min-w-0 leading-5 break-words text-base-content sm:text-right ${
        mono ? "font-mono text-[13px]" : "text-sm font-semibold"
      }`}
    >
      {children}
    </dd>
  </div>
);

const factLinkClass = "text-primary underline decoration-1 underline-offset-[3px]";

const LifecycleFact = ({
  lifecycle,
}: {
  readonly lifecycle: Definition["lifecycle"];
}): ReactElement =>
  lifecycle.revised.length === 0 ? (
    <Fact label={m.methodology_introduced_53b66054()} mono>
      {lifecycle.introduced}
    </Fact>
  ) : (
    <Fact label={m.web_introduced_and_revised_1a7b8451()} mono>
      {m.web_introduced_revised_revised_36c89363({
        introduced: lifecycle.introduced,
        revised: lifecycle.revised.join(", "),
      })}
    </Fact>
  );

export const DetailsSection = ({
  definition,
}: {
  readonly definition: Definition;
}): ReactElement => {
  const { arPracticeIds, evidenceSource } = definition;
  const mapping = mappingLabel(definition.arMapping);
  return (
    <section
      aria-labelledby="checkpoint-details"
      data-checkpoint-details=""
      className={`flex flex-col gap-3 px-5 py-6 sm:px-7 ${cardClass}`}
    >
      <h2 id="checkpoint-details" className={cardHeadingClass}>
        {m.methodology_details_6ed9c8a3()}
      </h2>
      <dl className="flex flex-col">
        <Fact label={m.web_strength_c3422216()}>
          {`${strengthLabel(definition.strength)}, ${strengthSourceLabel(definition.strengthSource)}`}
        </Fact>
        <Fact label={m.methodology_ar_mapping_3a290c62()}>
          {arPracticeIds.length === 0 ? mapping : [...arPracticeIds, inline(mapping)].join(", ")}
        </Fact>
        {evidenceSource !== null && (
          <Fact label={m.methodology_evidence_source_0290c087()}>
            <Link href={evidenceSource.url} className={factLinkClass}>
              {evidenceSource.title}
            </Link>
          </Fact>
        )}
        <Fact label={m.methodology_score_role_7d2ddb31()}>
          {scoreRoleLabel(definition.scoreRole)}
        </Fact>
        <LifecycleFact lifecycle={definition.lifecycle} />
        <Fact label={m.methodology_methodology_version_0502a0c2()} mono>
          {`${definition.methodologyVersion}, `}
          <a href={`/api/v2/checkpoints/${definition.id}`} className={factLinkClass}>
            {m.methodology_checkpoint_data_json_56acb240()}
          </a>
        </Fact>
      </dl>
    </section>
  );
};

const ReferencesSection = ({
  references,
}: {
  readonly references: Definition["references"];
}): ReactElement | null =>
  references.length === 0 ? null : (
    <section aria-labelledby="checkpoint-references" className="flex flex-col gap-2.5">
      <h2
        id="checkpoint-references"
        className="font-display text-2xl leading-[30px] font-bold tracking-[-0.01em] text-base-content"
      >
        {m.web_references_8b8933f1()}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-3">
        {references.map((reference) => (
          <li key={reference.url} className="flex">
            <Link
              href={reference.url}
              className="min-w-0 flex-1 rounded-[12px] border border-border bg-base-200 px-4 py-3.5 text-sm leading-5 font-semibold break-words text-base-content transition-colors duration-150 hover:border-base-content/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {reference.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );

/** `failRate` is the benchmark line of the checkpoint. It renders nothing without benchmark data. */
export const CheckpointPage = ({
  locale,
  data,
  failRate,
}: {
  readonly locale: string;
  readonly data: CheckpointPageData;
  readonly failRate: ReactNode;
}): ReactElement => {
  const { definition, practices } = data;
  return (
    <div className={productPageClass}>
      <CheckpointHeader locale={locale} definition={definition} />
      <div className="grid gap-8 pt-2 sm:pt-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {failRate}
          <WhySection why={definition.why} />
          <FixSection locale={locale} definition={definition} />
          <VerifySection verify={definition.verify} />
          <DetailsSection definition={definition} />
          <ReferencesSection references={definition.references} />
        </div>
        <aside className="flex min-w-0 flex-col gap-5">
          <RetiredNote
            locale={locale}
            retired={definition.lifecycle.retired}
            replacedBy={definition.lifecycle.replacedBy}
          />
          <VerificationScope practices={practices} />
        </aside>
      </div>
    </div>
  );
};
