/** The scorecard and the bridge client in Chromium, in the fake host. */
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { type Browser, chromium, type Page } from "playwright";
import { fakeHostGallery, fakeHostPage, type FakeHostSetup } from "../fake-host/page.ts";
import { bundle } from "../scripts/views.ts";
import type { Bridge } from "../src/bridge.ts";
import { type Fields, fieldsOf } from "../src/values.ts";
import { scorecardHtml } from "../src/views.ts";
import recorded from "./fixtures/tool-results.json" with { type: "json" };

/** A comparison has no card. */
type CompareResults = "compared" | "notComparable" | "comparing" | "comparisonNotFound";

/** The state of the card for each recorded result. */
const CARD_STATES = {
  v4: "report",
  v4Dutch: "report",
  v3: "report",
  blocked: "report",
  notFound: "state",
  started: "state",
  toolError: "error",
} satisfies Record<Exclude<keyof typeof recorded, CompareResults>, string>;

const results = fieldsOf(recorded);

const cardSetup = (toolResult: Fields | null): FakeHostSetup => ({
  view: scorecardHtml("https://isagentready.com"),
  protocol: { mode: "strict", toolInput: {}, toolResult },
  hostContext: { theme: "light", locale: "en-US" },
  hostCapabilities: { openLinks: {} },
});

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);
afterAll(() => browser.close());

const open = async (html: string): Promise<Page> => {
  const page = await browser.newPage();
  await page.setContent(html);
  return page;
};

const cardState = (page: Page, state: string): Promise<void> =>
  page
    .frameLocator("iframe")
    .first()
    .locator(`main[data-state="${state}"]`)
    .waitFor({ timeout: 5000 });

describe("the scorecard in the fake host", () => {
  it("shows each recorded state in both themes at each width, without a script error", async () => {
    const setups = Object.keys(CARD_STATES).map((name) => [
      name,
      cardSetup(fieldsOf(results[name])),
    ]);
    const page = await open(fakeHostGallery(Object.fromEntries(setups)));
    const errors: Array<string> = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
    const card = page.frameLocator("iframe");
    for (const theme of ["light", "dark"]) {
      await page.getByLabel("Theme").selectOption(theme);
      for (const width of ["320", "400", "760"]) {
        await page.getByLabel("Width").selectOption(width);
        for (const [name, state] of Object.entries(CARD_STATES)) {
          await page.getByLabel("State").selectOption(name);
          await cardState(page, state);
          await card.locator(`html[data-theme="${theme}"]`).waitFor({ timeout: 5000 });
          const shown = await card.locator("html").evaluate((html) => ({
            lang: html.getAttribute("lang"),
            width: html.clientWidth,
            overflow: html.scrollWidth - html.clientWidth,
          }));
          const lang = name === "v4Dutch" ? "nl" : "en";
          expect(shown, name).toEqual({ lang, width: Number(width), overflow: 0 });
        }
      }
    }
    expect(errors).toEqual([]);
  }, 60_000);

  it("ignores a result that another window posts", async () => {
    const page = await open(fakeHostPage(cardSetup(null)));
    await cardState(page, "waiting");
    const forged = {
      method: "ui/notifications/tool-result",
      params: { structuredContent: { state: "not_found", domain: "forged.isagentready.com" } },
    };
    // A sibling frame has the view as `parent.frames[0]`. It says when it has posted.
    const posted = page.evaluate(
      (message) =>
        new Promise<void>((resolve) => {
          window.addEventListener("message", (event) => {
            if (event.data === "posted") {
              resolve();
            }
          });
          const sibling = document.createElement("iframe");
          sibling.setAttribute("sandbox", "allow-scripts");
          sibling.srcdoc = `<script>parent.frames[0].postMessage(${JSON.stringify(message)}, "*"); parent.postMessage("posted", "*");</script>`;
          document.body.appendChild(sibling);
        }),
      forged,
    );
    await posted;
    // The host posts after the sibling, so the card gets the forged result first.
    await page.evaluate(
      (message) => Reflect.apply(Reflect.get(window, "sendToView"), window, [message]),
      { method: "ui/notifications/tool-result", params: fieldsOf(results["started"]) },
    );
    await cardState(page, "state");
    const title = await page.frameLocator("iframe").first().locator("h1").textContent();
    expect(title).toBe("docs.isagentready.com");
  });
});

