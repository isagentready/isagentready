import type { ReactElement } from "react";
import { FixStepList } from "../../src/features/fix-step-list.tsx";

export default {
  title: "Next/Fix Step List",
  component: FixStepList,
  parameters: {
    docs: {
      description: {
        component:
          "The steps of a fix. Each step has its prose, and its code in a code block with a title and a copy button.",
      },
    },
  },
};

export const RobotsTxt = {
  render: (): ReactElement => (
    <div className="max-w-2xl">
      <FixStepList
        steps={[
          {
            order: 1,
            action:
              "Find the rules in robots.txt that block AI user agents such as GPTBot, ClaudeBot and PerplexityBot.",
            code: null,
          },
          {
            order: 2,
            action:
              "Add an explicit Allow group for each AI user agent that may fetch your public pages.",
            code: {
              code: "User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /",
              title: "robots.txt",
              language: "plain",
            },
          },
          {
            order: 3,
            action: "Keep Disallow rules only for private paths, for example /account.",
            code: null,
          },
        ]}
      />
    </div>
  ),
};

export const Json = {
  render: (): ReactElement => (
    <div className="max-w-2xl">
      <FixStepList
        steps={[
          {
            order: 1,
            action: "Publish an agent card at /.well-known/agent-card.json.",
            code: {
              code: '{\n  "name": "Example agent",\n  "url": "https://example.com/a2a",\n  "version": "1.0.0"\n}',
              title: "JSON",
              language: "json",
            },
          },
        ]}
      />
    </div>
  ),
};
