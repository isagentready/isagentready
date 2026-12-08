import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { blockingFonts } from "../scripts/blocking-fonts.ts";

const css = readFileSync(path.resolve(import.meta.dirname, "../src/styles/app.css"), "utf8");

describe("blockingFonts", () => {
  it("makes each font face of the stylesheet block, so a late font cannot leave the fallback in a screenshot", () => {
    const faces = blockingFonts(css).match(/@font-face\s*\{[^}]*\}/g) ?? [];
    const withDisplay = faces.filter((face) => face.includes("font-display"));
    expect(withDisplay.length).toBeGreaterThan(0);
    for (const face of withDisplay) {
      expect(face).toMatch(/font-display:\s*block;/);
    }
  });

  it("also rewrites the minified output of a build", () => {
    expect(blockingFonts("@font-face{font-family:Archivo;font-display:optional}")).toBe(
      "@font-face{font-family:Archivo;font-display:block}",
    );
  });

  it("keeps the --font-display variable and a font-display utility selector", () => {
    const rules =
      '--font-display:"Archivo";.focus\\:font-display:focus{font-family:var(--font-display)}';
    expect(blockingFonts(rules)).toBe(rules);
  });
});
