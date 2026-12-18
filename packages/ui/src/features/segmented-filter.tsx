import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type SegmentOption<Value extends string> = {
  readonly value: Value;
  readonly label: string;
  readonly count: number;
};

export type SegmentedFilterProps<Value extends string> = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "onSelect"
> & {
  readonly options: ReadonlyArray<SegmentOption<Value>>;
  readonly active: Value;
  readonly onSelect: (value: Value) => void;
  /** The accessible name of the group. */
  readonly label: string;
  readonly className?: string | undefined;
};

/** A row of toggle buttons on one track. Each button shows how many items it selects. */
export const SegmentedFilter = <Value extends string>({
  options,
  active,
  onSelect,
  label,
  className,
  ...rest
}: SegmentedFilterProps<Value>): ReactElement => (
  <div
    role="group"
    aria-label={label}
    className={cx(
      "flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-base-300 p-1",
      className,
    )}
    {...rest}
  >
    {options.map((option) => {
      const pressed = option.value === active;
      return (
        <button
          key={option.value}
          type="button"
          data-segment={option.value}
          aria-pressed={pressed ? "true" : "false"}
          onClick={() => onSelect(option.value)}
          className={cx(
            "inline-flex shrink-0 cursor-pointer items-center gap-[7px] rounded-full px-[13px] py-[7px] text-[13px] leading-4 text-base-content focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11",
            pressed
              ? "bg-base-200 font-semibold shadow-[0_1px_3px_#16181f1f]"
              : "font-medium hover:bg-base-200/50",
          )}
        >
          {option.label}
          <span className="font-mono text-[11px] font-medium leading-[14px] text-muted">
            {option.count}
          </span>
        </button>
      );
    })}
  </div>
);
