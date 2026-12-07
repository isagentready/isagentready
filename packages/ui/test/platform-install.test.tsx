import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  DevToolsCard,
  SkillInstallCard,
  type Platform,
} from "../src/features/platform-install.tsx";

const platforms: ReadonlyArray<Platform> = [
  {
    id: "claude",
    label: "Claude Code",
    command: "/plugin marketplace add isagentready/isagentready-skills",
  },
];

describe("platform-install links", () => {
  it("links SkillInstallCard and DevToolsCard to the isagentready organisation repository", () => {
    const skillHtml = renderToStaticMarkup(
      <SkillInstallCard id="skills-org" platforms={platforms} failingCategories={[]} />,
    );
    expect(skillHtml).toContain('href="https://github.com/isagentready/isagentready-skills"');
    expect(skillHtml).not.toContain("bartwaardenburg/isagentready-skills");

    const devToolsHtml = renderToStaticMarkup(
      <DevToolsCard id="devtools-org" mcpPlatforms={platforms} skillPlatforms={platforms} />,
    );
    expect(devToolsHtml).toContain('href="https://github.com/isagentready/isagentready-skills"');
    expect(devToolsHtml).not.toContain("bartwaardenburg/isagentready-skills");
  });
});
