/**
 * Version 2 of the MCP App scorecard in Chromium. The fake host of
 * `packages/mcp-app` loads the card in a sandboxed iframe with the default
 * policy of the MCP Apps specification. A strict host sends nothing to the card
 * before the `ui/notifications/initialized` notification. The reports come from
 * the MCP endpoint of the Worker in memory.
 */
import { afterAll, describe, expect, it } from "@effect/vitest";
import { fakeHostPage, type HostReply } from "@isagentready/mcp-app/fake-host";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type Browser, chromium, type FrameLocator, type Page } from "playwright";
import {
  type Fields,
  fieldsOf,
  jsonOf,
  listOf,
  SITE,
  textOf,
  viewFixtures,
} from "./support/mcp-views.ts";

interface Fixtures extends Readonly<Record<"v4" | "v4Dutch" | "v3" | "blocked", Fields>> {
  readonly card: string;
}

interface Setup {
  readonly mode: "strict" | "legacy";
  readonly result: Fields;
  readonly args?: Fields;
  readonly hostContext?: Fields;
  readonly hostCapabilities?: Fields;
  /** The host refuses each `ui/open-link`. */
  readonly denyLinks?: boolean;
  /** The host answers each size with a `host-context-changed` that holds its dimensions. */
  readonly echoSize?: boolean;
  /** The message that the `legacy` host posts in place of `{ structuredContent }`. */
  readonly legacyMessage?: Fields;
  /** A script that runs in the card before the card script. */
  readonly before?: string;
}

interface Host {
  readonly page: Page;
  readonly card: FrameLocator;
  readonly fixtures: Fixtures;
}

const promise = <A>(evaluate: () => Promise<A>): Effect.Effect<A> => Effect.promise(evaluate);

/** One browser and one set of reports for the file. Each test has its own page. */
const shared = Effect.runSync(
  Effect.cached(
    Effect.all({
      browser: promise(() => chromium.launch()),
      fixtures: Effect.map(Effect.orDie(viewFixtures), ({ card, results }): Fixtures => ({
        card,
        ...results,
      })),
    }),
  ),
);

afterAll(() =>
  Effect.runPromise(Effect.flatMap(shared, ({ browser }) => promise(() => browser.close()))),
);

const newPage = (browser: Browser) =>
  Effect.acquireRelease(
    promise(() => browser.newPage({ viewport: { width: 760, height: 900 } })),
    (page) => promise(() => page.close()),
  );

const denied: HostReply = { kind: "error", code: -32_000, message: "Link opening denied by user" };

/** Runs `body` against a fake host page that loads the card with `setup`. */
const withHost = <A>(
  setupOf: (fixtures: Fixtures) => Setup,
  body: (host: Host) => Effect.Effect<A>,
): Effect.Effect<A> =>
  Effect.gen(function* () {
    const { browser, fixtures } = yield* shared;
    const setup = setupOf(fixtures);
    const page = yield* newPage(browser);
    const html = fakeHostPage({
      view: fixtures.card,
      protocol:
        setup.mode === "strict"
          ? { mode: "strict", toolInput: setup.args ?? {}, toolResult: setup.result }
          : {
              mode: "legacy",
              message: setup.legacyMessage ?? {
                structuredContent: setup.result["structuredContent"],
              },
            },
      hostContext: setup.hostContext ?? { theme: "light", locale: "en-US" },
      hostCapabilities: setup.hostCapabilities ?? { openLinks: {} },
      replies: setup.denyLinks === true ? { "ui/open-link": denied } : {},
      echoSize: setup.echoSize ?? false,
      before: setup.before ?? "",
    });
    yield* promise(() => page.setContent(html));
    return yield* body({ page, card: page.frameLocator("iframe"), fixtures });
  }).pipe(Effect.scoped);

/** The messages that the card sent to the host. */
const hostLog = (page: Page) =>
  Effect.map(
    promise(() => page.evaluate((): unknown => Reflect.get(window, "hostLog"))),
    (log) => Arr.map(listOf(log), fieldsOf),
  );

/** Waits until the card sent a message that matches `predicate`. */
const sentMessage = (page: Page, predicate: (message: Fields) => boolean) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const found = Arr.findFirst(yield* hostLog(page), predicate);
      if (Option.isSome(found)) {
        return found.value;
      }
      yield* Effect.sleep("50 millis");
    }
    return {};
  });

const sendToView = (page: Page, message: Fields) =>
  promise(() =>
    page.evaluate(
      (sent) => Reflect.apply(Reflect.get(window, "sendToView"), window, [sent]),
      message,
    ),
  );

