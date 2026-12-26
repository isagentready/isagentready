import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx.ts";

/**
 * The rows after the first rows of a list. They are in a closed disclosure with a line that says
 * what it holds, so a link to a hidden row still opens it.
 */
export const MoreRows = ({
  summary,
  action,
  className,
  children,
}: {
  /** What the hidden rows hold, for example "12 more checks: 11 pass, 1 partial." */
  readonly summary: string;
  /** The text of the control, for example "Show all 14 checks". */
  readonly action: string;
  /** The classes of the line, for example its side padding. */
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <details data-more-rows="">
    <summary
      className={cx(
        "flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-lg py-3.5 focus-visible:outline-2 focus-visible:outline-focus-ring [[open]>&]:hidden [&::-webkit-details-marker]:hidden",
        className,
      )}
    >
      <span className="min-w-0 text-[13px] leading-4 text-muted sm:text-sm sm:leading-5">
        {summary}
      </span>
      <span className="max-w-[65%] shrink-0 text-sm font-semibold leading-5 text-primary underline decoration-1 underline-offset-[3px] max-sm:rounded-full max-sm:border max-sm:border-[var(--field-border)] max-sm:px-4 max-sm:py-3 max-sm:text-center max-sm:leading-[18px] max-sm:no-underline">
        {action}
      </span>
    </summary>
    {children}
  </details>
);
