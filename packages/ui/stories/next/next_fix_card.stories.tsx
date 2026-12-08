import type { ReactElement } from "react";
import { NextFixCard, TopFixList } from "../../src/features/next-fix-card.tsx";
import { type Platform, SkillInstallCard } from "../../src/features/platform-install.tsx";

const skillPlatforms: ReadonlyArray<Platform> = [
  {
    id: "claude",
    label: "Claude Code",
    command: "claude plugin install isagentready --marketplace isagentready/isagentready-skills",
  },
];

export default {
  title: "Next/Next Fix Card",
  component: NextFixCard,
  parameters: {
    docs: {
      description: {
        component: "The first action of an action plan, with the score now and after the fix.",
      },
    },
  },
};

export const WithScoreChange = {
  render: (): ReactElement => (
    <NextFixCard
      eyebrow="Fix this next"
      title="Live MCP verification"
      priority="high"
      priorityLabel="High priority"
      context="Agent interfaces"
      evidence="The live MCP check failed: the server answered, but its resources list is not valid."
      recommendation="Support current stateless discovery or the legacy handshake, capability listing, valid schemas, and standard JSON-RPC errors without invoking tools."
      before={{ label: "Now", value: 96 }}
      after={{ label: "After the fix", value: 100 }}
    />
  ),
};

export const WithoutScoreChange = {
  render: (): ReactElement => (
    <NextFixCard
      eyebrow="Fix this next"
      title="Heading hierarchy"
      priority="medium"
      priorityLabel="Medium priority"
      context="Readable content"
      evidence="The headings skip a level."
    />
  ),
};

export const WithAction = {
  render: (): ReactElement => (
    <NextFixCard
      eyebrow="Fix this next"
      title="AI crawler directives"
      priority="high"
      priorityLabel="High priority"
      context="Access and discovery"
      evidence="One AI crawler is blocked."
      recommendation="Let the common AI user agents fetch your public pages in robots.txt."
      before={{ label: "Now", value: 69 }}
      after={{ label: "After the fix", value: 87 }}
      action={
        <SkillInstallCard variant="inline" platforms={skillPlatforms} category="quick_wins" />
      }
    />
  ),
};

export const TopFixes = {
  render: (): ReactElement => (
    <TopFixList
      eyebrow="Fix these first"
      fixes={[
        {
          id: "ad.meta-robots",
          href: "#qw-ad.meta-robots",
          title: "Remove the noindex directive",
          context: "Access and discovery",
          gain: "+17 pts",
        },
        {
          id: "rc.server-rendered",
          href: "#qw-rc.server-rendered",
          title: "Render the main content without JavaScript",
          context: "Readable content",
          gain: "+11 pts",
        },
        {
          id: "ad.robots-txt",
          href: "#qw-ad.robots-txt",
          title: "Add a robots.txt file",
          context: "Access and discovery",
          gain: null,
        },
      ]}
      more={{ href: "#report-issues", label: "See all 9 actions" }}
    />
  ),
};
