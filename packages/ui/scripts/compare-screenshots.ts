/**
 * Compares screenshots of the Phoenix stories with screenshots of the React stories.
 *
 * Start the Phoenix Storybook and build the React Storybook first (see
 * docs/development/design-system.md), then run:
 *
 *     pnpm --filter @isagentready/ui compare-screenshots [phoenix-url] [storybook-dir] [output-dir] [story-prefix]
 *
 * For each story, each variation group, each theme and each viewport, the script takes a
 * screenshot of the variation sandbox on both sides and counts the pixels that differ.
 * It writes `report.json`. For each comparison with a difference, it also writes the diff image
 * and both screenshots.
 */
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { chromium, type Locator, type Page } from "playwright";
import { PNG } from "pngjs";
import { blockingFonts } from "./blocking-fonts.ts";

const phoenixUrl = process.argv[2] ?? "http://127.0.0.1:4417";
const storybookDir = path.resolve(process.argv[3] ?? "storybook-static");
const outputDir = path.resolve(process.argv[4] ?? "screenshot-report");
/** Compares only the stories whose name starts with this prefix, for example `atoms/`. */
const storyPrefix = process.argv[5] ?? "";

const themes = ["light", "dark"] as const;
const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
] as const;

/**
 * Stops the animations and the transitions, the same as the Phoenix visual tests do. The wrapper
 * of Phoenix Storybook turns on font smoothing, which the application does not. Both sides get
 * the font smoothing of the application.
 */
const stillStyle = [
  "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }",
  "* { -webkit-font-smoothing: auto !important; -moz-osx-font-smoothing: auto !important; }",
].join("\n");

type Entry = { readonly id: string; readonly importPath: string; readonly type: string };

/** The value of a key of an object, or undefined for another value. */
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The values of an object, or no values for another value. */
const valuesOf = (value: unknown): ReadonlyArray<unknown> =>
  typeof value === "object" && value !== null ? Object.values(value) : [];

const isEntry = (value: unknown): value is Entry =>
  ["id", "importPath", "type"].every((key) => typeof field(value, key) === "string");

/** The Storybook story ids of each Phoenix story, in the order of the variation groups. */
const storyIds = async (): Promise<ReadonlyMap<string, ReadonlyArray<string>>> => {
  const index: unknown = JSON.parse(await readFile(path.join(storybookDir, "index.json"), "utf8"));
  const entries = valuesOf(field(index, "entries"));
  const stories = new Map<string, Array<string>>();
  for (const entry of entries.filter(isEntry).filter((item) => item.type === "story")) {
    const story = entry.importPath.replace("./stories/", "").replace(".stories.tsx", "");
    stories.set(story, [...(stories.get(story) ?? []), entry.id]);
  }
  return stories;
};

const contentTypes: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** The file of the Storybook build for a request URL, or null outside the build. */
const requestPath = (url: string | undefined): string => {
  const pathname = decodeURIComponent(new URL(url ?? "/", "http://localhost").pathname);
  return pathname === "/" ? "index.html" : pathname;
};

const buildFile = (url: string | undefined): string | null => {
  const file = path.join(storybookDir, requestPath(url));
  return file.startsWith(storybookDir) && existsSync(file) ? file : null;
};

