import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

type Size = "sm" | "md" | "lg";
type Variant = "default" | "ghost" | "primary";

export type ArrowLinkProps = Omit<ComponentPropsWithoutRef<"a">, "className" | "children"> & {
  readonly variant?: Variant | undefined;
  readonly size?: Size | undefined;
  /** Stretches the link over the nearest relative parent, for example a card. */
  readonly stretched?: boolean | undefined;
  readonly className?: string | undefined;
  /** Without `href`, the component renders a `<span>`. */
  readonly href?: string | undefined;
};

const base = [
  "inline-flex items-center justify-center rounded-full shrink-0 cursor-pointer",
  "icon-btn-transition",
  "disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none disabled:saturate-50",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  "motion-reduce:transition-none motion-reduce:active:scale-100",
].join(" ");

const variants: Readonly<Record<Variant, string>> = {
  default:
    "bg-base-content/10 text-current hover:bg-base-content/20 hover:-translate-y-px hover:shadow-sm",
  ghost: "bg-transparent text-current hover:bg-base-content/[0.08] hover:-translate-y-px",
  primary: [
    "bg-primary text-primary-content",
    "hover:-translate-y-px hover:brightness-105",
    "hover:shadow-[0_4px_12px_-2px_oklch(58%_0.15_170/0.3)]",
    "dark:hover:shadow-[0_0_16px_-2px_oklch(75%_0.17_170/0.25)]",
    "dark:hover:brightness-110",
  ].join(" "),
};

// No hover of its own. The `stretched-link` utility moves the hit area to the relative parent.
const stretchedClasses = "bg-base-content/10 text-current stretched-link";

const sizes: Readonly<Record<Size, string>> = { sm: "size-7", md: "size-8", lg: "size-10" };
const iconSizes: Readonly<Record<Size, string>> = { sm: "size-3.5", md: "size-4", lg: "size-5" };

/** A circular arrow navigation affordance. It renders a link with `href`, a `<span>` without. */
export const ArrowLink = ({
  variant = "default",
  size = "md",
  stretched = false,
  className,
  href,
  ...rest
}: ArrowLinkProps): ReactElement => {
  const icon = <span className={cx("ph-arrow-up-right-bold", iconSizes[size])} />;
  if (href === undefined) {
    return (
      <span className={cx(base, variants[variant], sizes[size], className)} {...rest}>
        {icon}
      </span>
    );
  }
  return (
    <Link
      className={cx(
        base,
        !stretched && variants[variant],
        stretched && stretchedClasses,
        sizes[size],
        className,
      )}
      aria-label={m.default_navigate_2a23d498()}
      href={href}
      {...rest}
    >
      {icon}
    </Link>
  );
};
