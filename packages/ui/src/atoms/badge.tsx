import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

export type BadgeVariant =
  | "default"
  | "green"
  | "orange"
  | "red"
  | "teal"
  | "coral"
  | "cyan"
  | "gold"
  | "outline"
  | "subtle";

export type BadgeProps = Omit<ComponentPropsWithoutRef<"span">, "className" | "children"> & {
  readonly variant?: BadgeVariant | undefined;
  readonly size?: "sm" | "md" | undefined;
  /** Optional leading Phosphor icon, for example `ph-check-bold`. */
  readonly icon?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const sizes = { sm: "gap-1 px-2 py-0.5", md: "gap-1.5 px-3 py-1" } as const;

// Tinted glass: a tone tint with tone-strong text, which is darker than the tone in the
// light theme, so the chip text keeps 4.5:1 contrast.
const success = "bg-success/15 text-success-strong ring-1 ring-success/30";
const warning = "bg-warning/15 text-warning-strong ring-1 ring-warning/30";
const error = "bg-error/15 text-error-strong ring-1 ring-error/30";

const variants: Readonly<Record<BadgeVariant, string>> = {
  default: "bg-neutral text-neutral-content",
  green: success,
  teal: success,
  orange: warning,
  gold: warning,
  red: error,
  coral: error,
  cyan: "bg-info/15 text-info-strong ring-1 ring-info/30",
  outline: "bg-transparent text-base-content ring-1 ring-base-content/20",
  subtle: "bg-base-content/6 text-base-content/80",
};

/** A pill-shaped label with a tinted background and an optional icon. */
export const Badge = ({
  variant = "default",
  size = "md",
  icon,
  className,
  children,
  ...rest
}: BadgeProps): ReactElement => (
  <span
    className={cx(
      "inline-flex items-center rounded-full font-semibold uppercase tracking-wide text-xs",
      sizes[size],
      variants[variant],
      className,
    )}
    {...rest}
  >
    {icon !== undefined && <span className={cx(icon, "size-3.5 shrink-0")} />}
    {children}
  </span>
);
