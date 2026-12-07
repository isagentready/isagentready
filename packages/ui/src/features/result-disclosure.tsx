import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

export type ResultDisclosureProps = Omit<
  HTMLAttributes<HTMLDetailsElement>,
  "className" | "children" | "title"
> & {
  /** The Phosphor icon of the summary row. */
  readonly icon: string;
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly open?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

/** An optional block of a result page. It is closed by default. */
export const ResultDisclosure = ({
  icon,
  title,
  subtitle,
  className,
  children,
  ...rest
}: ResultDisclosureProps): ReactElement => (
  <details
    className={cx(
      "result-disclosure overflow-hidden rounded-[1.25rem] border border-base-content/10 bg-base-200/60",
      className,
    )}
    {...rest}
  >
    <summary className="group/disclosure flex min-h-11 cursor-pointer items-center gap-3 p-4 sm:p-5 hover:bg-base-content/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
      <span className={cx(icon, "size-5 shrink-0 opacity-45")} />
      <span className="min-w-0 flex-1">
        <span className="block font-display text-base font-bold">{title}</span>
        {subtitle !== null && subtitle !== undefined && (
          <span className="mt-0.5 block text-xs text-base-content/65">{subtitle}</span>
        )}
      </span>
      <span className="result-disclosure-caret ph-caret-down size-4 shrink-0 opacity-40 transition-transform duration-200 group-hover/disclosure:opacity-65" />
    </summary>
    <div className="border-t border-base-content/[0.07] p-4 sm:p-5">{children}</div>
  </details>
);
