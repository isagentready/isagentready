import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { fieldFocusClass, iconSizes, type FieldSize } from "./shared.tsx";

export type SearchInputProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "className" | "size" | "value" | "defaultValue" | "type"
> & {
  readonly value?: string | null | undefined;
  readonly size?: FieldSize | undefined;
  readonly className?: string | undefined;
};

const sizes: Readonly<Record<FieldSize, string>> = {
  sm: "h-9 pl-9 pr-3.5 text-sm",
  md: "h-11 pl-11 pr-4 text-sm",
  lg: "h-13 pl-12 pr-5 text-base",
};

/** A pill-shaped search input with a magnifying glass. */
export const SearchInput = ({
  id,
  name,
  value,
  placeholder = "Search...",
  size = "md",
  className,
  ...rest
}: SearchInputProps): ReactElement => (
  <div className={cx("relative", className)}>
    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base-content/40 pointer-events-none">
      <span className={cx("ph-magnifying-glass", iconSizes[size])} />
    </span>
    <input
      type="search"
      id={id}
      name={name}
      defaultValue={value ?? undefined}
      placeholder={placeholder}
      className={cx(
        "w-full bg-base-200 text-base-content placeholder-base-content/40 rounded-full",
        "border border-base-content/8 hover:border-base-content/20",
        "transition-all duration-200",
        "focus:border-primary/40 focus:bg-base-200",
        fieldFocusClass,
        sizes[size],
      )}
      {...rest}
    />
  </div>
);
