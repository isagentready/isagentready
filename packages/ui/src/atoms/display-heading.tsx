import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

type Size = "xs" | "sm" | "md" | "lg" | "xl";

export type DisplayHeadingProps = Omit<ComponentPropsWithoutRef<"h1">, "className" | "children"> & {
  readonly level?: "h1" | "h2" | "h3" | "h4" | undefined;
  readonly size?: Size | undefined;
  /** Uses the sentence-case editorial style. */
  readonly editorial?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const sizes: Readonly<Record<Size, string>> = {
  xs: "text-lg",
  sm: "text-xl",
  md: "text-3xl",
  lg: "text-4xl leading-tight",
  xl: "text-5xl leading-tight",
};

/** A Clash Display heading. */
export const DisplayHeading = ({
  level: Tag = "h1",
  size = "xl",
  editorial = false,
  className,
  children,
  ...rest
}: DisplayHeadingProps): ReactElement => (
  <Tag
    className={cx(editorial ? "text-editorial-heading" : "text-display", sizes[size], className)}
    {...rest}
  >
    {children}
  </Tag>
);
