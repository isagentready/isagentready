import { m } from "@isagentready/i18n";
import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { copyToClipboard } from "../hooks/copy-to-clipboard.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import type { SnippetId } from "../lib/usage-events.ts";

type Size = "sm" | "md" | "lg";
/** The icon before a copy. */
type CopyIcon = "ph-copy" | "ph-link";
type Variant = "subtle" | "default" | "primary" | "ghost";

export type CopyButtonProps = Omit<ComponentPropsWithoutRef<"button">, "className" | "children"> & {
  /** The text to copy. */
  readonly text: string;
  /** The accessible label. The default is "Copy to clipboard". */
  readonly label?: string | undefined;
  /**
   * A fixed id of the snippet, for example `code-json` or `cli-install`. With an id, a copy
   * dispatches a usage event. Without an id, a copy dispatches nothing: use no id for private text.
   */
  readonly snippet?: SnippetId | undefined;
  readonly size?: Size | undefined;
  /** `ghost` matches the ghost `IconButton` in a row of icon actions. */
  readonly variant?: Variant | undefined;
  /** Shows the word "Copy" on a solid button, not the icon. A text shows in place of the word. */
  readonly withText?: boolean | string | undefined;
  /** The icon of a button without a word. */
  readonly icon?: CopyIcon | undefined;
  readonly className?: string | undefined;
};

const variants: Readonly<Record<Variant, string>> = {
  subtle:
    "bg-base-content/10 text-base-content/60 hover:bg-base-content/20 hover:text-base-content",
  default: "bg-base-200 text-base-content hover:bg-base-300",
  primary: "bg-primary text-primary-content hover:brightness-105",
  ghost: "bg-transparent text-base-content/50 hover:bg-base-content/[0.08] hover:text-base-content",
};

const sizes: Readonly<Record<Size, string>> = {
  sm: "size-7 min-h-11 min-w-11 [&_span]:size-3.5",
  md: "size-8 min-h-11 min-w-11 [&_span]:size-4",
  lg: "size-10 min-h-11 min-w-11 [&_span]:size-5",
};

const textButton =
  "shrink-0 !rounded-[12px] bg-ink px-3.5 py-2 text-[13px] font-semibold leading-[17px] text-ink-content hover:bg-ink/90 pointer-coarse:min-h-11";

/** The message of a copy for a screen reader. Put it directly after the button. */
export const CopyMessage = (): ReactElement => (
  <span data-copy-status="" role="status" aria-live="polite" className="sr-only" />
);

/**
 * A button that copies a text. The check icon shows for two seconds after a copy. The accessible
 * name does not change, so the live region after the button tells a screen reader the result.
 * `data-copy-success` and `data-copy-failure` replace the default messages.
 */
export const CopyButton = ({
  text,
  label,
  snippet,
  size = "md",
  variant = "subtle",
  withText = false,
  icon = "ph-copy",
  className,
  ...rest
}: CopyButtonProps): ReactElement => {
  const ref = useRef<HTMLButtonElement>(null);
  const generatedId = `copy-btn-${useId()}`;
  useEffect(() => mountOn(ref, copyToClipboard), []);
  return (
    <>
      <button
        data-copy-success={m.web_copied_2afe717b()}
        data-copy-failure={m.default_could_not_copy_f72dad12()}
        {...rest}
        ref={ref}
        // The behaviour needs a stable id. Like the Phoenix hook id, it wins over an `id` prop.
        id={generatedId}
        type="button"
        data-copy-text={text}
        data-copy-snippet={snippet}
        className={cx(
          "inline-flex items-center justify-center rounded-full transition-colors duration-200 cursor-pointer",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          withText !== false ? textButton : [variants[variant], sizes[size]],
          className,
        )}
        aria-label={label ?? m.default_copy_to_clipboard_e429fa65()}
      >
        {withText !== false ? (
          <>
            <span data-copy-icon="">
              {typeof withText === "string" ? withText : m.web_copy_204f9a1a()}
            </span>
            <span className="hidden" data-check-icon="">
              {m.web_copied_2afe717b()}
            </span>
          </>
        ) : (
          <>
            <span className={icon} data-copy-icon="" />
            <span className="ph-check text-success hidden" data-check-icon="" />
          </>
        )}
      </button>
      <CopyMessage />
    </>
  );
};
