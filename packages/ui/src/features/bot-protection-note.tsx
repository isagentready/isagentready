import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type BotProtectionNoteProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "title"
> & {
  /** The title, for example "Bot protection context". */
  readonly title: string;
  /** What the protection did, for example that it gave the scanner a challenge page. */
  readonly text: string;
  /** Where the scanner found the protection, for example in the response headers. */
  readonly source?: string | null | undefined;
  readonly className?: string | undefined;
};

/** The bot protection that the scanner detected on a site, with the evidence that names it. */
export const BotProtectionNote = ({
  title,
  text,
  source,
  className,
  ...rest
}: BotProtectionNoteProps): ReactElement => (
  <div
    data-bot-protection=""
    className={cx(
      "flex items-start gap-3 rounded-xl border border-warning/25 bg-warning/[0.07] p-4",
      className,
    )}
    {...rest}
  >
    <span
      className="ph-shield-warning-bold mt-0.5 size-5 shrink-0 text-warning"
      aria-hidden="true"
    />
    <div className="min-w-0 space-y-1">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-sm leading-relaxed text-base-content/75">{text}</p>
      {source !== null && source !== undefined && (
        <p className="text-xs text-base-content/60">{source}</p>
      )}
    </div>
  </div>
);
