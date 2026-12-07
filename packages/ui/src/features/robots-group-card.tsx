import type { HTMLAttributes, ReactElement } from "react";
import { Badge } from "../atoms/badge.tsx";
import { cx } from "../lib/cx.ts";

export type RobotsDirective = {
  readonly directive: "allow" | "disallow";
  readonly path: string;
};

export type RobotsGroupCardProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  /** The user agent of the group, or `null` for the crawlers that no group applies to. */
  readonly userAgent: string | null;
  /** The crawlers that follow the group, as text, for example "AI crawlers: GPTBot, ClaudeBot". */
  readonly agents: string;
  readonly directives: ReadonlyArray<RobotsDirective>;
  /** The text of a group without a user agent, for example that the crawlers may fetch every path. */
  readonly noGroup?: string | undefined;
  /** The note when the group has more rules than the card lists. */
  readonly truncated?: string | null | undefined;
  readonly className?: string | undefined;
};

/** One robots.txt group as the site wrote it: the user agent, the crawlers that follow it and its rules. */
export const RobotsGroupCard = ({
  userAgent,
  agents,
  directives,
  noGroup,
  truncated,
  className,
  ...rest
}: RobotsGroupCardProps): ReactElement => (
  <article
    data-robots-group={userAgent ?? ""}
    className={cx(
      "space-y-2 rounded-xl border border-base-content/10 bg-base-100/60 p-3 text-sm",
      className,
    )}
    {...rest}
  >
    {userAgent !== null && (
      <h5 className="font-mono text-xs font-semibold break-all">{`User-agent: ${userAgent}`}</h5>
    )}
    <p className="text-xs text-base-content/70">{agents}</p>
    {userAgent === null ? (
      <p className="text-xs">{noGroup}</p>
    ) : (
      directives.length > 0 && (
        <ul className="space-y-1">
          {directives.map((rule) => (
            <li key={`${rule.directive}-${rule.path}`} className="flex min-w-0 items-center gap-2">
              <Badge variant={rule.directive === "allow" ? "teal" : "coral"} size="sm">
                {rule.directive === "allow" ? "Allow" : "Disallow"}
              </Badge>
              <code className="min-w-0 break-all font-mono text-xs">{rule.path}</code>
            </li>
          ))}
        </ul>
      )
    )}
    {truncated !== null && truncated !== undefined && (
      <p className="text-xs text-base-content/60">{truncated}</p>
    )}
  </article>
);
