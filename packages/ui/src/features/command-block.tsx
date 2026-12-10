import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement } from "react";
import { CopyButton } from "../atoms/copy-button.tsx";
import { cx } from "../lib/cx.ts";
import type { SnippetId } from "../lib/usage-events.ts";

export type CommandBlockProps = Omit<HTMLAttributes<HTMLDivElement>, "className" | "children"> & {
  readonly command: string;
  /** The usage id of the copy button, for example `cli-install`. The default is `command`. */
  readonly snippet?: SnippetId | undefined;
  readonly className?: string | undefined;
};

/** The text of a command: it scrolls sideways, and a keyboard user can focus it to scroll. */
export const scrollableCommand =
  "flex-1 min-w-0 overflow-x-auto whitespace-nowrap py-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** A terminal command with a copy button and an accessible result of the copy. */
export const CommandBlock = ({
  command,
  snippet = "command",
  className,
  ...rest
}: CommandBlockProps): ReactElement => (
  <div
    data-command-block=""
    data-copy-feedback=""
    className={cx("flex items-center gap-3 rounded-xl bg-base-content/[0.04] px-4 py-3", className)}
    {...rest}
  >
    <span className="text-primary/60 text-sm select-none shrink-0" aria-hidden="true">
      $
    </span>
    <code tabIndex={0} className={cx("font-mono text-xs sm:text-[0.8125rem]", scrollableCommand)}>
      {command}
    </code>
    <CopyButton
      text={command}
      label={m.default_copy_command_191b6e3f()}
      snippet={snippet}
      size="sm"
      data-copy-success={m.default_command_copied_6727b774()}
      data-copy-failure={m.default_could_not_copy_command_6592a397()}
    />
    <span data-copy-status="" role="status" aria-live="polite" className="sr-only" />
    <span
      data-copy-error=""
      aria-hidden="true"
      className="hidden shrink-0 text-xs font-medium text-error"
    />
  </div>
);
