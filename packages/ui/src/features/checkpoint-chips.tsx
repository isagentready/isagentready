import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Badge, type BadgeVariant } from "../atoms/badge.tsx";
import { TextLink } from "../atoms/text-link.tsx";
import { cx } from "../lib/cx.ts";

export type CheckpointDefinition = {
  readonly arPracticeIds?: ReadonlyArray<string> | undefined;
  readonly stage: string | null;
  readonly strength: string | null;
  readonly strengthSource?: string | null | undefined;
  readonly evidenceType: string | null;
};

export type CheckpointChipsProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children"
> & {
  readonly definition: CheckpointDefinition;
  /** The benchmark aggregate of the checkpoint. */
  readonly aggregate?:
    | { readonly applicableFailRate?: number | null | undefined }
    | null
    | undefined;
  /** The path of the checkpoint detail page. */
  readonly detailPath: string;
  /**
   * The name of the checkpoint. The detail link then has the accessible name "Details" and the
   * name, so a page with many rows has no list of links that all say "Details".
   */
  readonly checkpointName?: string | undefined;
  readonly className?: string | undefined;
};

const stageNames: Readonly<Record<string, () => string>> = {
  find: m.default_find_c62a34f0,
  read: m.default_read_66329e47,
  act: m.default_act_d7ff2701,
};

/** The localized name of a spec stage: `find`, `read` or `act`. */
export const stageName = (stage: string | null | undefined): string =>
  (stageNames[stage ?? ""] ?? m.default_other_6d1bbdaf)();

const strengthNames: Readonly<Record<string, () => string>> = {
  MUST: m.default_must_fe87b35a,
  SHOULD: m.default_should_3e42a140,
  MAY: m.default_may_02c377e8,
};

/** The localized label of a strength. A checkpoint without a strength is informational. */
export const strengthName = (strength: string | null | undefined): string =>
  (strengthNames[strength ?? ""] ?? m.default_info_a6760a47)();

const strengthVariants: Readonly<Record<string, BadgeVariant>> = { MUST: "coral", SHOULD: "teal" };

const evidenceNames: Readonly<Record<string, () => string>> = {
  measured_study: m.default_measured_study_b55c8dde,
  scanner_data: m.default_scanner_data_ff70c7c9,
  recommendation: m.default_recommendation_221be054,
};

/** The localized label of an evidence type. */
export const evidenceTypeName = (type: string | null | undefined): string =>
  (evidenceNames[type ?? ""] ?? m.default_other_6d1bbdaf)();

/** The spec data of one checkpoint as chips, with a link to the detail page. */
export const CheckpointChips = ({
  definition,
  aggregate,
  detailPath,
  checkpointName,
  className,
  ...rest
}: CheckpointChipsProps): ReactElement => {
  const rate = aggregate?.applicableFailRate;
  return (
    <div
      data-checkpoint-chips=""
      className={cx("flex flex-wrap items-center gap-1.5 pt-1", className)}
      {...rest}
    >
      {(definition.arPracticeIds ?? []).map((practice) => (
        <Badge key={practice} variant="outline" size="sm" data-chip="ar">
          {practice}
        </Badge>
      ))}
      <Badge variant="subtle" size="sm" data-chip="stage">
        {stageName(definition.stage)}
      </Badge>
      <Badge
        variant={strengthVariants[definition.strength ?? ""] ?? "subtle"}
        size="sm"
        data-chip="strength"
      >
        {strengthName(definition.strength)}
      </Badge>
      {definition.strengthSource === "isagentready_policy" && (
        <Badge variant="subtle" size="sm" data-chip="strength-source">
          {m.methodology_isagentready_priority_465c2285()}
        </Badge>
      )}
      <Badge variant="subtle" size="sm" data-chip="evidence">
        {evidenceTypeName(definition.evidenceType)}
      </Badge>
      {typeof rate === "number" && (
        <Badge variant="subtle" size="sm" data-chip="fail-rate">
          {m.default_rate_of_sites_fail_17b997c0({ rate: Math.round(rate * 100) })}
        </Badge>
      )}
      <TextLink
        href={detailPath}
        variant="primary"
        size="sm"
        trailingIcon="ph-arrow-right-bold"
        className="ml-auto"
        data-checkpoint-detail-link=""
        aria-label={
          checkpointName === undefined
            ? undefined
            : `${m.default_details_6ed9c8a3()}: ${checkpointName}`
        }
      >
        {m.default_details_6ed9c8a3()}
      </TextLink>
    </div>
  );
};
