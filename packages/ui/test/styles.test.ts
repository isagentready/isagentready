/**
 * The contracts of the stylesheet, checked on the CSS that Tailwind builds. A port of the CSS
 * checks in `assets/scripts/navigation-contract.test.mjs`.
 */
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss } from "./build-css.ts";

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

/** The elements with an icon class, as Lightning CSS writes the selector. */
const iconSelector = '[class^="ph-"], [class*=" ph-"]';

/** The declarations that all icon classes share. */
const sharedIconRule = (css: string): string =>
  css.split(`:where(${iconSelector}) {`)[1]?.split("}")[0] ?? "";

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
      found.includes(iconSelector),
    );
    const rules = [...(block ?? "").matchAll(/([^{}]*)\{([^}]*)\}/g)].map(
      ([, selector, body]) =>
        `${selector?.trim().replace(iconSelector, "icon")} => ${/color:\s*([a-z]+) !important/i.exec(body ?? "")?.[1]?.toLowerCase()}`,
    );
    expect(rules).toEqual([
      ":is(icon) => canvastext",
      ":where(:any-link, summary) :is(icon) => linktext",
      ":where(button, input, select, textarea) :is(icon) => buttontext",
      ":where(:disabled, :disabled ~ *) :is(icon) => graytext",
    ]);
    expect(block).toMatch(/forced-color-adjust:\s*none/);
    // No forced colors rule replaces the background that paints the icon.
    expect(block).not.toMatch(/background/);
    // The mask shows the background, so the background paints the forced color.
    expect(sharedIconRule(css)).toMatch(/background-color:\s*currentColor/i);
  });

  it("writes the paint of the icons once, and only the SVG of each icon", () => {
    // Each visitor loads the stylesheet before the first paint, so a declaration that each of the
    // icon classes repeats makes every page slower.
    expect(sharedIconRule(css)).toMatch(/mask:\s*var\(--ph-icon\)/);
    const icons = [...css.matchAll(/\.ph-[a-z0-9-]+ \{([^}]*)\}/g)].map(([, body]) => body ?? "");
    expect(icons.length).toBeGreaterThan(50);
    for (const body of icons) {
      expect(body.trim()).toMatch(/^--ph-icon: url\("data:image\/svg\+xml,[^"]+"\);$/);
    }
  });

  it("leaves out the daisyUI components that the site does not use", () => {
    for (const component of ["menu", "steps", "timeline", "tooltip", "status"]) {
      expect(css, component).not.toMatch(new RegExp(`\\.${component}\\b[^{]*\\{`));
    }
    for (const component of ["btn", "input", "select", "table", "alert"]) {
      expect(css, component).toContain(`.${component} {`);
    }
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
