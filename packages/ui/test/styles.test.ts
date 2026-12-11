/**
 * The contracts of the stylesheet, checked on the CSS that Tailwind builds. A port of the CSS
 * checks in `assets/scripts/navigation-contract.test.mjs`.
 */
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "../src/styles/app.css");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/** Builds the stylesheet without minification and returns the CSS. Lightning CSS still shortens values. */
const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: { write: false, minify: false, cssMinify: false, rollupOptions: { input: entry } },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};

/** The rule blocks inside each `prefers-reduced-motion: reduce` media query. */
const reducedMotionBlocks = (css: string): ReadonlyArray<string> =>
  css.split("@media (prefers-reduced-motion: reduce)").slice(1);

/** The body of each media query with the condition, up to its closing brace. */
const mediaBlocks = (css: string, condition: string): ReadonlyArray<string> =>
  css
    .split(`@media ${condition}`)
    .slice(1)
    .map((rest) => {
      const start = rest.indexOf("{");
      let depth = 0;
      for (let index = start; index < rest.length; index += 1) {
        depth += rest[index] === "{" ? 1 : rest[index] === "}" ? -1 : 0;
        if (depth === 0) return rest.slice(start + 1, index);
      }
      return rest.slice(start + 1);
    });

/** The declarations of the first rule for the selector in a block, or an empty string. */
const ruleOf = (block: string, selector: RegExp): string => {
  const match = new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`).exec(block);
  return match?.[1] ?? "";
};

describe("the built stylesheet", () => {
  let css = "";

  beforeAll(async () => {
    css = await buildCss();
  }, 120_000);

  it("keeps the dynamic desktop navigation icons", () => {
    for (const icon of [
      "ph-scan-duotone",
      "ph-arrows-left-right-duotone",
      "ph-bell-duotone",
      "ph-flask-duotone",
      "ph-code-duotone",
      "ph-info-duotone",
      "ph-folder-open-duotone",
    ]) {
      expect(css).toContain(`.${icon} {`);
    }
  });

  it("keeps each icon painted in a system color in a forced colors mode", () => {
    // An icon is a mask over its background. A forced colors mode resets the background to the
    // page color, so the icon keeps its own paint in the system color that the browser gives the
    // text around it. The rules have equal specificity, so the later rule wins: a disabled
    // control is gray, also in a link.
    const block = mediaBlocks(css, "(forced-colors: active)").find((found) =>
      found.includes(".ph-scan-duotone"),
    );
    const rules = [...(block ?? "").matchAll(/([^{}]*\.ph-scan-duotone)\s*\{([^}]*)\}/g)].map(
      ([, selector, body]) =>
        `${selector?.trim()} => ${/color:\s*([a-z]+) !important/i.exec(body ?? "")?.[1]?.toLowerCase()}`,
    );
    expect(rules).toEqual([
      ".ph-scan-duotone => canvastext",
      ":where(:any-link, summary) .ph-scan-duotone => linktext",
      ":where(button, input, select, textarea) .ph-scan-duotone => buttontext",
      ":where(:disabled, :disabled ~ *) .ph-scan-duotone => graytext",
    ]);
    expect(ruleOf(block ?? "", /\.ph-scan-duotone/)).toMatch(/forced-color-adjust:\s*none/);
    // No forced colors rule replaces the background that paints the icon.
    expect(block).not.toMatch(/background/);
    // The mask shows the background, so the background paints the forced color.
    expect(ruleOf(css, /\.ph-scan-duotone/)).toMatch(/background-color:\s*currentColor/i);
  });

  it("collapses every transition and animation with reduced motion", () => {
    const universal = reducedMotionBlocks(css)
      .map((block) => ruleOf(block, /\*, \*?::?before, \*?::?after/))
      .find((rule) => rule !== "");
    expect(universal).toMatch(/transition-duration: 0?\.01ms !important/);
    expect(universal).toMatch(/animation-duration: 0?\.01ms !important/);
    expect(universal).toMatch(/animation-iteration-count: 1 !important/);
  });

  it("stops the press transitions, the mobile menu and its items with reduced motion", () => {
    const blocks = reducedMotionBlocks(css);
    const reduced = (selector: RegExp): ReadonlyArray<string> =>
      blocks.map((block) => ruleOf(block, selector)).filter((rule) => rule !== "");
    for (const utility of [/\.btn-transition/, /\.icon-btn-transition/, /\.card-transition/]) {
      expect(reduced(utility).join("\n"), utility.source).toMatch(/transition: none !important/);
    }
    expect(reduced(/\.mobile-menu /).join("\n")).toMatch(/transition: none !important/);
    expect(reduced(/\.mobile-menu-item/).join("\n")).toMatch(
      /animation-duration: 0?\.01ms !important/,
    );
  });

  it("points the arrow of an open collapse up also with reduced motion", () => {
    // daisyUI 5.8 sets the open rotation only in `prefers-reduced-motion: no-preference`.
    // An unlayered rule at the top level applies the rotation for every visitor.
    const topLevelRule =
      /^\.collapse-arrow:is\(\[open\], \.collapse-open\) > \.collapse-title:{1,2}after\s*\{([^}]*)\}/m.exec(
        css,
      );
    expect(topLevelRule?.[1] ?? "").toMatch(/transform:\s*translateY\(-50%\) rotate\(225deg\)/);
  });

  it("keeps the code block copy button visible on touch devices without hover", () => {
    expect(css).toMatch(
      /@media\s*\(hover:\s*none\)\s*\{\s*\.code-block-copy\s*\{[^}]*opacity:\s*1/s,
    );
  });

  it("keeps table headers at full base-content so Eyebrow table headers pass contrast", () => {
    expect(css).toMatch(
      /\.table\s+:where\(thead,\s*tfoot\)\s*\{\s*color:\s*var\(--color-base-content\)/,
    );
  });

  it("gives scrollable code blocks inner code padding and an overflow fade cue", () => {
    expect(css).toMatch(/\.code-block\s+pre\.highlight\s+code\s*\{[^}]*display:\s*inline-block/s);
    expect(css).toMatch(
      /\.code-block-body\[data-overflow-right="true"\]:?:after\s*\{[^}]*linear-gradient/s,
    );
  });

  it("wraps long compound words in headings without horizontal overflow", () => {
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4\s*\{[^}]*overflow-wrap:\s*break-word/s);
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4\s*\{[^}]*hyphens:\s*auto/s);
    for (const utility of [/\.text-editorial-heading/, /\.text-display/, /\.text-card-title/]) {
      const rule = ruleOf(css, utility);
      expect(rule, utility.source).toMatch(/overflow-wrap:\s*break-word/);
      expect(rule, utility.source).toMatch(/hyphens:\s*auto/);
    }
  });

  it("declares metric-matched fallback fonts for Archivo and DM Sans", () => {
    expect(css).toContain('"Archivo Fallback"');
    expect(css).toContain('"DM Sans Fallback"');
    expect(css).toContain("size-adjust:");
    expect(css).toMatch(/--font-display:\s*"Archivo",\s*"Archivo Fallback"/);
    expect(css).toMatch(/--font-body:\s*"DM Sans",\s*"DM Sans Fallback"/);
  });

  it("loads the self-hosted Archivo file for the weights 700 to 800 and no Clash Display", () => {
    const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
    const archivo = faces.filter((face) => /font-family:\s*"?Archivo"?;/.test(face));
    expect(archivo).toHaveLength(1);
    expect(archivo[0]).toMatch(/Archivo-Variable[^"')]*\.woff2/);
    expect(archivo[0]).toMatch(/font-weight:\s*700 800/);
    expect(css).not.toMatch(/Clash ?Display/i);
  });

  it("never swaps Archivo in after the first paint", () => {
    const faces = (css.match(/@font-face\s*\{[^}]*\}/g) ?? []).filter((face) =>
      /font-family:\s*"?Archivo"?;/.test(face),
    );
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatch(/font-display:\s*optional/);
  });

  it("never swaps DM Sans in after the first paint", () => {
    const faces = (css.match(/@font-face\s*\{[^}]*\}/g) ?? []).filter((face) =>
      /font-family:\s*"?DM Sans"?;/.test(face),
    );
    expect(faces).toHaveLength(2);
    for (const face of faces) {
      expect(face).toMatch(/font-display:\s*optional/);
    }
  });

  it("gives each DM Sans weight a fallback face from the matching Arial weight", () => {
    const faces = (css.match(/@font-face\s*\{[^}]*\}/g) ?? []).filter((face) =>
      /font-family:\s*"?DM Sans Fallback"?;/.test(face),
    );
    const faceFor = (weight: number): string =>
      faces.find((face) => {
        const [low = "", high = low] =
          /font-weight:\s*([^;]+);/.exec(face)?.[1]?.split(/\s+/) ?? [];
        return Number(low) <= weight && weight <= Number(high);
      }) ?? "";
    for (const weight of [400, 500]) {
      expect(faceFor(weight), String(weight)).toMatch(/src:\s*local\("?Arial"?\)/);
    }
    for (const weight of [600, 700]) {
      expect(faceFor(weight), String(weight)).toMatch(/src:\s*local\("?Arial Bold"?\)/);
    }
    expect(new Set([400, 500, 600, 700].map(faceFor)).size).toBe(4);
  });

  it("sets weight 800 for page titles and scores, and 700 for the other headings", () => {
    const weight = (selector: RegExp): string =>
      /font-weight:\s*(\d+)/.exec(ruleOf(css, selector))?.[1] ?? "";
    expect(weight(/\.text-editorial-heading(?=\s*\{)/)).toBe("700");
    expect(weight(/\.text-editorial-heading:where\(h1\)/)).toBe("800");
    expect(weight(/\.text-display(?=\s*\{)/)).toBe("700");
    expect(weight(/\.text-display:where\(h1\)/)).toBe("800");
    expect(weight(/\.text-card-title(?=\s*\{)/)).toBe("700");
    expect(weight(/\.text-score(?=\s*\{)/)).toBe("800");
  });
});
