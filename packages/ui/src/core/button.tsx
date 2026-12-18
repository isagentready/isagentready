import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "outline"
  | "danger"
  | "link"
  | "cta";
export type ButtonSize = "xs" | "sm" | "md" | "lg";

type OwnProps = {
  /** No variant gives the neutral DaisyUI button. `cta` forces the `lg` size. */
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  readonly icon?: string | undefined;
  readonly trailingIcon?: string | undefined;
  /** `pill` (the brand shape) is fully rounded. `default` uses the theme field radius. */
  readonly shape?: "pill" | "default" | undefined;
  /** Shows a spinner and disables interaction. */
  readonly loading?: boolean | undefined;
  readonly fullWidth?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

export type ButtonProps =
  | (OwnProps & Omit<ComponentPropsWithoutRef<"a">, keyof OwnProps> & { readonly href: string })
  | (OwnProps &
      Omit<ComponentPropsWithoutRef<"button">, keyof OwnProps> & { readonly href?: undefined });

const variants: Readonly<Record<ButtonVariant, string>> = {
  primary: "btn-primary hover:brightness-105",
  secondary: "btn-neutral hover:brightness-110",
  ghost: "btn-ghost",
  // The theme sets `--border: 0px`, so the outlined variants set their own border width.
  outline: "btn-outline border border-base-content/15 hover:border-base-content/25",
  danger: "btn-outline btn-error border hover:bg-error hover:text-error-content",
  link: "btn-link",
  cta: "btn-primary uppercase hover:brightness-105 motion-safe:animate-cta-glow",
};

// DaisyUI sizes follow `--size-field`. The minimum heights keep the 44 pixel touch target.
const sizes: Readonly<Record<ButtonSize, string>> = {
  xs: "btn-xs",
  sm: "btn-sm",
  md: "btn-md min-h-11",
  lg: "btn-lg min-h-14",
};

const iconSizes: Readonly<Record<ButtonSize, string>> = {
  xs: "size-3.5",
  sm: "size-4",
  md: "size-4",
  lg: "size-5",
};

type ContentProps = {
  readonly loading: boolean;
  readonly icon: string | undefined;
  readonly trailingIcon: string | undefined;
  readonly size: ButtonSize;
  readonly children: ReactNode;
};

const ButtonContent = ({
  loading,
  icon,
  trailingIcon,
  size,
  children,
}: ContentProps): ReactElement => (
  <>
    {loading && <span className="ph-circle-notch size-4 animate-spinner-in" />}
    {icon !== undefined && !loading && <span className={cx(icon, iconSizes[size])} />}
    <span>{children}</span>
    {trailingIcon !== undefined && <span className={cx(trailingIcon, iconSizes[size])} />}
  </>
);

/** The one button of the product. A button with `href` renders a link. */
export const Button = (props: ButtonProps): ReactElement => {
  const {
    variant,
    size = "md",
    icon,
    trailingIcon,
    shape = "pill",
    loading = false,
    fullWidth = false,
    className,
    children,
    ...rest
  } = props;
  const effectiveSize = variant === "cta" ? "lg" : size;
  const classes = cx(
    "btn",
    "transition-[color,background-color,border-color,box-shadow,filter] duration-200",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    variant === undefined ? null : variants[variant],
    sizes[effectiveSize],
    shape === "pill" ? "rounded-full" : "rounded-[12px]",
    fullWidth && "btn-block",
    loading && "pointer-events-none btn-loading-shimmer",
    className,
  );
  const content = (
    <ButtonContent loading={loading} icon={icon} trailingIcon={trailingIcon} size={effectiveSize}>
      {children}
    </ButtonContent>
  );
  if (rest.href !== undefined) {
    return (
      <Link className={classes} {...rest} href={rest.href}>
        {content}
      </Link>
    );
  }
  const { href: _href, disabled, ...buttonRest } = rest;
  return (
    <button className={classes} disabled={loading || disabled === true} {...buttonRest}>
      {content}
    </button>
  );
};
