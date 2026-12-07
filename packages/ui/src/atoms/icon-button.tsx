import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

type Size = "sm" | "md" | "lg";
type Variant = "default" | "primary" | "ghost" | "coral" | "white" | "subtle";

type OwnProps = {
  /** The Phosphor icon, for example `ph-magnifying-glass`. */
  readonly icon: string;
  /** The accessible label. */
  readonly label: string;
  readonly variant?: Variant | undefined;
  readonly size?: Size | undefined;
  readonly className?: string | undefined;
};

export type IconButtonProps =
  | (OwnProps &
      Omit<ComponentPropsWithoutRef<"a">, keyof OwnProps | "children"> & { readonly href: string })
  | (OwnProps &
      Omit<ComponentPropsWithoutRef<"button">, keyof OwnProps | "children"> & {
        readonly href?: undefined;
      });

const base = [
  "inline-flex items-center justify-center rounded-full shrink-0 cursor-pointer",
  "icon-btn-transition",
  "disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none disabled:saturate-50",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  "motion-reduce:transition-none motion-reduce:active:scale-100",
].join(" ");

const variants: Readonly<Record<Variant, string>> = {
  default: "bg-base-200 text-base-content hover:bg-base-300 hover:-translate-y-px hover:shadow-sm",
  primary: [
    "bg-primary text-primary-content",
    "hover:-translate-y-px hover:brightness-105",
    "hover:shadow-[0_4px_12px_-2px_oklch(58%_0.15_170/0.3)]",
    "dark:hover:shadow-[0_0_16px_-2px_oklch(75%_0.17_170/0.25)]",
    "dark:hover:brightness-110",
  ].join(" "),
  ghost: "bg-transparent text-base-content hover:bg-base-content/[0.08] hover:-translate-y-px",
  coral: [
    "bg-card-coral text-card-coral-content",
    "hover:-translate-y-px hover:brightness-105",
    "hover:shadow-[0_4px_12px_-2px_oklch(55%_0.24_25/0.3)]",
    "dark:hover:shadow-[0_0_16px_-2px_oklch(68%_0.2_25/0.3)]",
    "dark:hover:brightness-110",
  ].join(" "),
  subtle:
    "bg-base-content/10 text-base-content/60 hover:bg-base-content/20 hover:text-base-content",
  white:
    "bg-white text-ink hover:bg-gray-50 hover:-translate-y-px hover:shadow-[0_4px_10px_-2px_oklch(20%_0.01_255/0.1)]",
};

const sizes: Readonly<Record<Size, string>> = { sm: "size-8", md: "size-10", lg: "size-12" };
const iconSizes: Readonly<Record<Size, string>> = { sm: "size-4", md: "size-5", lg: "size-5" };

/** A circular button with an icon only. With `href`, it renders a link. */
export const IconButton = (props: IconButtonProps): ReactElement => {
  const { icon, label, variant = "default", size = "md", className } = props;
  const classes = cx(base, variants[variant], sizes[size], className);
  const content = <span className={cx(icon, iconSizes[size])} />;
  if (props.href !== undefined) {
    const {
      icon: _icon,
      label: _label,
      variant: _variant,
      size: _size,
      className: _className,
      ...rest
    } = props;
    return (
      <Link className={classes} aria-label={label} {...rest}>
        {content}
      </Link>
    );
  }
  const {
    icon: _icon,
    label: _label,
    variant: _variant,
    size: _size,
    className: _className,
    href: _href,
    ...rest
  } = props;
  return (
    <button type="button" className={classes} aria-label={label} {...rest}>
      {content}
    </button>
  );
};
