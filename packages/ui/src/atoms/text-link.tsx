import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

type Size = "sm" | "md" | "lg";
type Variant = "default" | "primary" | "muted";

export type TextLinkProps = Omit<ComponentPropsWithoutRef<"a">, "className" | "children"> & {
  readonly href: string;
  readonly variant?: Variant | undefined;
  readonly size?: Size | undefined;
  readonly icon?: string | undefined;
  readonly trailingIcon?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const base = [
  "inline-flex items-center gap-1.5 font-medium underline-offset-4 decoration-1",
  "btn-transition",
  "cursor-pointer",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
  "motion-reduce:transition-none motion-reduce:active:scale-100",
].join(" ");

const variants: Readonly<Record<Variant, string>> = {
  default: "text-base-content hover:underline hover:decoration-base-content/40",
  primary: "text-primary hover:underline hover:decoration-primary/50 hover:brightness-110",
  muted:
    "text-base-content/65 hover:text-base-content hover:underline hover:decoration-base-content/30",
};

const sizes: Readonly<Record<Size, string | null>> = { sm: "text-sm", md: null, lg: "text-base" };
const iconSizes: Readonly<Record<Size, string>> = { sm: "size-3.5", md: "size-4", lg: "size-5" };

/** A styled inline text link with optional leading and trailing icons. */
export const TextLink = ({
  variant = "default",
  size = "md",
  icon,
  trailingIcon,
  className,
  children,
  ...rest
}: TextLinkProps): ReactElement => (
  <Link className={cx(base, variants[variant], sizes[size], className)} {...rest}>
    {icon !== undefined && <span className={cx(icon, iconSizes[size])} />}
    <span>{children}</span>
    {trailingIcon !== undefined && <span className={cx(trailingIcon, iconSizes[size])} />}
  </Link>
);
