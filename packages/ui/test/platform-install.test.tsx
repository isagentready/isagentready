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

/**
 * The opening tags of the monospace elements that hold a command, with the tag of the first word
 * of a command that wraps.
 */
const commandTags = (
  html: string,
): ReadonlyArray<{ readonly tag: string; readonly word: string | undefined }> =>
  [
    ...html.matchAll(
      /(<(?:code|span)\b[^>]*font-mono[^>]*>)(?:<span[^>]*>\$ <\/span>)?(<span[^>]*>)?claude\b/g,
    ),
  ].map(([, tag = "", word]) => ({ tag, word }));

describe("platform-install command text", () => {
  it("shows the full text of a long command in each variant", () => {
    const long: ReadonlyArray<Platform> = [
      {
        id: "claude",
        label: "Claude Code",
        command:
          "claude plugin install isagentready --marketplace isagentready/isagentready-skills",
      },
    ];
    const variants = [
      renderToStaticMarkup(<SkillInstallCard platforms={long} />),
      renderToStaticMarkup(
        <SkillInstallCard variant="inline" category="security" platforms={long} />,
      ),
      renderToStaticMarkup(<DevToolsCard mcpPlatforms={long} skillPlatforms={long} />),
      renderToStaticMarkup(
        <DevToolsCard variant="compact" mcpPlatforms={long} skillPlatforms={long} />,
      ),
    ];

    for (const html of variants) {
      const tags = commandTags(html);
      expect(tags.length).toBeGreaterThan(0);
      for (const { tag, word } of tags) {
        expect(tag).not.toContain("truncate");
        // The hero wraps the command. The other variants scroll, so a keyboard must reach them.
        if (word !== undefined) {
          expect(word).toMatch(/whitespace-nowrap|wrap-anywhere/);
          continue;
        }
        expect(tag).toContain('tabindex="0"');
        expect(tag).toContain("overflow-x-auto");
        expect(tag).toContain("whitespace-nowrap");
      }
    }
  });
});