describe("the bridge client in the fake host", () => {
  const probe = `<!doctype html><html><head></head><body><script>${bundle("test/support/probe-view.ts")}</script></body></html>`;

  const setup = (replies: NonNullable<FakeHostSetup["replies"]>): FakeHostSetup => ({
    view: probe,
    protocol: { mode: "strict", toolInput: {}, toolResult: null },
    hostContext: {},
    hostCapabilities: { openLinks: {} },
    replies,
  });

  const openProbe = async (replies: NonNullable<FakeHostSetup["replies"]>) => {
    const page = await open(fakeHostPage(setup(replies)));
    const body = page.frameLocator("iframe").locator('body[data-state="connected"]');
    await body.waitFor({ state: "attached", timeout: 5000 });
    return body;
  };

  it("calls a tool, and gets the result, the refusal, the late answer and the silence", async () => {
    const view = await openProbe({
      "tools/call quick": { kind: "result", result: { structuredContent: { a: 1 } }, afterMs: 20 },
      "tools/call late": { kind: "result", result: { structuredContent: {} }, afterMs: 300 },
      "tools/call silent": { kind: "silent" },
    });
    const replies = await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      return Promise.all([
        bridge.callTool("quick", {}),
        bridge.callTool("unknown", {}),
        bridge.callTool("late", {}, 50),
        bridge.callTool("silent", {}, 50),
        bridge.updateModelContext([{ text: "Grade B" }]),
        bridge.openLink("https://isagentready.com/"),
      ]);
    });
    expect(replies).toEqual([
      { ok: true, value: { isError: false, text: "", structuredContent: { a: 1 }, meta: {} } },
      { ok: false, failure: { kind: "refused", code: -32_601, message: "Method not found" } },
      { ok: false, failure: { kind: "timeout" } },
      { ok: false, failure: { kind: "timeout" } },
      { ok: true, value: null },
      { ok: true, value: null },
    ]);
  });

  it("gives a failure, and no rejection, for arguments that the browser cannot copy", async () => {
    const view = await openProbe({ "tools/call x": { kind: "silent" } });
    const reply = await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      return bridge.callTool("x", new Proxy({ domain: "isagentready.com" }, {}), 100);
    });
    expect(reply).toEqual({ ok: false, failure: { kind: "not_sent" } });
  });

  it("sends no late answer of one state to the view of the next state", async () => {
    const late = setup({
      "tools/call x": { kind: "result", result: { structuredContent: {} }, afterMs: 1000 },
    });
    const silent = setup({ "tools/call x": { kind: "silent" } });
    const page = await open(fakeHostGallery({ late, silent }));
    const view = page.frameLocator("iframe").locator('body[data-state="connected"]');
    await view.waitFor({ state: "attached", timeout: 5000 });
    await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      void bridge.callTool("x", {});
    });
    await page.waitForFunction(() => Reflect.get(window, "hostLog").length > 2);
    await page.getByLabel("State").selectOption("silent");
    // The log is empty after the change, so a second message is of the new view.
    await page.waitForFunction(() => Reflect.get(window, "hostLog").length > 1);
    await view.waitFor({ state: "attached", timeout: 5000 });
    const reply = await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      return bridge.callTool("x", {}, 1500);
    });
    expect(reply).toEqual({ ok: false, failure: { kind: "timeout" } });
  }, 20_000);

  it("ignores a request of the old view that arrives after the next state", async () => {
    const next = setup({
      "tools/call old": { kind: "result", result: {}, afterMs: 800 },
      "tools/call x": { kind: "silent" },
    });
    const page = await open(fakeHostGallery({ first: setup({}), next }));
    const view = page.frameLocator("iframe").locator('body[data-state="connected"]');
    await view.waitFor({ state: "attached", timeout: 5000 });
    // The host changes the state on the marker. The request of the old view is then on its way.
    await page.evaluate(() => {
      window.addEventListener("message", (event) => {
        const select = document.querySelector("select");
        if (event.data === "marker" && select !== null) {
          select.value = "next";
          select.dispatchEvent(new Event("change"));
        }
      });
    });
    await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      window.parent.postMessage("marker", "*");
      void bridge.callTool("old", {});
    });
    await page.waitForFunction(() => Reflect.get(window, "hostLog").length > 1);
    await view.waitFor({ state: "attached", timeout: 5000 });
    const reply = await view.evaluate(() => {
      const bridge: Bridge = Reflect.get(window, "bridge");
      return bridge.callTool("x", {}, 1500);
    });
    expect(reply).toEqual({ ok: false, failure: { kind: "timeout" } });
  }, 20_000);

  it("applies the default policy of the specification to the view", async () => {
    const view = await openProbe({});
    const directive = await view.evaluate(
      () =>
        new Promise<string>((resolve) => {
          document.addEventListener("securitypolicyviolation", (event) =>
            resolve(event.effectiveDirective),
          );
          void fetch("https://isagentready.com/").catch(() => undefined);
        }),
    );
    expect(directive).toBe("connect-src");
  });
});
