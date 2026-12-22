/** The app view in Chromium, in the fake host: layout, accessibility, keyboard and motion. */
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { type Browser, chromium, type Frame, type Page } from "playwright";
import { fakeHostPage, type FakeHostSetup, type HostReply } from "../fake-host/page.ts";
import { type Fields, fieldsOf, listOf } from "../src/values.ts";
import { appHtml } from "../src/views.ts";
import recorded from "./fixtures/tool-results.json" with { type: "json" };

const SITE = "https://isagentready.com";
const READ = "tools/call get_scan_results";
const SCAN = "tools/call scan_website";
const COMPARE = "tools/call compare_websites";
const WAIT = { timeout: 10_000 };
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const results = fieldsOf(recorded);
const result = (name: string): HostReply => ({ kind: "result", result: fieldsOf(results[name]) });
/** The recording has a current scan. A report of contract 3.2 is for an older one. */
const older: HostReply = {
  kind: "result",
  result: {
    structuredContent: {
      ...fieldsOf(fieldsOf(results["v3"])["structuredContent"]),
      methodology_version: "2026-10-30",
    },
  },
};
const toolError = (text: string, reason: Fields): HostReply => ({
  kind: "result",
  result: {
    content: [{ type: "text", text }],
    isError: true,
    _meta: { "io.isagentready/error": reason },
  },
});

/** What the host answers, and the state that the view then shows. */
interface Scenario {
  readonly reply: HostReply;
  readonly state: string;
  /** The site that the person asks for. The default is `isagentready.com`. */
  readonly site?: string;
  /** The button of Home that the test uses. */
  readonly button?: "Scan";
  /** The answer of `compare_websites`. The test then compares from the report. */
  readonly compare?: HostReply;
  /** The other site of the comparison. The default is `fallow.tools`. */
  readonly other?: string;
}

/** Both scans are complete, so the view asks for a click after its first poll. */
const comparing = fieldsOf(fieldsOf(results["comparing"])["structuredContent"]);
const bothCompleted: HostReply = {
  kind: "result",
  result: {
    structuredContent: {
      ...comparing,
      right: { ...fieldsOf(comparing["right"]), status: "completed" },
    },
  },
};

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  report: { reply: result("v4"), state: "report" },
  older: {
    reply: {
      kind: "sequence",
      replies: [toolError("Older", { code: "report_contract" }), older],
    },
    state: "report",
  },
  "not measurable": {
    reply: result("blocked"),
    state: "report",
    site: "webmcpaudit.com",
  },
  "not found": { reply: result("notFound"), state: "not_found", site: "docs.isagentready.com" },
  running: { reply: result("started"), state: "running", site: "docs.isagentready.com" },
  loading: { reply: { kind: "silent" }, state: "loading" },
  "long error": { reply: toolError("x".repeat(300), {}), state: "failed" },
  "recent scan": { reply: result("v4"), state: "report", button: "Scan" },
  "scan limit": {
    reply: toolError("Limit", { code: "rate_limited", retry_after_seconds: 1440 }),
    state: "limit",
    button: "Scan",
  },
  "scan without a result": {
    reply: result("notFound"),
    state: "unfinished",
    site: "docs.isagentready.com",
    button: "Scan",
  },
  "scan that does not start": { reply: toolError("Error", {}), state: "failed", button: "Scan" },
  comparison: { reply: result("v4"), state: "ready", compare: result("compared") },
  "no comparison": {
    reply: result("v4"),
    state: "ready",
    compare: result("notComparable"),
    other: "webmcpaudit.com",
  },
  "comparison that runs": {
    reply: result("v4"),
    state: "running",
    compare: result("comparing"),
    other: "docs.isagentready.com",
  },
  "comparison with two reports": {
    reply: result("v4"),
    state: "scanned",
    compare: bothCompleted,
    other: "docs.isagentready.com",
  },
  "comparison that fails": {
    reply: result("v4"),
    state: "failed",
    compare: toolError("x".repeat(300), {}),
  },
  failed: { reply: { kind: "error", code: -32_000, message: "x" }, state: "failed" },
};

const setupOf = (
  reply: HostReply,
  hostContext: Fields = {},
  before = "",
  compare: HostReply = reply,
): FakeHostSetup => ({
  view: appHtml(SITE),
  protocol: {
    mode: "strict",
    toolInput: {},
    toolResult: { content: [], structuredContent: { entry: "global" } },
  },
  hostContext: { theme: "light", locale: "en-US", ...hostContext },
  hostCapabilities: { openLinks: {} },
  resourceDomains: [SITE],
  replies: { [READ]: reply, [SCAN]: reply, [COMPARE]: compare },
  before,
});

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);
afterAll(() => browser.close());

