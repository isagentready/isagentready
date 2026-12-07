/**
 * Compares the result states of the free tool pages with the Phoenix reference.
 *
 *     node apps/web/scripts/compare-tool-results.ts <phoenix-origin> <worker-origin> <out-dir>
 *
 * `compare-phoenix.ts` compares the empty pages. A result needs an interaction, so this script
 * drives both pages in Chromium with the same steps: it fills a form, submits it and waits for
 * the result or the error. It then compares the visible text of `<main>` and a screenshot of the
 * result at desktop and mobile width in the light and dark themes.
 *
 * Each scenario uses a paste mode, the llms.txt fields or an invalid input, so neither server
 * fetches a site: Phoenix refuses the local fixture sites, because they resolve to a private
 * address. The stack lane tests the fetch results against the fixture sites.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { PNG } from "pngjs";
import { pixelDifference } from "./pixels.ts";

type Scenario = {
  readonly name: string;
  readonly path: string;
  /** The steps of the visitor. */
  readonly act: (page: Page) => Promise<void>;
  /** The element that shows the outcome. */
  readonly result: string;
};

const robotsPaste = "User-agent: GPTBot\nDisallow: /private\n\nUser-agent: *\nAllow: /\n";

const jsonLdPaste = [
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Example","url":"https://example.com"}</script>',
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":""}</script>',
  '<script type="application/ld+json">{"@context":"https://example.org","@type":"Thing"}</script>',
].join("\n");

const pasteMode = async (page: Page, label: string): Promise<void> => {
  await page.getByRole("radio", { name: label }).click();
  await page.locator("#paste_body").waitFor();
};

const scenarios = (locale: "en" | "nl"): ReadonlyArray<Scenario> => [
  {
    name: `${locale}-robots-paste`,
    path: `/${locale}/tools/robots-txt-tester`,
    act: async (page) => {
      await pasteMode(page, locale === "en" ? "Paste robots.txt" : "robots.txt plakken");
      await page.locator("#paste_body").fill(robotsPaste);
      await page.locator("#paste_path").fill("/private/page");
      await page.locator("#robots-paste-form button[type=submit]").click();
    },
    result: "#robots-result",
  },
  {
    name: `${locale}-robots-invalid`,
    path: `/${locale}/tools/robots-txt-tester`,
    act: async (page) => {
      await page.locator("#fetch_url").fill("localhost");
      await page.locator("#robots-fetch-form button[type=submit]").click();
    },
    result: "#robots-form-error",
  },
  {
    name: `${locale}-schema-paste`,
    path: `/${locale}/tools/structured-data-validator`,
    act: async (page) => {
      await pasteMode(page, locale === "en" ? "Paste HTML or JSON-LD" : "HTML of JSON-LD plakken");
      await page.locator("#paste_body").fill(jsonLdPaste);
      await page.locator("#schema-paste-form button[type=submit]").click();
    },
    result: "#schema-result",
  },
  {
    name: `${locale}-schema-empty`,
    path: `/${locale}/tools/structured-data-validator`,
    act: async (page) => {
      await pasteMode(page, locale === "en" ? "Paste HTML or JSON-LD" : "HTML of JSON-LD plakken");
      await page.locator("#schema-paste-form button[type=submit]").click();
    },
    result: "#schema-form-error",
  },
  {
    name: `${locale}-llms-fields`,
    path: `/${locale}/tools/llms-txt-generator`,
    act: async (page) => {
      await page.locator("#llms_name").fill("Example Shop");
      await page.locator("#llms_summary").fill("Shoes and socks for people who walk.");
      await page
        .locator("#llms_sections")
        .fill("## Pages\n\n- [Pricing](https://example.com/pricing)\n");
      await page.locator("#llms_sections").blur();
    },
    result: "#llms-download",
  },
];

const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
] as const;

type Outcome = { readonly text: string; readonly shot: PNG };

const visit = async (
  browser: Browser,
  origin: string,
  scenario: Scenario,
  viewport: (typeof viewports)[number],
  theme: "light" | "dark",
): Promise<Outcome> => {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(`${origin}${scenario.path}`, { waitUntil: "networkidle" });
  // Phoenix needs its socket, the Worker needs hydration, before a form submits through script.
  await page.waitForTimeout(1500);
  await scenario.act(page);
  await page.locator(scenario.result).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(800);
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
  });
  await page.locator(scenario.result).scrollIntoViewIfNeeded();
  const text = (await page.locator("main").innerText()).replace(/\s+/g, " ").trim();
  const shot = PNG.sync.read(await page.screenshot({ fullPage: false }));
  await context.close();
  return { text, shot };
};

/** The first position where two texts differ, with some context. */
const textDifference = (left: string, right: string): string | null => {
  if (left === right) {
    return null;
  }
  let index = 0;
  while (index < left.length && left[index] === right[index]) {
    index += 1;
  }
  const from = Math.max(index - 60, 0);
  return `Phoenix "${left.slice(from, index + 120)}" | Worker "${right.slice(from, index + 120)}"`;
};

type View = {
  readonly scenario: Scenario;
  readonly viewport: (typeof viewports)[number];
  readonly theme: "light" | "dark";
};

/** One scenario at one viewport and theme on both servers: one line of the report. */
const compareView = async (
  browser: Browser,
  origins: readonly [string, string],
  { scenario, viewport, theme }: View,
  outDir: string,
): Promise<string> => {
  const label = `${scenario.name} ${viewport.name}-${theme}`;
  // A loaded machine can drop one visit, so a failed pair runs one more time.
  const pair = (): Promise<readonly [Outcome, Outcome]> =>
    Promise.all([
      visit(browser, origins[0], scenario, viewport, theme),
      visit(browser, origins[1], scenario, viewport, theme),
    ]);
  const outcome = await pair()
    .catch(pair)
    .catch((error: unknown) => String(error).slice(0, 200));
  if (typeof outcome === "string") {
    return `- \`${label}\`: failed: ${outcome}`;
  }
  const [left, right] = outcome;
  const pixels = pixelDifference(left.shot, right.shot);
  const text = textDifference(left.text, right.text);
  if (pixels.ratio > 0.005) {
    const name = `${scenario.name}-${viewport.name}-${theme}`;
    await writeFile(path.join(outDir, `${name}-phoenix.png`), PNG.sync.write(left.shot));
    await writeFile(path.join(outDir, `${name}-worker.png`), PNG.sync.write(right.shot));
    await writeFile(path.join(outDir, `${name}-diff.png`), PNG.sync.write(pixels.diff));
  }
  return `- \`${label}\`: ${(pixels.ratio * 100).toFixed(2)}% different pixels; text ${text === null ? "equal" : `differs: ${text}`}`;
};

const main = async (): Promise<void> => {
  const [
    phoenix = "http://localhost:4417",
    worker = "http://localhost:1337",
    outDir = "tool-report",
  ] = process.argv.slice(2);
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  const views = [...scenarios("en"), ...scenarios("nl")].flatMap((scenario) =>
    viewports.flatMap((viewport) =>
      (["light", "dark"] as const).map((theme) => ({ scenario, viewport, theme })),
    ),
  );
  const lines: Array<string> = ["# Tool result comparison", ""];
  for (const view of views) {
    lines.push(await compareView(browser, [phoenix, worker], view, outDir));
  }
  await browser.close();
  await writeFile(path.join(outDir, "report.md"), `${lines.join("\n")}\n`);
  process.stdout.write(`${lines.join("\n")}\n`);
};

await main();