/** Waits until the card shows a view of `kind`: `report`, `state`, `error` and so on. */
const rendered = (card: FrameLocator, kind: string) =>
  promise(() => card.locator(`main[data-state="${kind}"]`).waitFor({ timeout: 5000 }));

/** The text of the first element of `selector` in the card. */
const textIn = (card: FrameLocator, selector: string) =>
  promise(() => card.locator(selector).first().textContent());

const textsIn = (card: FrameLocator, selector: string) =>
  promise(() => card.locator(selector).allTextContents());

const countIn = (card: FrameLocator, selector: string) =>
  promise(() => card.locator(selector).count());

const report = (result: Fields): Fields => fieldsOf(result["structuredContent"]);

describe("version 2 of the MCP App scorecard", () => {
  it.live("opens the bridge first, and renders the report after the result", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4 }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, "h1")).toBe("isagentready.com");
          const log = yield* hostLog(page);
          expect(log[0]).toMatchObject({
            jsonrpc: "2.0",
            method: "ui/initialize",
            params: { protocolVersion: "2026-01-26" },
          });
          expect(log[1]).toMatchObject({ method: "ui/notifications/initialized" });
          const size = yield* sentMessage(
            page,
            (message) => message["method"] === "ui/notifications/size-changed",
          );
          expect(size).toMatchObject({ params: { width: 720 } });
        }),
    ),
  );

  it.live("shows each number as the report field, and computes none", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4 }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const v4 = report(loaded.v4);
          expect(v4["outcome"]).toMatchObject({ status: "scored" });
          expect(yield* textIn(card, ".score-value")).toBe(`${textOf(v4["overall_score"])}/100`);
          expect(yield* textIn(card, ".tile")).toBe(v4["letter_grade"]);
          const categories = Arr.map(listOf(v4["categories"]), fieldsOf);
          expect(categories).toHaveLength(4);
          expect(yield* textsIn(card, ".cat-label")).toEqual(
            Arr.map(categories, (category) => category["label"]),
          );
          const scored = Arr.filter(categories, (category) => category["state"] === "scored");
          expect(scored.length).toBeGreaterThan(0);
          expect(yield* textsIn(card, ".cat-value")).toEqual(
            Arr.map(scored, (category) => `${textOf(category["percentage"])}%`),
          );
          expect(yield* countIn(card, ".cat-off")).toBe(categories.length - scored.length);
          expect(yield* textsIn(card, ".issue-name")).toEqual(
            Arr.map(Arr.take(listOf(v4["issues"]), 5), (issue) => fieldsOf(issue)["name"]),
          );
          const href = yield* promise(() => card.locator("a.button").getAttribute("href"));
          expect(href).toBe(`${SITE}${textOf(v4["report_url"])}`);
        }),
    ),
  );

  it.live("renders the result of a host without the bridge", () =>
    withHost(
      (loaded) => ({ mode: "legacy", result: loaded.v4 }),
      ({ page, card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const score = textOf(report(loaded.v4)["overall_score"]);
          expect(yield* textIn(card, ".score-value")).toBe(`${score}/100`);
          const methods = Arr.map(yield* hostLog(page), (message) => message["method"]);
          expect(methods).toContain("ui/initialize");
          expect(methods).not.toContain("ui/notifications/initialized");
        }),
    ),
  );

  it.live("renders a report of contract 3.2 without headline categories", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v3 }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const v3 = report(loaded.v3);
          expect(v3["schema_version"]).toBe("3");
          expect(yield* textIn(card, ".score-value")).toBe(`${textOf(v3["overall_score"])}/100`);
          expect(yield* textIn(card, ".tile")).toBe(v3["letter_grade"]);
          expect(yield* countIn(card, ".cats")).toBe(0);
          expect(yield* countIn(card, ".issue-name")).toBeGreaterThan(0);
        }),
    ),
  );

  it.live("shows the reason of a report that is not measurable, and no score", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.blocked }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const blocked = report(loaded.blocked);
          expect(blocked["outcome"]).toMatchObject({ status: "not_measurable" });
          const gate = fieldsOf(blocked["access_gate"]);
          const blocker = textOf(fieldsOf(fieldsOf(gate["blocker"])["message"])["text"]);
          const remedy = textOf(fieldsOf(fieldsOf(gate["remedy"])["message"])["text"]);
          expect(blocker).not.toBe("");
          expect(remedy).not.toBe("");
          expect(yield* textIn(card, ".notice h2")).toBe("Not measurable");
          const notice = yield* textIn(card, ".notice");
          expect(notice).toContain(blocker);
          expect(notice).toContain(remedy);
          expect(yield* countIn(card, ".score-value")).toBe(0);
          expect(yield* countIn(card, ".cats")).toBe(0);
        }),
    ),
  );

  it.live("follows the theme of the host and the locale of the tool call", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4Dutch,
        args: { domain: "isagentready.com", contract_version: "4.0", locale: "nl" },
        hostContext: { theme: "dark", locale: "en-US" },
      }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, ".cats h2")).toBe("Scores per categorie");
          const html = card.locator("html");
          expect(yield* promise(() => html.getAttribute("data-theme"))).toBe("dark");
          expect(yield* promise(() => html.getAttribute("lang"))).toBe("nl");
          expect(yield* textIn(card, "a.button")).toBe("Bekijk het volledige rapport");
          yield* sendToView(page, {
            method: "ui/notifications/host-context-changed",
            params: { theme: "light" },
          });
          yield* promise(() => card.locator('html[data-theme="light"]').waitFor());
        }),
    ),
  );

  it.live("renders the scan date when the host locale is not a valid tag", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4,
        hostContext: { theme: "light", locale: "en_US.UTF-8 $&" },
      }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const meta = yield* textsIn(card, ".meta span");
          expect(meta[0]).toBe(`Methodology ${textOf(report(loaded.v4)["methodology_version"])}`);
          expect(meta[1]).toMatch(/^Scanned \w/u);
        }),
    ),
  );

  it.live("opens the full report through the host, and answers a teardown", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4 }),
      ({ page, card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* promise(() => card.locator("a.button").click());
          const opened = yield* sentMessage(
            page,
            (message) => message["method"] === "ui/open-link",
          );
          expect(opened).toMatchObject({
            params: { url: `${SITE}${textOf(report(loaded.v4)["report_url"])}` },
          });
          yield* sendToView(page, {
            id: 77,
            method: "ui/resource-teardown",
            params: { reason: "closed" },
          });
          const answer = yield* sentMessage(page, (message) => message["id"] === 77);
          expect(answer).toEqual({ jsonrpc: "2.0", id: 77, result: {} });
        }),
    ),
  );

  it.live("writes text of the result as text, never as markup", () => {
    const markup = '<img src="x" id="injected">';
    return withHost(
      (loaded) => {
        const v4 = report(loaded.v4);
        const first = fieldsOf(listOf(v4["issues"])[0]);
        return {
          mode: "strict",
          result: {
            ...loaded.v4,
            structuredContent: { ...v4, domain: markup, issues: [{ ...first, name: markup }] },
          },
        };
      },
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, "h1")).toBe(markup);
          expect(yield* textIn(card, ".issue-name")).toBe(markup);
          expect(yield* countIn(card, "#injected")).toBe(0);
        }),
    );
  });

  it.live("shows the text of a tool error", () =>
    withHost(
      () => ({
        mode: "strict",
        result: { isError: true, content: [{ type: "text", text: "Rate limit exceeded." }] },
      }),
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "error");
          expect(yield* textIn(card, "h1")).toBe("The report could not be loaded.");
          expect(yield* textIn(card, ".body")).toBe("Rate limit exceeded.");
        }),
    ),
  );

  it.live("ignores an empty result of the older ChatGPT bridge, and renders the real result", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4,
        before: "window.openai = { toolOutput: {} };",
      }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, ".score-value")).toBe(
            `${textOf(report(loaded.v4)["overall_score"])}/100`,
          );
        }),
    ),
  );

  it.live("shows the report address, and sends no request, when the host cannot open links", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4, hostCapabilities: {} }),
      ({ page, card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* promise(() => card.locator("a.button").click());
          yield* promise(() => card.locator(".link-text").waitFor({ timeout: 5000 }));
          expect(yield* textIn(card, ".link-text")).toBe(
            `${SITE}${textOf(report(loaded.v4)["report_url"])}`,
          );
          const methods = Arr.map(yield* hostLog(page), (message) => message["method"]);
          expect(methods).not.toContain("ui/open-link");
        }),
    ),
  );

  it.live("shows the report address when the host refuses to open the link", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4, denyLinks: true }),
      ({ page, card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* promise(() => card.locator("a.button").click());
          yield* promise(() => card.locator(".link-text").waitFor({ timeout: 5000 }));
          expect(yield* textIn(card, ".link-text")).toBe(
            `${SITE}${textOf(report(loaded.v4)["report_url"])}`,
          );
          const methods = Arr.map(yield* hostLog(page), (message) => message["method"]);
          expect(methods).toContain("ui/open-link");
        }),
    ),
  );

  it.live("shows no address when the host opens the link", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4 }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* promise(() => card.locator("a.button").click());
          const opened = yield* sentMessage(
            page,
            (message) => message["method"] === "ui/open-link",
          );
          expect(opened["method"]).toBe("ui/open-link");
          yield* Effect.sleep("200 millis");
          expect(yield* countIn(card, ".link-text")).toBe(0);
        }),
    ),
  );

  it.live("sends one size for one layout when the host echoes its dimensions", () =>
    withHost(
      (loaded) => ({ mode: "strict", result: loaded.v4, echoSize: true }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* Effect.sleep("500 millis");
          const sizes = Arr.map(
            Arr.filter(
              yield* hostLog(page),
              (message) => message["method"] === "ui/notifications/size-changed",
            ),
            (message) => jsonOf(message["params"]),
          );
          expect(sizes.length).toBeGreaterThan(0);
          expect(new Set(sizes).size).toBe(sizes.length);
        }),
    ),
  );

  it.live("keeps the width within the maximum width of the host", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4,
        hostContext: {
          theme: "light",
          locale: "en-US",
          containerDimensions: { maxWidth: 320, maxHeight: 240 },
        },
      }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const size = yield* sentMessage(
            page,
            (message) => message["method"] === "ui/notifications/size-changed",
          );
          const width = fieldsOf(size["params"])["width"];
          expect(typeof width === "number" && width <= 320).toBe(true);
          const box = yield* promise(() => card.locator("main").boundingBox());
          expect(box !== null && box.width <= 320).toBe(true);
        }),
    ),
  );

  it.live("renders a result notification of version 1 without the bridge", () =>
    withHost(
      (loaded) => ({
        mode: "legacy",
        result: loaded.v3,
        legacyMessage: {
          method: "tool-result",
          params: { structuredContent: report(loaded.v3) },
        },
      }),
      ({ card, fixtures: loaded }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, ".score-value")).toBe(
            `${textOf(report(loaded.v3)["overall_score"])}/100`,
          );
        }),
    ),
  );

  it.live("shows up to 8 issues of contract 3.2 with their ids, as version 1 did", () =>
    withHost(
      (loaded) => {
        const v3 = report(loaded.v3);
        const first = fieldsOf(listOf(v3["issues"])[0]);
        const issues = Arr.map(Arr.range(1, 9), (n) => ({
          ...first,
          id: `9.${n}`,
          name: `Issue ${n}`,
        }));
        return { mode: "strict", result: { ...loaded.v3, structuredContent: { ...v3, issues } } };
      },
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          const names = yield* textsIn(card, ".issue-name");
          expect(names).toHaveLength(8);
          expect(names[0]).toBe("9.1: Issue 1");
        }),
    ),
  );

  it.live("says so when a scored report has no priority issue", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: { ...loaded.v3, structuredContent: { ...report(loaded.v3), issues: [] } },
      }),
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, ".issues p")).toBe("No priority issues.");
        }),
    ),
  );

  it.live("renders a report when the host locale is a malformed tag", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4,
        hostContext: { theme: "light", locale: "en-US-US" },
      }),
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textsIn(card, ".meta span")).toHaveLength(2);
        }),
    ),
  );

  it.live("explains an incomplete scan without a cause that the report does not give", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: {
          ...loaded.v4,
          structuredContent: {
            ...report(loaded.v4),
            outcome: { status: "incomplete", reason: "not_measured" },
            overall_score: null,
            letter_grade: null,
          },
        },
      }),
      ({ card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          expect(yield* textIn(card, ".notice h2")).toBe("Incomplete scan");
          expect(yield* textIn(card, ".notice p")).toBe(
            "The scan is incomplete, so the site has no score. Scan the site again.",
          );
        }),
    ),
  );

  it.live("reports a height within the maximum height of the host", () =>
    withHost(
      (loaded) => ({
        mode: "strict",
        result: loaded.v4,
        hostContext: {
          theme: "light",
          locale: "en-US",
          containerDimensions: { width: 720, maxHeight: 240 },
        },
      }),
      ({ page, card }) =>
        Effect.gen(function* () {
          yield* rendered(card, "report");
          yield* Effect.sleep("200 millis");
          const sizes = Arr.filter(
            yield* hostLog(page),
            (message) => message["method"] === "ui/notifications/size-changed",
          );
          expect(sizes.length).toBeGreaterThan(0);
          for (const size of sizes) {
            const height = fieldsOf(size["params"])["height"];
            expect(typeof height === "number" && height <= 240).toBe(true);
          }
        }),
    ),
  );
});
