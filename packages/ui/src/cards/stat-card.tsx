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
  /** A quiet note on the right of the label, for example a grade or the number of categories. */
  readonly meta?: string | undefined;
  /** The display size of the value. `xl` is the Paper tile treatment. */
  readonly valueSize?: "default" | "xl" | undefined;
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

const valueSizes: Readonly<Record<"default" | "xl", string>> = {
  default: "text-3xl leading-tight",
  xl: "mt-7 text-[48px] leading-[0.9] tracking-[-0.04em] sm:text-[56px]",
};

type CountProps = Required<
  Pick<StatCardProps, "animateFrom" | "animateDuration" | "animateFormat">
> &
  Pick<StatCardProps, "animatePrefix" | "animateSuffix"> & {
    readonly animateTo: number;
    readonly valueClassName: string;
  };

const AnimatedValue = ({
  animateFrom,
  animateTo,
  animateDuration,
  animateFormat,
  animatePrefix,
  animateSuffix,
  valueClassName,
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
      className={cx("text-score animate-stat-value", valueClassName)}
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
  meta,
  change,
  changeType,
  className,
}: Pick<StatCardProps, "icon" | "label" | "meta" | "change"> & {
  readonly changeType: ChangeType;
  readonly className: string;
}): ReactElement => (
  <div className={cx("flex items-baseline flex-wrap gap-x-2 gap-y-1", className)}>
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
    {meta !== undefined && (
      <span className="shrink-0 font-mono text-[10px] font-medium uppercase leading-[12px] tracking-[0.06em] text-muted">
        {meta}
      </span>
    )}
    {change !== undefined && (
      <Badge className="shrink-0" variant={changeVariants[changeType]}>
        {change}
      </Badge>
    )}
  </div>
);

/** The value, which counts up when the caller gives the end of the count. */
const StatValue = ({
  value,
  valueClassName,
  animateFrom = 0,
  animateTo,
  animateDuration = 800,
  animateFormat = "comma",
  animatePrefix,
  animateSuffix,
}: Pick<
  StatCardProps,
  | "value"
  | "animateFrom"
  | "animateTo"
  | "animateDuration"
  | "animateFormat"
  | "animatePrefix"
  | "animateSuffix"
> & { readonly valueClassName: string }): ReactElement =>
  animateTo === undefined ? (
    <div className={cx("text-score", valueClassName)}>{value}</div>
  ) : (
    <AnimatedValue
      animateFrom={animateFrom}
      animateTo={animateTo}
      animateDuration={animateDuration}
      animateFormat={animateFormat}
      animatePrefix={animatePrefix}
      animateSuffix={animateSuffix}
      valueClassName={valueClassName}
    />
  );

const defaultSpacing = { header: "mb-3", footer: "mt-4" };
const largeSpacing = { header: "mb-0", footer: "mt-[18px]" };

/** The text and the content below the value. */
const StatFooter = ({
  secondaryText,
  className,
  children,
}: Pick<StatCardProps, "secondaryText" | "children"> & {
  readonly className: string;
}): ReactElement => (
  <>
    {secondaryText !== undefined && <p className="mt-2 text-sm text-current/80">{secondaryText}</p>}
    {children !== undefined && children !== null && <div className={className}>{children}</div>}
  </>
);

/** A metric card with a label, a large value and an optional change badge. */
export const StatCard = ({
  label,
  value,
  change,
  changeType = "positive",
  icon,
  meta,
  valueSize = "default",
  secondaryLabel,
  secondaryValue,
  secondaryText,
  animateFrom,
  animateTo,
  animateDuration,
  animateFormat,
  animatePrefix,
  animateSuffix,
  children,
  ...rest
}: StatCardProps): ReactElement => {
  const spacing = valueSize === "xl" ? largeSpacing : defaultSpacing;
  return (
    <Card {...rest}>
      <StatHeader
        icon={icon}
        label={label}
        meta={meta}
        change={change}
        changeType={changeType}
        className={spacing.header}
      />
      <StatValue
        value={value}
        valueClassName={valueSizes[valueSize]}
        animateFrom={animateFrom}
        animateTo={animateTo}
        animateDuration={animateDuration}
        animateFormat={animateFormat}
        animatePrefix={animatePrefix}
        animateSuffix={animateSuffix}
      />
      <Secondary secondaryLabel={secondaryLabel} secondaryValue={secondaryValue} />
      <StatFooter secondaryText={secondaryText} className={spacing.footer}>
        {children}
      </StatFooter>
    </Card>
  );
};
