import { useEffect, useId, useRef, type ReactElement } from "react";
import { copyToClipboard } from "../hooks/copy-to-clipboard.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";

const forms = {
  /** A small button in a field. */
  field:
    "gap-1.5 rounded-[8px] border border-border bg-base-200 px-2.5 py-1.5 text-xs leading-[14px] hover:bg-base-300 pointer-coarse:min-h-11",
  /** A pill in a row of actions. */
  pill: "min-h-11 max-w-full gap-2 rounded-full border border-border px-[18px] py-2.5 text-sm leading-[18px] hover:border-base-content/35",
  /** A small pill below a set of fields. */
  compact:
    "gap-2 rounded-full border border-[var(--field-border)] px-3.5 py-2 text-[13px] leading-[17px] hover:bg-base-300 pointer-coarse:min-h-11",
} as const;

export type CopyActionProps = {
  /** The text to copy. */
  readonly value: string;
  /** The visible text. */
  readonly children: string;
  /** The visible text after a copy. */
  readonly copied: string;
  /** The accessible name, when the visible text does not name the value. */
  readonly label?: string | undefined;
  /** The messages for the live region and the error line of a `CopyFeedback` parent. */
  readonly success: string;
  readonly failure: string;
  readonly form?: keyof typeof forms | undefined;
};

/**
 * A copy button with a visible text. It has the behaviour of `CopyButton`. Give it a
 * `data-copy-feedback` ancestor with a `CopyStatus`, so that a screen reader hears the result.
 */
export const CopyAction = ({
  value,
  children,
  copied,
  label,
  success,
  failure,
  form = "field",
}: CopyActionProps): ReactElement => {
  const ref = useRef<HTMLButtonElement>(null);
  const id = `copy-action-${useId()}`;
  useEffect(() => mountOn(ref, copyToClipboard), []);
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      data-copy-text={value}
      data-copy-success={success}
      data-copy-failure={failure}
      aria-label={label}
      className={`group/copy inline-flex shrink-0 cursor-pointer items-center justify-center text-center font-body font-semibold text-base-content transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&.copied]:border-score-high/65 [&.copied]:bg-score-high-tint [&.copied]:text-score-high-text ${forms[form]}`}
    >
      <span className="ph-copy size-3.5 shrink-0" data-copy-icon="" aria-hidden="true" />
      <span
        className="ph-check-bold hidden size-3.5 shrink-0"
        data-check-icon=""
        aria-hidden="true"
      />
      <span className="group-[.copied]/copy:hidden">{children}</span>
      <span className="hidden group-[.copied]/copy:inline">{copied}</span>
    </button>
  );
};

/** The result of a copy: a live region for a screen reader, and a visible error line. */
export const CopyStatus = (): ReactElement => (
  <>
    <p data-copy-status="" role="status" aria-live="polite" className="sr-only" />
    <p
      data-copy-error=""
      aria-hidden="true"
      className="hidden font-body text-xs font-medium text-score-low-text"
    />
  </>
);
