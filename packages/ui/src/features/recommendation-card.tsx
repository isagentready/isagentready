import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { Badge } from "../atoms/badge.tsx";
import { CodeBlock } from "../atoms/code-block.tsx";
import { Card } from "../cards/card.tsx";
import { cx } from "../lib/cx.ts";
import { detectCodeLanguage, detectCodeTitle, linkify } from "../lib/helpers.tsx";
import { ReferenceList, type Reference } from "./references.tsx";

type Priority = "high" | "medium" | "low";

export type RecommendationCardProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children" | "title"
> & {
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly priority?: Priority | undefined;
  /** The icon. The default is `ph-lightbulb-fill`. */
  readonly icon?: string | undefined;
  /** Why the check matters for AI readiness. */
  readonly why?: string | null | undefined;
  /** A code snippet that shows the fix. */
  readonly codeExample?: string | null | undefined;
  readonly references?: ReadonlyArray<Reference> | undefined;
  /** The heading element of the title. The default `h5` matches Phoenix; a page sets the level of its outline. */
  readonly headingLevel?: "h3" | "h4" | "h5" | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
};

const styles: Readonly<
  Record<
    Priority,
    {
      readonly background: string;
      readonly text: string;
      readonly badge: "coral" | "gold" | "teal";
      readonly label: () => string;
    }
  >
> = {
  high: {
    background: "bg-error/20",
    text: "text-error",
    badge: "coral",
    label: m.default_high_2133ec5f,
  },
  medium: {
    background: "bg-warning/20",
    text: "text-warning",
    badge: "gold",
    label: m.default_medium_a26ffe4c,
  },
  low: {
    background: "bg-success/20",
    text: "text-success",
    badge: "teal",
    label: m.default_low_6c4f26e3,
  },
};

const isPresent = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

/** A recommendation with a priority, an explanation, a code example and sources. */
export const RecommendationCard = ({
  title,
  description,
  priority = "medium",
  icon,
  why,
  codeExample,
  references = [],
  headingLevel: Heading = "h5",
  className,
  children,
  ...rest
}: RecommendationCardProps): ReactElement => {
  const style = styles[priority];
  return (
    <Card variant="subtle" size="sm" className={className} {...rest}>
      <div className="flex items-start gap-3">
        <div
          className={cx(
            "shrink-0 hidden sm:flex items-center justify-center size-8 rounded-full mt-0.5",
            style.background,
          )}
        >
          <span className={cx(icon ?? "ph-lightbulb-fill", "size-4", style.text)} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <Heading className="font-display font-bold text-sm uppercase tracking-wide">
              {title}
            </Heading>
            <Badge variant={style.badge} className="shrink-0">
              {style.label()}
            </Badge>
          </div>
          {isPresent(why) && (
            <div className="mt-2 flex items-start gap-2">
              <span className="ph-info-bold size-3.5 shrink-0 mt-0.5 text-primary" />
              <p className="text-sm text-base-content/80 leading-relaxed">{why}</p>
            </div>
          )}
          {isPresent(description) && (
            <p className="text-sm text-base-content/80 mt-2 leading-relaxed">
              {linkify(description)}
            </p>
          )}
          {isPresent(codeExample) && (
            <div className="mt-3">
              <CodeBlock
                code={codeExample}
                language={detectCodeLanguage(codeExample)}
                title={detectCodeTitle(codeExample)}
              />
            </div>
          )}
          {children !== undefined && children !== null && <div className="mt-3">{children}</div>}
          {references.length > 0 && (
            <div className="mt-3 pt-2 border-t border-base-content/5">
              <ReferenceList references={references} />
            </div>
          )}
        </div>
      </div>
    </Card>
  );
};

export type CheckpointInsightProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children"
> & {
  readonly why?: string | null | undefined;
  readonly references?: ReadonlyArray<Reference> | undefined;
  readonly className?: string | undefined;
};

/** Why a checkpoint matters, with its sources. Without both, nothing renders. */
export const CheckpointInsight = ({
  why,
  references = [],
  className,
  ...rest
}: CheckpointInsightProps): ReactElement | null =>
  !isPresent(why) && references.length === 0 ? null : (
    <div
      className={cx(
        "rounded-xl bg-base-content/[0.03] border border-base-content/5 p-3",
        className,
      )}
      {...rest}
    >
      {isPresent(why) && (
        <div className="flex items-start gap-2">
          <span className="ph-info-bold size-3.5 shrink-0 mt-0.5 opacity-30" />
          <p className="text-sm text-base-content/65 leading-relaxed">{why}</p>
        </div>
      )}
      {references.length > 0 && (
        <div className={cx(isPresent(why) && "mt-2.5 pt-2 border-t border-base-content/5")}>
          <ReferenceList references={references} />
        </div>
      )}
    </div>
  );

export type CheckpointFixProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  /** What to change. */
  readonly description?: string | null | undefined;
  /** Why the check matters for AI readiness. */
  readonly why?: string | null | undefined;
  readonly references?: ReadonlyArray<Reference> | undefined;
  readonly className?: string | undefined;
  /** More detail, for example the fix steps and the verification. */
  readonly children?: ReactNode;
};

/**
 * The fix of a checkpoint inside its open row: the recommendation, why it
 * matters, the steps and the sources. The row already shows the title and
 * the status, so this block has no card and no title of its own.
 */
export const CheckpointFix = ({
  description,
  why,
  references = [],
  className,
  children,
  ...rest
}: CheckpointFixProps): ReactElement => (
  <div data-checkpoint-fix="" className={cx("space-y-3", className)} {...rest}>
    {isPresent(description) && (
      <p className="text-sm leading-relaxed">
        <span
          className="ph-lightbulb-fill mr-1.5 inline-block size-3.5 align-[-2px] text-warning"
          aria-hidden="true"
        />
        {linkify(description)}
      </p>
    )}
    {isPresent(why) && (
      <div className="flex items-start gap-2">
        <span className="ph-info-bold size-3.5 shrink-0 mt-0.5 text-primary" aria-hidden="true" />
        <p className="text-sm text-base-content/80 leading-relaxed">{why}</p>
      </div>
    )}
    {children}
    {references.length > 0 && (
      <div className="pt-2 border-t border-base-content/[0.07]">
        <ReferenceList references={references} />
      </div>
    )}
  </div>
);
