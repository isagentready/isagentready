// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import { cardCopy } from "../src/scorecard/copy.ts";
import type { ScorecardConfig } from "../src/scorecard/config.ts";
import { startScorecard } from "../src/scorecard/view.ts";
import { type Fields, fieldsOf, listOf } from "../src/values.ts";
import recorded from "./fixtures/tool-results.json" with { type: "json" };

const config: ScorecardConfig = {
  base: "https://isagentready.com",
  copy: { en: cardCopy("en"), nl: cardCopy("nl") },
};

const results = fieldsOf(recorded);

/** Starts the card. The test plays the host. */
const start = () => {
  const sent: Array<Fields> = [];
  let receive: (message: unknown) => void = () => undefined;
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  startScorecard(config, root, {
    send: (message) => sent.push(message),
    listen: (listener) => {
      receive = listener;
    },
  });
  const say = (message: Fields): void => receive(message);
  const connect = (hostContext: Fields = {}): void =>
    say({ id: 1, result: { hostCapabilities: { openLinks: {} }, hostContext } });
  const result = (params: unknown): void => say({ method: "ui/notifications/tool-result", params });
  const text = (selector: string): string | undefined | null =>
    root.querySelector(selector)?.textContent;
  return { root, sent, say, connect, result, text };
};

beforeEach(() => {
  Reflect.deleteProperty(window, "openai");
  document.documentElement.removeAttribute("data-theme");
});

describe("the scorecard", () => {
  it("waits, then shows the numbers of the report as they are", () => {
    const card = start();
    expect(card.root.dataset["state"]).toBe("waiting");
    card.connect();
    card.result(results["v4"]);
    const report = fieldsOf(fieldsOf(results["v4"])["structuredContent"]);
    expect(card.text(".score-value")).toBe(`${String(report["overall_score"])}/100`);
    expect(card.text(".tile")).toBe(report["letter_grade"]);
    const labels = [...card.root.querySelectorAll(".cat-label")].map((node) => node.textContent);
    expect(labels).toEqual(listOf(report["categories"]).map((item) => fieldsOf(item)["label"]));
    expect(document.title).toBe("IsAgentReady report: isagentready.com");
  });

  it("takes the language from the report, and the theme from the host", () => {
    const card = start();
    card.connect({ theme: "dark", locale: "en-US" });
    card.result(results["v4Dutch"]);
    expect(document.documentElement.lang).toBe("nl");
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(card.text("a.button")).toBe(config.copy.nl.fullReport);
  });

  it("shows a state, a tool error, a cancellation and an unknown result", () => {
    const shown = (say: (card: ReturnType<typeof start>) => void): ReadonlyArray<unknown> => {
      const card = start();
      card.connect();
      say(card);
      return [card.root.dataset["state"], card.text(".body, h1")];
    };
    const { en } = config.copy;
    expect(shown((card) => card.result(results["notFound"]))[0]).toBe("state");
    expect(shown((card) => card.result(results["toolError"]))).toEqual(["error", en.loadFailed]);
    expect(shown((card) => card.result({ structuredContent: { other: 1 } }))).toEqual([
      "unsupported",
      en.unsupported,
    ]);
    expect(shown((card) => card.say({ method: "ui/notifications/tool-cancelled" }))).toEqual([
      "canceled",
      en.canceled,
    ]);
  });

  it("keeps the first result, and takes a result without the bridge only when it is usable", () => {
    const card = start();
    card.say({ structuredContent: {} });
    expect(card.root.dataset["state"]).toBe("waiting");
    card.say(fieldsOf(results["started"]));
    expect(card.root.dataset["state"]).toBe("state");
    card.connect();
    card.result(results["v4"]);
    expect(card.root.dataset["state"]).toBe("state");
  });

  it("reads the result, the theme and openExternal of the older ChatGPT bridge", () => {
    const opened: Array<unknown> = [];
    Reflect.set(window, "openai", {
      theme: "dark",
      locale: "nl",
      toolOutput: fieldsOf(results["notFound"])["structuredContent"],
      openExternal: (target: unknown) => opened.push(target),
    });
    const card = start();
    expect(card.text(".body")).toBe(config.copy.nl.noScan);
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    Reflect.set(window, "openai", {
      toolOutput: fieldsOf(results["v3"])["structuredContent"],
      openExternal: (target: unknown) => opened.push(target),
    });
    const next = start();
    next.root.querySelector<HTMLAnchorElement>("a.button")?.click();
    expect(opened).toEqual([{ href: "https://isagentready.com/en/scan/isagentready.com" }]);
  });

  it("does nothing after the teardown", async () => {
    const opened: Array<unknown> = [];
    const openExternal = (target: unknown): number => opened.push(target);
    const card = start();
    card.connect();
    card.result(results["v4"]);
    Reflect.set(window, "openai", { openExternal });
    const link = card.root.querySelector<HTMLAnchorElement>("a.button");
    link?.click();
    expect(card.sent.at(-1)).toMatchObject({ method: "ui/open-link" });
    card.say({ id: 77, method: "ui/resource-teardown" });
    const count = card.sent.length;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(card.root.querySelector(".link-text")).toBeNull();
    link?.addEventListener("click", (event) => event.preventDefault());
    link?.click();
    expect(opened).toEqual([]);
    expect(card.sent).toHaveLength(count);

    const waiting = start();
    waiting.connect();
    waiting.say({ id: 78, method: "ui/resource-teardown" });
    const toolOutput = fieldsOf(results["started"])["structuredContent"];
    Reflect.set(window, "openai", { toolOutput });
    window.dispatchEvent(new Event("openai:set_globals"));
    expect(waiting.root.dataset["state"]).toBe("waiting");
  });

  it("links only the site of the config", () => {
    const report = fieldsOf(fieldsOf(results["v4"])["structuredContent"]);
    for (const url of ["//evil.isagentready.com/x", "https://isagentready.com.evil/x", "x"]) {
      const card = start();
      card.connect();
      card.result({ structuredContent: { ...report, report_url: url } });
      expect(card.root.querySelector("a")).toBeNull();
    }
  });
});
