import type { ReactElement } from "react";
import { RobotsGroupCard } from "../../src/features/robots-group-card.tsx";

export default {
  title: "Next/Robots Group Card",
  component: RobotsGroupCard,
  parameters: {
    docs: {
      description: {
        component:
          "One robots.txt group that AI crawlers follow: the user agent, the crawlers and the rules.",
      },
    },
  },
};

export const WithRules = {
  render: (): ReactElement => (
    <div className="max-w-md">
      <RobotsGroupCard
        title="Wildcard group"
        subtitle="3 AI crawlers follow it"
        userAgent="*"
        agents="AI crawlers: GPTBot, ClaudeBot, PerplexityBot"
        directives={[
          { directive: "allow", path: "/" },
          { directive: "disallow", path: "/checkout/" },
        ]}
        ruleCount="5 rules"
        noGroup="No robots.txt group applies to these crawlers."
        truncated="The group has more rules than this list shows."
      />
    </div>
  ),
};

export const NoGroup = {
  render: (): ReactElement => (
    <div className="max-w-md">
      <RobotsGroupCard
        title="No group"
        subtitle="1 AI crawler"
        userAgent={null}
        agents="AI crawlers: Applebot-Extended"
        directives={[]}
        ruleCount="0 rules"
        noGroup="No robots.txt group applies to these crawlers, so they may fetch every path."
        truncated={null}
      />
    </div>
  ),
};
