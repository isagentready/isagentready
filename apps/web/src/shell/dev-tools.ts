/**
 * The install commands of the MCP server and the agent skills. A port of `IsagentreadyWeb.DevTools`.
 */
import type { Platform } from "@isagentready/ui/features/platform-install";

/**
 * The tools of the "Scan" row: Claude Code and Codex CLI (maintainer choice), plus Docker as the tool-neutral route.
 * Gemini CLI left the row on 2026-12-08. Google replaced it with Antigravity CLI for consumers on 2026-06-18.
 */
export const mcpPlatforms: ReadonlyArray<Platform> = [
  {
    id: "claude",
    label: "Claude Code",
    command: "claude mcp add isagentready-mcp -- npx -y isagentready-mcp",
  },
  {
    id: "codex",
    label: "Codex CLI",
    command: "codex mcp add isagentready-mcp -- npx -y isagentready-mcp",
  },
  {
    id: "docker",
    label: "Docker",
    // Keep bartwaardenburg until a new isagentready-mcp release publishes ghcr.io/isagentready/isagentready-mcp.
    command: "docker run -i --rm ghcr.io/bartwaardenburg/isagentready-mcp",
  },
];

const skillsRepository = "https://github.com/isagentready/isagentready-skills.git";

/**
 * The tools of the "Fix" row: the top 3 of the Stack Overflow 2026 survey, in survey order.
 * Cursor left the row on 2026-12-08. It is now Grok Build and is number 4 in the survey.
 * The Claude Code command adds the marketplace and installs the plugin in one step.
 */
export const skillPlatforms: ReadonlyArray<Platform> = [
  {
    id: "claude",
    label: "Claude Code",
    command: "claude plugin install isagentready --marketplace isagentready/isagentready-skills",
  },
  {
    id: "copilot",
    label: "Copilot",
    command: `git clone ${skillsRepository} ~/.agents/skills/isagentready-skills`,
  },
  {
    id: "codex",
    label: "Codex",
    command: `git clone ${skillsRepository} ~/.agents/skills/isagentready-skills`,
  },
];
