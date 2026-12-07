import { describe, expect, it } from "vite-plus/test";
import { mcpPlatforms, skillPlatforms } from "../src/shell/dev-tools.ts";

describe("dev-tools install commands", () => {
  it("uses the isagentready organisation for skills repositories", () => {
    for (const platform of skillPlatforms) {
      expect(platform.command).not.toContain("bartwaardenburg");
    }

    const claude = skillPlatforms.find((platform) => platform.id === "claude");
    expect(claude?.command).toBe("/plugin marketplace add isagentready/isagentready-skills");

    const cursor = skillPlatforms.find((platform) => platform.id === "cursor");
    expect(cursor?.command).toContain("https://github.com/isagentready/isagentready-skills.git");
  });

  it("keeps the published bartwaardenburg container image until the org image exists", () => {
    const docker = mcpPlatforms.find((platform) => platform.id === "docker");
    expect(docker?.command).toBe("docker run -i --rm ghcr.io/bartwaardenburg/isagentready-mcp");
  });
});