interface View {
  readonly page: Page;
  readonly frame: Frame;
  /** Each script error, and each error text of the console except a missing favicon. */
  readonly errors: ReadonlyArray<string>;
}

const openView = async (
  setup: FakeHostSetup,
  options: { readonly width?: number; readonly reducedMotion?: "reduce" } = {},
): Promise<View> => {
  const context = await browser.newContext({
    viewport: { width: 820, height: 860 },
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  const page = await context.newPage();
  const errors: Array<string> = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  // The tests use no network. Without the image, the favicon stays a letter.
  await page.route(`${SITE}/**`, (route) => route.abort());
  await page.setContent(fakeHostPage(setup));
  await page.evaluate(
    (width) => document.body.style.setProperty("--view-width", `${width}px`),
    options.width ?? 400,
  );
  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  if (frame === null) {
    return Promise.reject(new Error("The host has no view"));
  }
  await frame.waitForSelector("html[data-theme]", WAIT);
  return { page, frame, errors };
};

const waitForState = (frame: Frame, state: string): Promise<unknown> =>
  frame.waitForSelector(`#app[data-state="${state}"]`, WAIT);

const openSite = async (
  frame: Frame,
  { state, site, button }: Omit<Scenario, "reply">,
): Promise<void> => {
  await frame.fill("#website", site ?? "isagentready.com");
  await frame.click(`.address button:nth-child(${button === undefined ? 1 : 2})`);
  await waitForState(frame, state);
};

/** Opens the address fields of a comparison from the report on the screen. */
const openPair = async (frame: Frame): Promise<void> => {
  await frame.click(".report-actions button:nth-child(2)");
  await frame.waitForSelector("#right", WAIT);
};

/** The rules that axe finds broken, with the element. */
const violations = async (frame: Frame): Promise<ReadonlyArray<string>> => {
  await frame.evaluate(axe);
  const report: unknown = await frame.evaluate(() =>
    Reflect.apply(Reflect.get(Reflect.get(window, "axe"), "run"), undefined, [document]),
  );
  return listOf(fieldsOf(report)["violations"]).map((item) => {
    const { id, nodes } = fieldsOf(item);
    return `${String(id)}: ${listOf(nodes)
      .map((node) => String(fieldsOf(node)["html"]))
      .join(", ")}`;
  });
};

const closeView = (view: View): Promise<void> => view.page.context().close();

describe("each state of the app view", () => {
  const themes = ["light", "dark"] as const;
  const locales = ["en-US", "nl-NL"] as const;

  /** Checks the screen at each width: no overflow, no broken rule of axe. */
  const checkScreen = async ({ page, frame }: View, name: string): Promise<void> => {
    for (const width of [280, 320, 400, 760]) {
      await page.evaluate(
        (value) => document.body.style.setProperty("--view-width", `${value}px`),
        width,
      );
      await frame.waitForFunction((value) => document.documentElement.clientWidth === value, width);
      const overflow = await frame.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${name} at ${width}`).toBe(0);
      if (width === 320 || width === 760) {
        expect(await violations(frame), `${name} at ${width}`).toEqual([]);
      }
    }
  };

  for (const theme of themes) {
    for (const locale of locales) {
      it.concurrent(`fits and passes axe in ${theme}, ${locale}`, async () => {
        const names = Object.keys(SCENARIOS);
        await Promise.all(
          names.map(async (name) => {
            const scenario = SCENARIOS[name];
            if (scenario === undefined) {
              return;
            }
            const view = await openView(
              setupOf(scenario.reply, { theme, locale }, "", scenario.compare),
              {
                reducedMotion: "reduce",
              },
            );
            if (name === "report") {
              await checkScreen(view, "home");
              await view.frame.fill("#website", "not a site");
              await view.frame.click(".address button");
              await checkScreen(view, "home with a refused address");
            }
            if (scenario.compare === undefined) {
              await openSite(view.frame, scenario);
            } else {
              await openSite(view.frame, { state: "report" });
              await openPair(view.frame);
              await view.frame.click(".pair-card .button");
              await checkScreen(view, "address fields with an error");
              await view.frame.fill("#right", scenario.other ?? "fallow.tools");
              await view.frame.click(".pair-card .button");
              await waitForState(view.frame, scenario.state);
            }
            await view.frame.evaluate(() =>
              document.querySelectorAll("details").forEach((details) => {
                details.open = true;
              }),
            );
            await checkScreen(view, name);
            if (name === "report") {
              await view.frame.click(".back");
              await checkScreen(view, "home with a site");
            }
            expect(view.errors, name).toEqual([]);
            await closeView(view);
          }),
        );
      }, 90_000);
    }
  }
});

describe("the app view", () => {
  it("works with the keyboard only, in a sandbox that allows no forms", async () => {
    const view = await openView(setupOf(result("v4")));
    const { page, frame } = view;
    await frame.focus("#website");
    await page.keyboard.type("isagentready.com");
    await page.keyboard.press("Enter");
    await waitForState(frame, "report");
    const focused = (): Promise<string> =>
      frame.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
    expect(await focused()).toBe("isagentready.com");

    await page.keyboard.press("Tab");
    expect(await focused()).toBe("Scan again");
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("Compare");
    await page.keyboard.press("Tab");
    expect(await frame.evaluate(() => document.activeElement?.tagName)).toBe("SUMMARY");
    const outline = await frame.evaluate(() => {
      const style = getComputedStyle(document.activeElement ?? document.body);
      return [style.outlineStyle, style.outlineWidth];
    });
    expect(outline).toEqual(["solid", "2px"]);
    await page.keyboard.press("Enter");
    expect(await frame.locator("details[open]").count()).toBe(1);

    await page.keyboard.press("Escape");
    await frame.waitForSelector('#app[data-screen="home"]', WAIT);
    expect(await focused()).toBe("Is this site ready for AI agents?");
    await frame.focus(".site");
    await page.keyboard.press("Enter");
    await waitForState(frame, "report");
    await page.keyboard.press("Shift+Tab");
    expect(await focused()).toBe("Back");
    await page.keyboard.press("Enter");
    await frame.waitForSelector('#app[data-screen="home"]', WAIT);
    await closeView(view);
  }, 30_000);

  it("takes no focus from the text field of the host", async () => {
    const { page, frame } = await openView(setupOf(result("v4")));
    await page.evaluate((report) => {
      const field = document.createElement("input");
      field.id = "composer";
      document.body.insertBefore(field, document.body.firstChild);
      field.focus();
      const message = { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: report };
      document.querySelector("iframe")?.contentWindow?.postMessage(message, "*");
    }, fieldsOf(results["v4"]));
    await waitForState(frame, "report");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("composer");
    await page.context().close();
  }, 30_000);

  it("moves nothing when the person asks for less motion", async () => {
    const animations = async (screen: Scenario, reducedMotion?: "reduce"): Promise<number> => {
      const view = await openView(
        setupOf(screen.reply),
        reducedMotion === undefined ? {} : { reducedMotion },
      );
      await openSite(view.frame, screen);
      const count = await view.frame.evaluate(() => document.getAnimations().length);
      await closeView(view);
      return count;
    };
    const loading: Scenario = { reply: { kind: "silent" }, state: "loading" };
    const scanning: Scenario = {
      reply: result("started"),
      state: "running",
      site: "docs.isagentready.com",
      button: "Scan",
    };
    for (const screen of [loading, scanning]) {
      expect(await animations(screen)).toBeGreaterThan(0);
      expect(await animations(screen, "reduce")).toBe(0);
    }
  }, 30_000);

  it("writes no storage and no cookie", async () => {
    // The sandbox throws on each access. The view must work, and must not try.
    const before = `window.touched = [];
      for (const name of ["localStorage", "sessionStorage", "indexedDB"]) {
        Object.defineProperty(window, name, { get() { window.touched.push(name); return undefined; } });
      }
      Object.defineProperty(document, "cookie", {
        get() { window.touched.push("cookie"); return ""; }, set() { window.touched.push("cookie"); } });`;
    const view = await openView(setupOf(result("v4"), {}, before));
    await openSite(view.frame, { state: "report" });
    await view.frame.click(".back");
    expect(await view.frame.evaluate(() => Reflect.get(window, "touched"))).toEqual([]);
    await closeView(view);
  }, 30_000);

  it("shows the favicon of the site, and the first letter without an image", async () => {
    const view = await openView(setupOf(result("v4")));
    await openSite(view.frame, { state: "report" });
    expect(await view.frame.textContent(".favicon")).toBe("I");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    await view.page.route(`${SITE}/favicon/isagentready.com`, (route) =>
      route.fulfill({ body: png, contentType: "image/png" }),
    );
    await view.frame.click(".back");
    await view.frame.waitForSelector(".favicon img", WAIT);
    await closeView(view);
  }, 30_000);
});
