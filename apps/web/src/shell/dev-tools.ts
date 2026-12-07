/**
 * The install commands of the MCP server and the agent skills. A port of `IsagentreadyWeb.DevTools`.
 */
import type { Platform } from "@isagentready/ui/features/platform-install";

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
    id: "gemini",
    label: "Gemini CLI",
    command: "gemini mcp add isagentready-mcp -- npx -y isagentready-mcp",
  },
  {
    id: "docker",
    label: "Docker",
    // Keep bartwaardenburg until a new isagentready-mcp release publishes ghcr.io/isagentready/isagentready-mcp.
    command: "docker run -i --rm ghcr.io/bartwaardenburg/isagentready-mcp",
  },
];

const skillsRepository = "https://github.com/isagentready/isagentready-skills.git";

export const skillPlatforms: ReadonlyArray<Platform> = [
  {
    id: "claude",
    label: "Claude Code",
    command: "/plugin marketplace add isagentready/isagentready-skills",
  },
  {
    id: "cursor",
    label: "Cursor",
    command: `git clone ${skillsRepository} ~/.cursor/skills/isagentready-skills`,
  },
  {
    id: "codex",
    label: "Codex",
    command: `git clone ${skillsRepository} ~/.agents/skills/isagentready-skills`,
  },
  {
    id: "windsurf",
    label: "Windsurf",
    command: `git clone ${skillsRepository} ~/.codeium/windsurf/skills/isagentready-skills`,
  },
  {
    id: "copilot",
    label: "Copilot",
    command: `git clone ${skillsRepository} ~/.agents/skills/isagentready-skills`,
  },
  { id: "gemini", label: "Gemini CLI", command: `gemini skills install ${skillsRepository}` },
  {
    id: "amp",
    label: "Amp",
    command: `git clone ${skillsRepository} ~/.config/agents/skills/isagentready-skills`,
  },
];
