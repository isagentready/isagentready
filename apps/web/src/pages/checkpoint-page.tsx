/**
 * The sections of the checkpoint page. A port of `checkpoint_live.html.heex`.
 */
import { PageHeader } from "@isagentready/ui/core/header";
import { m } from "@isagentready/i18n";
import { Badge } from "@isagentready/ui/atoms/badge";
import { Callout } from "@isagentready/ui/atoms/callout";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { CommandBlock } from "@isagentready/ui/features/command-block";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import type { ReactElement, ReactNode } from "react";
import type { CheckpointLink, CheckpointPageData } from "../server/methodology.ts";
import {
  evidenceLabel,
  mappingLabel,
  scoreRoleLabel,
  stageLabel,
  strengthLabel,
  strengthSourceLabel,
  strengthVariant,
} from "./methodology-labels.ts";

type Definition = CheckpointPageData["definition"];

/** `code_language/1`: the language of the code block, or `plain`. */
const codeLanguage = (language: string | null): "json" | "html" | "javascript" | "plain" =>
  language === "json" || language === "html" || language === "javascript" ? language : "plain";

/** The free tool of each legacy checkpoint id, as `@tool_paths`. */
const toolPaths: Readonly<Record<string, string>> = {
  "1.1": "/tools/robots-txt-tester",
  "1.2": "/tools/robots-txt-tester",
  "1.4": "/tools/llms-txt-generator",
  "2.1": "/tools/structured-data-validator",
  "2.2": "/tools/structured-data-validator",
  "ia.site-identity-schema": "/tools/structured-data-validator",
  "2.3": "/tools/structured-data-validator",
  "2.4": "/tools/structured-data-validator",
  "2.6": "/tools/structured-data-validator",
  "2.7": "/tools/structured-data-validator",
  "2.8": "/tools/structured-data-validator",
};

const present = (value: string | null): value is string => value !== null && value !== "";

/** Renders `children` when the condition holds, as the `:if` attribute of HEEx. */
const When = ({
  condition,
  children,
}: {
  readonly condition: boolean;
  readonly children: ReactNode;
}): ReactElement | null => (condition ? <>{children}</> : null);

export const CheckpointHeader = ({
  locale,
  definition,
}: {
  readonly locale: string;
  readonly definition: Definition;
}): ReactElement => (
  <>
    <PageHeader
      kicker={
        <TextLink href={`/${locale}/methodology`} variant="muted" size="sm" icon="ph-arrow-left">
          {m.methodology_methodology_0d8d520a()}
        </TextLink>
      }
    >
      {definition.name}
    </PageHeader>
    <p className="mt-3 font-mono text-sm text-base-content/65">
      {definition.id === definition.legacyId
        ? definition.id
        : `${definition.id} · ${definition.legacyId}`}
    </p>
    <div className="mt-4 flex flex-wrap items-center gap-2" data-checkpoint-badges="">
      <Badge variant="subtle" size="sm">
        {stageLabel(definition.stage)}
      </Badge>
      <Badge variant={strengthVariant(definition.strength)} size="sm">
        {strengthLabel(definition.strength)}
      </Badge>
      <Badge variant="subtle" size="sm">
        {evidenceLabel(definition.evidenceType)}
      </Badge>
      {definition.arPracticeIds.map((arId) => (
        <Badge key={arId} variant="outline" size="sm">
          {arId}
        </Badge>
      ))}
      <span className="text-sm text-base-content/70">
        {strengthSourceLabel(definition.strengthSource)}
      </span>
    </div>
  </>
);

export const VerificationScope = ({
  practices,
}: {
  readonly practices: CheckpointPageData["practices"];
}): ReactElement => (
  <div className="mt-6 max-w-3xl" data-verification-scope="">
    <Callout type="note">
      <p>{m.methodology_scores_do_not_certify_agentready_conformance_aed1792a()}</p>
      {practices.map((practice) => (
        <p key={practice.id} className="mt-2">
          <span className="font-semibold">{`${practice.id}: `}</span>
          {practice.limitations}
        </p>
      ))}
    </Callout>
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
    <div className="mt-6 max-w-3xl" data-retired-note="">
      <Callout type="warning">
        <p>{m.methodology_this_checkpoint_is_retired_since_date_f4c4caf6({ date: retired })}</p>
        {replacedBy !== null && replacedBy !== undefined && locale !== undefined && (
          <p className="mt-2">
            <TextLink
              href={`/${locale}/methodology/checkpoints/${replacedBy.id}`}
              variant="primary"
              size="sm"
              trailingIcon="ph-arrow-right"
            >
              {replacedBy.name}
            </TextLink>
          </p>
        )}
      </Callout>
    </div>
  );

