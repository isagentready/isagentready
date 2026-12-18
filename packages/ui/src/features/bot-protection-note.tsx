import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type BotProtectionNoteProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "title"
> & {
  /** The title, for example "DataDome answered for example.com". */
  readonly title: string;
  /** The kind of the answer, for example "bot challenge". */
  readonly kind: string;
  /** What the protection did, for example that it gave the scanner a challenge page. */
  readonly text: string;
  /** Where the scanner found the protection, for example in the response headers. */
  readonly source: string;
  readonly className?: string | undefined;
};

/** The bot protection that the scanner detected on a site, with the evidence that names it. */
export const BotProtectionNote = ({
  title,
  kind,
  text,
  source,
  className,
  ...rest
}: BotProtectionNoteProps): ReactElement => (
  <div
    data-bot-protection=""
    className={cx(
      "flex flex-col gap-3.5 rounded-[20px] border border-border bg-base-200 p-5 sm:px-[26px] sm:py-6",
      className,
    )}
    {...rest}
  >
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-score-mid-tint text-score-mid-text"
          aria-hidden="true"
        >
          <span className="ph-shield-warning-bold size-5" />
        </span>
        <h4 className="min-w-0 text-[19px] font-bold leading-6 break-words text-base-content">
          {title}
        </h4>
      </div>
      <span className="shrink-0 rounded-full bg-base-300 px-[9px] py-1 font-mono text-[10px] font-medium uppercase leading-[13px] tracking-[0.08em] text-base-content">
        {kind}
      </span>
    </div>
    <p className="text-[15px] leading-[155%] text-muted">{`${text} ${source}`}</p>
  </div>
);
