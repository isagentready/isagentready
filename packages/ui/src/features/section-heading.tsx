import type { ReactElement, ReactNode } from "react";
import { DisplayHeading } from "../atoms/display-heading.tsx";
import { cx } from "../lib/cx.ts";

export type SectionHeadingProps = {
  readonly level?: "h1" | "h2" | "h3" | "h4" | undefined;
  readonly size?: "sm" | "md" | "lg" | undefined;
  readonly editorial?: boolean | undefined;
  /** The maximum width of the subtitle. */
  readonly maxWidth?: string | undefined;
  readonly className?: string | undefined;
  readonly subtitle?: ReactNode;
  readonly children: ReactNode;
};

/** A centered section heading with optional subtitle paragraphs. */
export const SectionHeading = ({
  level = "h2",
  size = "md",
  editorial = false,
  maxWidth = "max-w-2xl",
  className,
  subtitle,
  children,
}: SectionHeadingProps): ReactElement => (
  <div className={cx("text-center mb-12", className)}>
    <DisplayHeading level={level} size={size} editorial={editorial}>
      {children}
    </DisplayHeading>
    {subtitle !== undefined && subtitle !== null && (
      <p className={cx("mt-3 text-current/80 mx-auto leading-relaxed", maxWidth)}>{subtitle}</p>
    )}
  </div>
);
