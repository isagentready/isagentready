import { describe, expect, it } from "vite-plus/test";
import { mcpPlatforms, skillPlatforms } from "../src/shell/dev-tools.ts";

describe("dev-tools install commands", () => {
  it("offers the scan tools in a fixed order, with Docker as the tool-neutral route", () => {
    expect(mcpPlatforms.map((platform) => platform.id)).toEqual(["claude", "codex", "docker"]);
  });

  it("offers the top 3 fix tools of the Stack Overflow 2026 survey, in survey order", () => {
    expect(skillPlatforms.map((platform) => platform.id)).toEqual(["claude", "copilot", "codex"]);
  });

  it("uses the isagentready organisation for skills repositories", () => {
    for (const platform of skillPlatforms) {
      expect(platform.command).not.toContain("bartwaardenburg");
    }

    const claude = skillPlatforms.find((platform) => platform.id === "claude");
    expect(claude?.command).toBe(
      "claude plugin install isagentready --marketplace isagentready/isagentready-skills",
    );

    const codex = skillPlatforms.find((platform) => platform.id === "codex");
    expect(codex?.command).toContain("https://github.com/isagentready/isagentready-skills.git");
  });

  it("keeps exactly 3 tabs in each row", () => {
    expect(mcpPlatforms).toHaveLength(3);
    expect(skillPlatforms).toHaveLength(3);
  });

  it("keeps the published bartwaardenburg container image until the org image exists", () => {
    const docker = mcpPlatforms.find((platform) => platform.id === "docker");
    expect(docker?.command).toBe("docker run -i --rm ghcr.io/bartwaardenburg/isagentready-mcp");
  });
});
