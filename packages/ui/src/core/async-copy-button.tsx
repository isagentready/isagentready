import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { copyTextFrom } from "../hooks/copy-to-clipboard.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import type { SnippetId } from "../lib/usage-events.ts";
import { Button, type ButtonSize, type ButtonVariant } from "./button.tsx";

export type AsyncCopyButtonProps = {
  /**
   * Loads the text when the visitor clicks. A rejected promise shows the failure message. The
   * button starts the clipboard write in the click, so Safari accepts the late text.
   */
  readonly load: () => Promise<string>;
  /** A fixed snippet id. With an id, a click dispatches a usage event. It never holds the text. */
  readonly snippet?: SnippetId | undefined;
  /** The message after a copy. */
  readonly success: string;
  /** The message when the load or the copy fails. */
  readonly failure: string;
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  readonly icon?: string | undefined;
  readonly children: ReactNode;
};

/**
 * A labelled copy button for a text that loads only on a click, for example the prompt of a
 * report. It shares the copy behaviour, the feedback and the usage event of `CopyButton`.
 */
export const AsyncCopyButton = ({
  load,
  snippet,
  success,
  failure,
  variant = "primary",
  size = "sm",
  icon = "ph-copy-bold",
  children,
}: AsyncCopyButtonProps): ReactElement => {
  const group = useRef<HTMLDivElement>(null);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  }, [load]);
  useEffect(
    () =>
      mountOn(group, (element) => {
        const button = element.querySelector("button");
        return button === null ? () => undefined : copyTextFrom(() => latest.current())(button);
      }),
    [],
  );
  return (
    <div ref={group} data-copy-feedback="" className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={variant}
        size={size}
        icon={icon}
        data-copy-snippet={snippet}
        data-copy-success={success}
        data-copy-failure={failure}
      >
        {children}
      </Button>
      <span data-copy-status="" role="status" aria-live="polite" className="text-sm" />
    </div>
  );
};