/** Serves the static Storybook build on a free port. */
const serve = (): Promise<{ readonly server: Server; readonly url: string }> =>
  new Promise((resolve) => {
    const server = createServer((request, response) => {
      const file = buildFile(request.url);
      if (file === null) {
        response.writeHead(404).end();
        return;
      }
      const contentType = contentTypes[path.extname(file)] ?? "application/octet-stream";
      response.writeHead(200, { "content-type": contentType });
      if (path.extname(file) === ".css") {
        response.end(blockingFonts(readFileSync(file, "utf8")));
        return;
      }
      createReadStream(file).pipe(response);
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${String(field(server.address(), "port"))}` });
    });
  });

/**
 * Sets the theme on `<html>` and on each sandbox. Phoenix Storybook sets `data-theme` on each
 * sandbox from its `dark` class, and sets it again when the class changes.
 */
const setTheme = (page: Page, theme: string): Promise<void> =>
  page.evaluate((value) => {
    for (const element of [
      document.documentElement,
      ...document.querySelectorAll(".psb-sandbox"),
    ]) {
      element.classList.toggle("dark", value === "dark");
      element.setAttribute("data-theme", value);
    }
  }, theme);

const settle = async (page: Page, theme: string): Promise<void> => {
  await setTheme(page, theme);
  await page.addStyleTag({ content: stillStyle });
  await page.evaluate(() => document.fonts.ready);
  // The chart renderers draw after the mount and run their D3 transitions.
  const charts = await page.locator("[data-config]").count();
  await page.waitForTimeout(charts > 0 ? 2500 : 300);
  // A LiveView patch during the wait can reset the theme of a sandbox.
  await setTheme(page, theme);
};

const phoenixStoryFile = (story: string): string =>
  path.resolve(import.meta.dirname, "../../../storybook", `${story}.story.exs`);

/** The screenshot of an element, or null when the element has no visible box. */
const shot = async (element: Locator): Promise<Buffer | null> =>
  (await element.isVisible()) ? element.screenshot() : null;

type PhoenixShots = {
  /** An example story renders one example and no variation sandboxes. */
  readonly example: boolean;
  readonly shots: ReadonlyArray<Buffer | null>;
};

/** The Phoenix page of a story, and whether the story is an example story. */
const phoenixPage = async (
  story: string,
): Promise<{ readonly url: string; readonly example: boolean } | null> => {
  if (!existsSync(phoenixStoryFile(story))) {
    return null;
  }
  const source = await readFile(phoenixStoryFile(story), "utf8");
  const example = source.includes("PhoenixStorybook.Story, :example");
  return {
    url: `${phoenixUrl}/storybook/${example ? "iframe" : "visual_tests"}/${story}`,
    example,
  };
};

/**
 * Shows only the sandbox with the index. A sandbox lower on the page starts at a fractional
 * position, which moves its pixels. A single sandbox starts at a whole pixel, as in React.
 * The sandbox then scrolls to the top of the viewport, so a fixed element (a flash toast) has
 * the same place in the sandbox as in React.
 */
const showOnly = (page: Page, selector: string, index: number): Promise<void> =>
  page.evaluate(
    ([target, shown]) => {
      for (const [position, element] of [
        ...document.querySelectorAll<HTMLElement>(target),
      ].entries()) {
        (element.closest<HTMLElement>(".psb") ?? element).style.display =
          position === shown ? "" : "none";
      }
      document.body.style.paddingBottom = "100vh";
      document.querySelectorAll(target)[shown]?.scrollIntoView({ block: "start" });
    },
    [selector, index] as const,
  );

/**
 * Opens a Phoenix Storybook page and waits until LiveView connects. The open socket of LiveView
 * can keep the network busy, so the script does not wait for an idle network.
 */
const openPhoenix = async (page: Page, url: string): Promise<void> => {
  await page.goto(url, { waitUntil: "load" });
  await page.locator(".phx-connected").first().waitFor({ state: "attached" });
};

type PhoenixTarget = { readonly url: string; readonly selector: string; readonly theme: string };

/**
 * The screenshot of one sandbox, on a page that loads again for each sandbox. A screenshot of an
 * element taller than the viewport changes how Chrome paints the text of the next sandbox on the
 * same page, so each sandbox gets a new page, the same as each React story.
 */
const sandboxShot = async (
  page: Page,
  { url, selector, theme }: PhoenixTarget,
  index: number,
): Promise<Buffer | null> => {
  await openPhoenix(page, url);
  await settle(page, theme);
  await showOnly(page, selector, index);
  return shot(page.locator(selector).nth(index));
};

const shotsOf = async (
  page: Page,
  target: PhoenixTarget,
): Promise<ReadonlyArray<Buffer | null>> => {
  await openPhoenix(page, target.url);
  const count = await page.locator(target.selector).count();
  const shots: Array<Buffer | null> = [];
  for (let index = 0; index < count; index += 1) {
    shots.push(await sandboxShot(page, target, index));
  }
  return shots;
};

/**
 * The screenshots of the variation sandboxes of a Phoenix story page. The container of an example
 * story has no box of its own, so the screenshot is of its content.
 */
const phoenixShots = async (page: Page, story: string, theme: string): Promise<PhoenixShots> => {
  const target = await phoenixPage(story);
  if (target === null) {
    return { example: false, shots: [] };
  }
  const selector = target.example ? '[id^="example-"] > *' : ".psb-sandbox:not(body)";
  return {
    example: target.example,
    shots: await shotsOf(page, { url: target.url, selector, theme }),
  };
};

const reactShot = async (
  page: Page,
  storybookUrl: string,
  id: string,
  theme: string,
  example: boolean,
): Promise<Buffer | null> => {
  await page.goto(`${storybookUrl}/iframe.html?id=${id}&viewMode=story`, {
    waitUntil: "networkidle",
  });
  await settle(page, theme);
  return shot(page.locator(example ? ".psb-sandbox > *" : ".psb-sandbox").first());
};

/** Pads an image to a size with transparent pixels. */
const padded = (image: PNG, width: number, height: number): PNG => {
  const result = new PNG({ width, height });
  PNG.bitblt(image, result, 0, 0, image.width, image.height, 0, 0);
  return result;
};

type Comparison = {
  readonly story: string;
  readonly group: number;
  readonly theme: string;
  readonly viewport: string;
  readonly phoenixSize: string;
  readonly reactSize: string;
  readonly differentPixels: number;
  readonly ratio: number;
  /** Set when a side has no visible element to compare. */
  readonly note?: string;
};

const compare = async (
  phoenix: Buffer,
  react: Buffer,
  diffFile: string,
): Promise<Pick<Comparison, "phoenixSize" | "reactSize" | "differentPixels" | "ratio">> => {
  const left = PNG.sync.read(phoenix);
  const right = PNG.sync.read(react);
  const width = Math.max(left.width, right.width);
  const height = Math.max(left.height, right.height);
  const diff = new PNG({ width, height });
  const differentPixels = pixelmatch(
    padded(left, width, height).data,
    padded(right, width, height).data,
    diff.data,
    width,
    height,
    { threshold: 0.1 },
  );
  if (differentPixels > 0) {
    await writeFile(diffFile, PNG.sync.write(diff));
    await writeFile(diffFile.replace(".diff.png", ".phoenix.png"), phoenix);
    await writeFile(diffFile.replace(".diff.png", ".react.png"), react);
  }
  return {
    phoenixSize: `${left.width}x${left.height}`,
    reactSize: `${right.width}x${right.height}`,
    differentPixels,
    ratio: differentPixels / (width * height),
  };
};

/** The result of a comparison without a visible element on one side. */
const notVisible = { phoenixSize: "", reactSize: "", differentPixels: 0, ratio: 1 } as const;

type Target = {
  readonly page: Page;
  readonly storybookUrl: string;
  readonly theme: string;
  readonly viewport: string;
};

type Group = {
  readonly story: string;
  readonly group: number;
  readonly id: string;
  readonly example: boolean;
};

/** Compares one variation group with its Phoenix screenshot. */
const compareGroup = async (
  target: Target,
  { story, group, id, example }: Group,
  phoenix: Buffer | null,
): Promise<Comparison> => {
  const { page, storybookUrl, theme, viewport } = target;
  const react = await reactShot(page, storybookUrl, id, theme, example);
  const base = { story, group, theme, viewport };
  if (phoenix === null || react === null) {
    return {
      ...base,
      ...notVisible,
      note: `${phoenix === null ? "Phoenix" : "React"} element not visible`,
    };
  }
  const name = `${story.replaceAll("/", "__")}--${group}--${theme}--${viewport}`;
  return { ...base, ...(await compare(phoenix, react, path.join(outputDir, `${name}.diff.png`))) };
};

/** Compares each variation group of a story that has a Phoenix screenshot. */
const compareStory = async (
  target: Target,
  story: string,
  ids: ReadonlyArray<string>,
): Promise<ReadonlyArray<Comparison>> => {
  const { example, shots } = await phoenixShots(target.page, story, target.theme);
  const results: Array<Comparison> = [];
  for (const [group, id] of ids.slice(0, shots.length).entries()) {
    results.push(await compareGroup(target, { story, group, id, example }, shots[group] ?? null));
  }
  return results;
};

const run = async (): Promise<ReadonlyArray<Comparison>> => {
  await mkdir(outputDir, { recursive: true });
  const ids = await storyIds();
  const { server, url } = await serve();
  const browser = await chromium.launch();
  const results: Array<Comparison> = [];
  for (const viewport of viewports) {
    const page = await browser.newPage({
      viewport,
      deviceScaleFactor: 1,
      locale: "en-US",
      timezoneId: "Europe/Amsterdam",
    });
    for (const theme of themes) {
      const target = { page, storybookUrl: url, theme, viewport: viewport.name };
      for (const [story, storyGroups] of [...ids].filter(([name]) =>
        name.startsWith(storyPrefix),
      )) {
        results.push(...(await compareStory(target, story, storyGroups)));
      }
    }
    await page.close();
  }
  await browser.close();
  server.close();
  return results;
};

const results = await run();
await writeFile(path.join(outputDir, "report.json"), `${JSON.stringify(results, null, 2)}\n`);
const different = results.filter((result) => result.ratio > 0.005);
process.stdout.write(
  `${results.length} comparisons, ${different.length} above 0.5% different pixels\n`,
);
for (const result of different) {
  process.stdout.write(
    `${result.story} group ${result.group} ${result.theme} ${result.viewport}: ${(result.ratio * 100).toFixed(2)}% (${result.note ?? `${result.phoenixSize} vs ${result.reactSize}`})\n`,
  );
}
