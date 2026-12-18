import type { ReactElement } from "react";
import { NextFixCard, TopFixList } from "../../src/features/next-fix-card.tsx";
import { fixEstimate, fixVerification } from "./fixtures.ts";

export default {
  title: "Next/Next Fix Card",
  component: NextFixCard,
  parameters: {
    docs: {
      description: {
        component:
          "The first action of an action plan on the dark panel: what to change, the estimated score, and the check of the fix.",
      },
    },
  },
};

export const WithScoreChange = {
  render: (): ReactElement => (
    <NextFixCard
      title="Let AI crawlers fetch your public pages"
      priority="high"
      context="Access and discovery"
      description={["Let the common AI user agents fetch your public pages in robots.txt."]}
      code={{ title: "robots.txt", text: "User-agent: GPTBot\nAllow: /" }}
      estimate={fixEstimate}
      verification={fixVerification}
    />
  ),
};

export const WithoutScoreChange = {
  render: (): ReactElement => (
    <NextFixCard
      title="Heading hierarchy"
      priority="medium"
      context="Readable content"
      description={["The headings skip a level."]}
      code={null}
      estimate={null}
      verification={null}
    />
  ),
};

export const TopFixes = {
  render: (): ReactElement => (
    <TopFixList
      title="Fix these 3 first"
      estimate="est. +28 pts"
      fixes={[
        {
          id: "ad.meta-robots",
          href: "#qw-ad.meta-robots",
          title: "Remove the noindex directive",
          description: "The home page has a noindex directive.",
          context: "Access and discovery",
          priority: "high",
          gain: "est. +17",
        },
        {
          id: "rc.server-rendered",
          href: "#qw-rc.server-rendered",
          title: "Render the main content without JavaScript",
          description: "The HTML response holds no main content.",
          context: "Readable content",
          priority: "high",
          gain: "est. +11",
        },
        {
          id: "ad.robots-txt",
          href: "#qw-ad.robots-txt",
          title: "Add a robots.txt file",
          description: null,
          context: "Access and discovery",
          priority: "medium",
          gain: null,
        },
      ]}
      more={{ href: "#report-issues", label: "See all 9 fixes" }}
    />
  ),
};
