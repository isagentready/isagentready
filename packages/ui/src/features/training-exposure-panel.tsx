import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";
import { CategorySection } from "./category-section.tsx";

export type TrainingCheck = {
  readonly id?: string | undefined;
  readonly name: string;
  readonly status: string;
  readonly details: string;
};

export type TrainingExposurePanelProps = Omit<
  HTMLAttributes<HTMLDetailsElement>,
  "className" | "children"
> & {
  readonly checks: ReadonlyArray<TrainingCheck>;
  readonly summary?: string | null | undefined;
  readonly className?: string | undefined;
};

type Style = {
  readonly icon: string;
  readonly background: string;
  readonly iconColor: string;
  readonly text: string;
  readonly label: () => string;
};

const styles: Readonly<Record<string, Style>> = {
  found: {
    icon: "ph-check-bold",
    background: "bg-success/10",
    iconColor: "text-success",
    text: "text-success",
    label: m.default_found_a4ecc9b5,
  },
  not_found: {
    icon: "ph-minus-bold",
    background: "bg-base-content/5",
    iconColor: "opacity-40",
    text: "text-base-content/65",
    label: m.default_not_found_2f1f40e0,
  },
  partial: {
    icon: "ph-warning-bold",
    background: "bg-warning/10",
    iconColor: "text-warning",
    text: "text-warning",
    label: m.default_partial_6fc229a0,
  },
  unknown: {
    icon: "ph-question-bold",
    background: "bg-base-content/5",
    iconColor: "opacity-40",
    text: "text-base-content/65",
    label: m.default_unknown_fcca9033,
  },
};

const errorStyle: Style = {
  icon: "ph-x-bold",
  background: "bg-error/10",
  iconColor: "text-error",
  text: "text-error",
  label: m.default_error_f96c145b,
};

const Row = ({ check }: { readonly check: TrainingCheck }): ReactElement => {
  const style = styles[check.status] ?? errorStyle;
  return (
    <div className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <div
        className={cx(
          "flex items-center justify-center size-7 rounded-full mt-0.5 shrink-0",
          style.background,
        )}
      >
        <span className={cx(style.icon, "size-3.5", style.iconColor)} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{check.name}</span>
          <Eyebrow as="span" tone="inherit" className={cx("shrink-0", style.text)}>
            {style.label()}
          </Eyebrow>
        </div>
        <p className="text-xs text-base-content/65 mt-0.5 leading-relaxed">
          {linkify(check.details)}
        </p>
      </div>
    </div>
  );
};

/** The training exposure checks in a category section. They do not affect the score. */
export const TrainingExposurePanel = ({
  checks,
  summary,
  className,
  ...rest
}: TrainingExposurePanelProps): ReactElement => (
  <CategorySection
    {...rest}
    // Like in Phoenix, the fixed id wins over an `id` prop.
    id="cat-training"
    label={m.default_ai_training_exposure_ba65523a()}
    category="training"
    state={m.default_supplemental_2cf3b9cd()}
    subtitle={m.default_does_not_affect_the_readiness_score_83f2d4b1()}
    data-score-effect="none"
    className={className}
  >
    <div className="px-4 py-3">
      {summary !== null && summary !== undefined && (
        <p className="text-sm text-base-content/65 mb-4">{summary}</p>
      )}
      <div className="divide-y divide-base-content/5">
        {checks.map((check) => (
          <Row key={check.name} check={check} />
        ))}
      </div>
    </div>
  </CategorySection>
);
