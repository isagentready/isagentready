import { useEffect, useId, useRef, type ReactElement, type ReactNode } from "react";
import { Badge } from "../atoms/badge.tsx";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { countText, countUp } from "../hooks/count-up.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { Card, type CardProps } from "./card.tsx";

type ChangeType = "positive" | "negative" | "neutral";

export type StatCardProps = Omit<
  CardProps,
  "children" | "title" | "actions" | "footer" | "icon" | "size" | "tag" | "arrow" | "linkLabel"
> & {
  /** The metric label. It renders in uppercase. */
  readonly label: string;
  readonly value: string;
  /** A change, for example `+7.5%`. */
  readonly change?: string | undefined;
  readonly changeType?: ChangeType | undefined;
  readonly icon?: string | undefined;
  readonly secondaryLabel?: string | undefined;
  readonly secondaryValue?: string | undefined;
  readonly secondaryText?: string | undefined;
  readonly animateFrom?: number | undefined;
  /** The target of the count-up animation. Without it, the value does not animate. */
  readonly animateTo?: number | undefined;
  readonly animateDuration?: number | undefined;
  readonly animateFormat?: "comma" | "plain" | undefined;
  readonly animatePrefix?: string | undefined;
  readonly animateSuffix?: string | undefined;
  readonly children?: ReactNode;
};

const changeVariants = { positive: "green", negative: "red", neutral: "default" } as const;

type CountProps = Required<
  Pick<StatCardProps, "animateFrom" | "animateDuration" | "animateFormat">
> &
  Pick<StatCardProps, "animatePrefix" | "animateSuffix"> & { readonly animateTo: number };

const AnimatedValue = ({
  animateFrom,
  animateTo,
  animateDuration,
  animateFormat,
  animatePrefix,
  animateSuffix,
}: CountProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  const id = `stat-${useId()}`;
  useEffect(
    () => mountOn(ref, countUp),
    [animateFrom, animateTo, animateDuration, animateFormat, animatePrefix, animateSuffix],
  );
  return (
    <div
      ref={ref}
      id={id}
      className="text-score text-3xl leading-tight animate-stat-value"
      data-from={animateFrom}
      data-to={animateTo}
      data-duration={animateDuration}
      data-format={animateFormat}
      data-prefix={animatePrefix}
      data-suffix={animateSuffix}
    >
      <span data-count-value="">
        {countText(animateTo, {
          format: animateFormat,
          prefix: animatePrefix,
          suffix: animateSuffix,
        })}
      </span>
    </div>
  );
};

const Secondary = ({
  secondaryLabel,
  secondaryValue,
}: Pick<StatCardProps, "secondaryLabel" | "secondaryValue">): ReactElement | null =>
  secondaryLabel === undefined && secondaryValue === undefined ? null : (
    <div className="mt-4 flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        {secondaryLabel !== undefined && (
          <Eyebrow as="span" tone="muted">
            {secondaryLabel}
          </Eyebrow>
        )}
      </div>
      {secondaryValue !== undefined && <span className="text-score text-xl">{secondaryValue}</span>}
    </div>
  );

const StatHeader = ({
  icon,
  label,
  change,
  changeType,
}: Pick<StatCardProps, "icon" | "label" | "change"> & {
  readonly changeType: ChangeType;
}): ReactElement => (
  <div className="flex items-baseline flex-wrap gap-x-2 gap-y-1 mb-3">
    {icon !== undefined && (
      <span
        className={cx(
          "shrink-0 opacity-80 card-icon-animate group-hover:scale-110 self-center",
          icon,
          "size-5",
        )}
      />
    )}
    <Eyebrow as="span" tone="inherit" className="flex-1">
      {label}
    </Eyebrow>
    {change !== undefined && (
      <Badge className="shrink-0" variant={changeVariants[changeType]}>
        {change}
      </Badge>
    )}
  </div>
);

/** A metric card with a label, a large value and an optional change badge. */
export const StatCard = ({
  label,
  value,
  change,
  changeType = "positive",
  icon,
  secondaryLabel,
  secondaryValue,
  secondaryText,
  animateFrom = 0,
  animateTo,
  animateDuration = 800,
  animateFormat = "comma",
  animatePrefix,
  animateSuffix,
  children,
  ...rest
}: StatCardProps): ReactElement => (
  <Card {...rest}>
    <StatHeader icon={icon} label={label} change={change} changeType={changeType} />
    {animateTo === undefined ? (
      <div className="text-score text-3xl leading-tight animate-stat-value">{value}</div>
    ) : (
      <AnimatedValue
        animateFrom={animateFrom}
        animateTo={animateTo}
        animateDuration={animateDuration}
        animateFormat={animateFormat}
        animatePrefix={animatePrefix}
        animateSuffix={animateSuffix}
      />
    )}
    <Secondary secondaryLabel={secondaryLabel} secondaryValue={secondaryValue} />
    {secondaryText !== undefined && <p className="mt-2 text-sm text-current/80">{secondaryText}</p>}
    {children !== undefined && children !== null && <div className="mt-4">{children}</div>}
  </Card>
);
