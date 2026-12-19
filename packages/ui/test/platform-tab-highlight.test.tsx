/**
 * Checks in Chromium that the highlight of the install tabs moves to the tab that the visitor
 * clicks. The test bundles the real PlatformTabs behaviour and builds the stylesheet of the site.
 */
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { DevToolsCard, type Platform } from "../src/features/platform-install.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const platforms: ReadonlyArray<Platform> = [
  { id: "claude", label: "Claude Code", command: "claude mcp add x" },
  { id: "codex", label: "Codex", command: "codex mcp add x" },
];

const buildBehaviour = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: path.join(import.meta.dirname, "../src/hooks/platform-tabs.ts"),
        formats: ["iife"],
        name: "behaviour",
      },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((file) => (file.type === "chunk" ? file.code : ""))
    .join("\n");
};

/** The labels of the tabs that look active: a visible bottom border and the heavier font. */
const highlighted = (page: Page, group: string): Promise<ReadonlyArray<string>> =>
  page.locator(`#${group} [role="tab"]`).evaluateAll(async (tabs) => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    return tabs.flatMap((tab) => {
      const { borderBottomColor, borderBottomStyle, borderBottomWidth, color, fontWeight } =
        getComputedStyle(tab);
      const underlined =
        borderBottomColor === color && borderBottomStyle === "solid" && borderBottomWidth === "2px";
      return underlined && Number(fontWeight) >= 600 ? [tab.textContent] : [];
    });
  });

describe("the highlight of the install tabs", () => {
  let css = "";
  let script = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    [css, script] = await Promise.all([buildCss(siteStylesheetEntry), buildBehaviour()]);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it.each(["light", "dark"])("moves to the clicked tab (%s)", async (theme) => {
    const page = (await browser?.newPage()) ?? expect.unreachable("the browser did not start");
    const markup = renderToStaticMarkup(
      <DevToolsCard mcpPlatforms={platforms} skillPlatforms={platforms} />,
    );
    await page.setContent(
      `<!doctype html><html data-theme="${theme}"><head><style>${css}</style></head><body>${markup}
      <script>${script};(behaviour.platformTabs ?? behaviour)(document.getElementById("mcp-platforms-hero"));</script></body></html>`,
    );
    expect(await highlighted(page, "mcp-platforms-hero")).toEqual(["Claude Code"]);

    await page.locator("#mcp-platforms-hero").getByRole("tab", { name: "Codex" }).click();
    await page.mouse.move(0, 0);

    expect(
      await page.locator("#mcp-platforms-hero [role=tabpanel]:visible").textContent(),
    ).toContain("codex mcp add x");
    expect(await highlighted(page, "mcp-platforms-hero")).toEqual(["Codex"]);
    await page.close();
  });
});
