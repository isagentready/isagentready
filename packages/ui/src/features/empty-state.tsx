import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

type HeadingLevel = "h1" | "h2" | "h3";

export type EmptyStateProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "title"
> & {
  readonly icon?: string | undefined;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly editorial?: boolean | undefined;
  readonly headingLevel?: HeadingLevel | undefined;
  readonly className?: string | undefined;
  /** A call to action, for example a button. */
  readonly children?: ReactNode;
};

/** A centered placeholder with an icon, a title and an optional call to action. */
export const EmptyState = ({
  icon,
  title,
  description,
  editorial = false,
  headingLevel = "h3",
  className,
  children,
  ...rest
}: EmptyStateProps): ReactElement => {
  const Heading = headingLevel;
  return (
    <div
      className={cx("flex flex-col items-center justify-center text-center py-16", className)}
      {...rest}
    >
      {icon !== undefined && (
        <div className="flex items-center justify-center size-16 rounded-full bg-base-content/[0.06] mb-6">
          <span className={cx(icon, "size-8 opacity-30")} />
        </div>
      )}
      <Heading className={cx(editorial ? "text-editorial-heading" : "text-display", "text-xl")}>
        {title}
      </Heading>
      {description !== null && description !== undefined && (
        // `wrap-anywhere`: a description can hold a typed domain with a label of 63 characters.
        <p className="text-sm text-base-content/65 max-w-sm mt-2 leading-relaxed wrap-anywhere">
          {description}
        </p>
      )}
      {children !== undefined && children !== null && <div className="mt-6">{children}</div>}
    </div>
  );
};
