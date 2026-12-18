import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { CodeLines } from "./code-lines.tsx";

export type RobotsDirective = {
  readonly directive: "allow" | "disallow";
  readonly path: string;
};

export type RobotsGroupCardProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  /** The name of the group, for example "Wildcard group" or "PerplexityBot". */
  readonly title: string;
  /** Who follows the group, for example "Own group, 1 AI crawler". */
  readonly subtitle: string;
  /** The user agent of the group, or `null` for the crawlers that no group applies to. */
  readonly userAgent: string | null;
  /** The crawlers that follow the group, as text, for example "AI crawlers: GPTBot, ClaudeBot". */
  readonly agents: string;
  readonly directives: ReadonlyArray<RobotsDirective>;
  /** The number of rules as text, for example "3 rules". */
  readonly ruleCount: string;
  /** The text of a group without a user agent, for example that the crawlers may fetch every path. */
  readonly noGroup: string;
  /** The note when the group has more rules than the card lists. */
  readonly truncated: string | null;
  readonly className?: string | undefined;
};

const ruleNames: Readonly<Record<RobotsDirective["directive"], string>> = {
  allow: "Allow",
  disallow: "Disallow",
};

/** One robots.txt group as the site wrote it: the user agent, its rules and the crawlers that follow it. */
export const RobotsGroupCard = ({
  title,
  subtitle,
  userAgent,
  agents,
  directives,
  ruleCount,
  noGroup,
  truncated,
  className,
  ...rest
}: RobotsGroupCardProps): ReactElement => (
  <article
    data-robots-group={userAgent ?? ""}
    className={cx(
      "flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 p-5 sm:px-6 sm:py-[22px]",
      className,
    )}
    {...rest}
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="font-display text-[22px] font-extrabold leading-none tracking-[-0.015em] break-words text-base-content">
          {title}
        </h3>
        <p className="mt-1.5 text-[13px] leading-[18px] text-muted">{subtitle}</p>
      </div>
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-base-300 text-base-content"
        aria-hidden="true"
      >
        <span className="ph-terminal-bold size-[17px]" />
      </span>
    </div>
    {userAgent === null ? (
      <p className="mt-4 text-sm leading-[150%] text-base-content">{noGroup}</p>
    ) : (
      <>
        <CodeLines
          code={[
            `User-agent: ${userAgent}`,
            ...directives.map((rule) => `${ruleNames[rule.directive]}: ${rule.path}`),
          ].join("\n")}
          className="mt-4 max-h-60 bg-[#14171e] px-3.5 py-3 text-xs"
        />
        <div className="mt-2.5 flex items-center justify-between gap-3 py-2.5">
          <span className="font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.08em] text-muted">
            robots.txt
          </span>
          <span className="rounded-full border border-border bg-base-300 px-2 py-[3px] font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.08em] text-base-content">
            {ruleCount}
          </span>
        </div>
      </>
    )}
    <p className="mt-2 text-[13px] leading-[150%] break-words text-muted">{agents}</p>
    {truncated !== null && (
      <p className="mt-2 text-[13px] leading-[150%] text-muted">{truncated}</p>
    )}
  </article>
);