export const WhySection = ({ why }: { readonly why: string }): ReactElement => (
  <section aria-labelledby="checkpoint-why" className="mt-10 max-w-3xl">
    <h2 id="checkpoint-why" className="text-editorial-heading text-2xl">
      {m.methodology_why_it_matters_a013e77a()}
    </h2>
    <p className="mt-3 leading-relaxed text-base-content/80">{why}</p>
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
      className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold tabular-nums text-primary"
      aria-hidden="true"
    >
      {index + 1}
    </span>
    <div className="min-w-0 flex-1">
      <p className="leading-relaxed">{step.action}</p>
      {present(step.codeExample) && (
        <CodeBlock
          code={step.codeExample}
          language={codeLanguage(step.language)}
          className="mt-3"
        />
      )}
    </div>
  </li>
);

export const FixSection = ({
  locale,
  definition,
}: {
  readonly locale: string;
  readonly definition: Definition;
}): ReactElement => {
  const toolPath = toolPaths[definition.legacyId];
  return (
    <section aria-labelledby="checkpoint-fix" className="mt-10 max-w-3xl">
      <h2 id="checkpoint-fix" className="text-editorial-heading text-2xl">
        {m.methodology_how_to_fix_it_c6a57080()}
      </h2>
      <p className="mt-3 leading-relaxed text-base-content/80">{definition.fix.summary}</p>
      <ol className="mt-5 space-y-5" data-fix-steps="">
        {definition.fix.steps.map((step, index) => (
          <FixStep key={step.action} index={index} step={step} />
        ))}
      </ol>
      {toolPath !== undefined && (
        <p className="mt-4">
          <TextLink href={`/${locale}${toolPath}`} variant="primary" trailingIcon="ph-arrow-right">
            {m.methodology_test_it_with_the_free_tool_ee20f317()}
          </TextLink>
        </p>
      )}
    </section>
  );
};

export const VerifySection = ({
  verify,
}: {
  readonly verify: Definition["verify"];
}): ReactElement => (
  <section aria-labelledby="checkpoint-verify" className="mt-10 max-w-3xl">
    <h2 id="checkpoint-verify" className="text-editorial-heading text-2xl">
      {m.methodology_verify_0c32eb9e()}
    </h2>
    {present(verify.command) && (
      <div className="mt-3 space-y-2" data-verify-command="">
        <CommandBlock command={verify.command} />
        <p className="text-sm text-base-content/70">
          {m.methodology_expected_expect_e3078f87({ expect: verify.expect ?? "" })}
        </p>
      </div>
    )}
    <p className="mt-3 text-sm text-base-content/70">
      {m.methodology_run_a_new_scan_for_this_863040ff()}
    </p>
    <CommandBlock command={verify.rescan} className="mt-2" />
  </section>
);

const Fact = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="min-w-0">
    <dt className="text-xs font-medium text-base-content/65">{label}</dt>
    <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
  </div>
);

export const DetailsSection = ({
  definition,
}: {
  readonly definition: Definition;
}): ReactElement => (
  <div className="mt-10 max-w-3xl">
    <ResultDisclosure
      id="checkpoint-details"
      icon="ph-info"
      title={m.methodology_details_6ed9c8a3()}
      subtitle={m.methodology_mapping_lifecycle_and_references_98917ca2()}
      data-checkpoint-details=""
    >
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <Fact label={m.methodology_ar_mapping_3a290c62()}>
          {mappingLabel(definition.arMapping)}
        </Fact>
        {definition.evidenceSource !== null && (
          <Fact label={m.methodology_evidence_source_0290c087()}>
            <TextLink href={definition.evidenceSource.url} size="sm">
              {definition.evidenceSource.title}
            </TextLink>
          </Fact>
        )}
        <Fact label={m.methodology_score_role_7d2ddb31()}>
          {scoreRoleLabel(definition.scoreRole)}
        </Fact>
        <Fact label={m.methodology_introduced_53b66054()}>{definition.lifecycle.introduced}</Fact>
        <When condition={definition.lifecycle.revised.length > 0}>
          <Fact label={m.methodology_revised_f2794f85()}>
            {definition.lifecycle.revised.join(", ")}
          </Fact>
        </When>
        <Fact label={m.methodology_methodology_version_0502a0c2()}>
          {definition.methodologyVersion}
        </Fact>
      </dl>
      <When condition={definition.references.length > 0}>
        <ul className="mt-4 space-y-1 text-sm">
          {definition.references.map((reference) => (
            <li key={reference.url}>
              <TextLink href={reference.url} size="sm">
                {reference.title}
              </TextLink>
            </li>
          ))}
        </ul>
      </When>
      <p className="mt-4 text-sm">
        <TextLink href={`/api/v2/checkpoints/${definition.id}`} size="sm">
          {m.methodology_checkpoint_data_json_56acb240()}
        </TextLink>
      </p>
    </ResultDisclosure>
  </div>
);
