// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { type Fields, fieldsOf, listOf } from "../src/values.ts";
import { config, contentOf, resultFor, results, startHost } from "./support/app-host.ts";

const { en, nl } = config.copy;

/** A report of contract 3.2 of a scan before the current methodology. */
const olderReport = {
  structuredContent: { ...contentOf("v3"), methodology_version: "2026-10-30" },
};

/** The numbers in a text, as words: "27%" and "2027-01" have no number in common. */
const numbersIn = (text: string): ReadonlyArray<string> => text.match(/\d+(?:\.\d+)?/gu) ?? [];

const speak = (host: ReturnType<typeof startHost>, locale: string): Promise<void> =>
  host.say({ method: "ui/notifications/host-context-changed", params: { locale } });

const sendReport = (host: ReturnType<typeof startHost>, name: string): Promise<void> =>
  host.say({ method: "ui/notifications/tool-result", params: fieldsOf(results[name]) });

/** The recorded report without the checks of its first category, which has a failed check. */
const withoutChecks = (): Fields => {
  const report = contentOf("v4");
  const [first, ...rest] = listOf(report["categories"]).map(fieldsOf);
  const { checkpoints: _, ...category } = first ?? {};
  return { ...report, categories: [category, ...rest] };
};

/** The recorded report with an empty list of checks for its first category, which has a score. */
const withEmptyChecks = (): Fields => {
  const report = contentOf("v4");
  const [first, ...rest] = listOf(report["categories"]).map(fieldsOf);
  return { ...report, categories: [{ ...first, checkpoints: [] }, ...rest] };
};

const olderError = {
  content: [{ type: "text", text: "The latest scan uses another report contract." }],
  isError: true,
  _meta: { "io.isagentready/error": { code: "report_contract" } },
};

/** The view with a report on the screen. */
const withReport = async (
  result: unknown = results["v4"],
  hostContext: Fields = {},
  domain = "isagentready.com",
) => {
  const host = startHost();
  await host.connect(hostContext);
  await host.openSite(domain);
  await host.answer(result);
  return host;
};

beforeEach(() => {
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("style");
});

describe("Home", () => {
  it("opens without a tool call, also after the result of an entry tool", async () => {
    const host = startHost();
    expect(host.state()).toBe("home");
    await host.connect();
    await host.say({
      method: "ui/notifications/tool-result",
      params: { content: [], structuredContent: { entry: "global" } },
    });
    expect(host.state()).toBe("home");
    expect(host.text("h1")).toBe(en.headline);
    expect(host.calls()).toEqual([]);
  });

  it("refuses a bad address with a text at the field, and keeps the input", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("not a site");
    const field = host.root.querySelector("input");
    expect(field?.value).toBe("not a site");
    expect(field?.getAttribute("aria-invalid")).toBe("true");
    const described = field?.getAttribute("aria-describedby") ?? "";
    expect(host.text(`#${described}`)).toBe(en.badAddress);
    expect(document.activeElement).toBe(field);
    expect(host.calls()).toEqual([]);
  });

  it("reads a report with Enter, but not while an input method composes a text", async () => {
    const host = startHost();
    await host.connect();
    host.type("https://isagentready.com/en");
    const field = host.root.querySelector("input");
    field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(host.calls()).toEqual([]);
    await host.press("Enter", field);
    expect(host.state()).toBe("report loading");
    expect(host.calls()).toMatchObject([
      {
        name: "get_scan_results",
        args: { domain: "isagentready.com", contract_version: "4.0", locale: "en" },
      },
    ]);
  });

  it("lists each opened site with its score, and opens it again", async () => {
    const host = await withReport();
    await host.click(".back");
    expect(host.state()).toBe("home");
    const report = contentOf("v4");
    expect(host.all(".site-name")).toEqual(["isagentready.com"]);
    expect(host.text(".site-score")).toBe(`${String(report["overall_score"])}`);
    expect(host.text(".site .tile")).toBe(report["letter_grade"]);
    await host.click(".site");
    expect(host.state()).toBe("report loading");
    expect(host.calls()).toHaveLength(2);
  });

  it("waits for the connection before it asks the host", async () => {
    const host = startHost();
    await host.openSite("isagentready.com");
    expect(host.state()).toBe("report loading");
    expect(host.calls()).toEqual([]);
    await host.connect();
    expect(host.calls()).toHaveLength(1);
  });
});

describe("Report", () => {
  it("shows each number of the tool result as it is", async () => {
    const report = contentOf("v4");
    const host = await withReport();
    expect(host.state()).toBe("report report");
    expect(host.text(".score-value")).toBe(String(report["overall_score"]));
    expect(host.text(".score-card .tile")).toBe(report["letter_grade"]);

    const categories = listOf(report["categories"]).map(fieldsOf);
    expect(host.all(".categories .row-title")).toEqual(categories.map((item) => item["label"]));
    expect(host.all(".percentage")).toEqual(
      categories
        .filter((item) => item["state"] === "scored")
        .map((item) => `${String(item["percentage"])}%`),
    );
    const checkpoints = categories.flatMap((item) => listOf(item["checkpoints"]).map(fieldsOf));
    const points = checkpoints.map((item) =>
      typeof item["score"] === "number" && typeof item["max_score"] === "number"
        ? `${item["score"]}/${item["max_score"]}`
        : en.notApplicable,
    );
    expect(host.all(".check-points").toSorted()).toEqual(points.toSorted());

    const issues = listOf(report["issues"]).map(fieldsOf).slice(0, 5);
    expect(host.all(".fixes .row-title")).toEqual(issues.map((item) => item["name"]));
    expect(host.all(".gain")).toEqual(
      issues.map((item) => `+${String(fieldsOf(item["score_impact"])["score_delta"])}`),
    );

    // No other number is in the page: each one is in the tool result or in a text of the catalog.
    const known = new Set(["100", ...numbersIn(JSON.stringify(report))]);
    const words = document.createTreeWalker(host.root, NodeFilter.SHOW_TEXT);
    const shown: Array<string> = [];
    while (words.nextNode() !== null) {
      shown.push(...numbersIn(words.currentNode.textContent ?? ""));
    }
    expect(shown.length).toBeGreaterThan(20);
    expect(shown.filter((number) => !known.has(number))).toEqual([]);
    expect(host.all(".categories .row-meta").join(" ")).not.toMatch(/\d/u);
  });

  it("puts the pin and the bars at the values of the report", async () => {
    const report = contentOf("v4");
    const host = await withReport();
    expect(host.root.querySelector<HTMLElement>(".pin")?.style.left).toBe(
      `${String(report["overall_score"])}%`,
    );
    const widths = [...host.root.querySelectorAll<HTMLElement>(".bar > span")].map(
      (bar) => bar.style.width,
    );
    expect(widths).toEqual(host.all(".percentage"));
  });

  it("shows a text of a site as a text", async () => {
    const hostile = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    const report = contentOf("v4");
    const issues = listOf(report["issues"]).map((item) => ({
      ...fieldsOf(item),
      name: hostile,
      evidence: hostile,
      fix: { summary: hostile, steps: [{ action: hostile, code_example: hostile }] },
    }));
    const host = await withReport({ structuredContent: { ...report, issues } });
    expect(host.text(".fixes .row-title")).toBe(hostile);
    expect(host.text(".fixes pre")).toBe(hostile);
    expect(host.root.querySelector("script, [onerror], .fixes img")).toBeNull();
  });

  it("shows no score for a site that cannot be measured", async () => {
    const host = await withReport(results["blocked"], {}, "webmcpaudit.com");
    expect(host.text(".notice h2")).toBe(en.notMeasurable);
    expect(host.root.querySelector(".score-value, .tile, .percentage")).toBeNull();
    expect(host.status()).toContain(en.notMeasurable);
  });

  it("shows no score for an incomplete scan", async () => {
    const outcome = { status: "incomplete" };
    const host = await withReport({ structuredContent: { ...contentOf("v4"), outcome } });
    expect(host.text(".notice h2")).toBe(en.incomplete);
    expect(host.root.querySelector(".score-value")).toBeNull();
  });

  it("asks for contract 3.2 after an error for contract 4.0, and shows no categories", async () => {
    const host = await withReport(olderError);
    expect(host.calls().map((call) => call.args["contract_version"])).toEqual(["4.0", "3.2"]);
    await host.answer(olderReport);
    expect(host.state()).toBe("report report");
    expect(host.text(".notice h2")).toBe(en.older);
    expect(host.text(".meta")).toContain("2026-10-30");
    expect(host.text(".score-value")).toBe(String(contentOf("v3")["overall_score"]));
    expect(host.root.querySelector(".categories")).toBeNull();
  });

  it("shows the text of a tool error after one call, and tries again", async () => {
    const error = { content: [{ type: "text", text: "Boom" }], isError: true };
    const host = await withReport(error);
    expect(host.calls()).toHaveLength(1);
    expect(host.state()).toBe("report failed");
    expect(host.text(".message p")).toBe("Boom");
    await host.click(".message-actions .button");
    expect(host.state()).toBe("report loading");
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
  });

  it("shows the states without a report", async () => {
    const host = await withReport(resultFor("notFound"));
    expect([host.state(), host.text("h2")]).toEqual(["report not_found", en.noScan]);
    expect(host.status()).toBe(en.noScan);
    const running = await withReport(resultFor("started"));
    expect([running.state(), running.text("h2")]).toEqual(["report running", en.running]);
    const other = await withReport({ structuredContent: { some: "value" } });
    expect([other.state(), other.text(".message p")]).toEqual(["report failed", en.noAnswer]);
  });

  it("shows no report for an answer that lacks a part of it", async () => {
    const { outcome, issues, categories, ...rest } = contentOf("v4");
    for (const part of [
      {},
      { outcome, issues },
      { outcome, categories },
      { issues, categories },
      { outcome: { status: "new_outcome" }, issues, categories },
      { outcome, issues, categories: withoutChecks()["categories"] },
      { outcome, issues, categories: withEmptyChecks()["categories"] },
    ]) {
      const host = await withReport({ structuredContent: { ...rest, ...part } });
      expect(host.state()).toBe("report failed");
      expect(host.text(".message p")).toBe(en.noAnswer);
    }
  });

  it("shows no report of another site than the one that the person asked for", async () => {
    const host = await withReport(results["blocked"]);
    expect([host.state(), host.text("h1")]).toEqual(["report failed", "isagentready.com"]);
    expect(host.text(".message p")).toBe(en.noAnswer);
    for (const name of ["notFound", "started"]) {
      const other = await withReport(results[name]);
      expect([other.state(), other.text(".message p")]).toEqual(["report failed", en.noAnswer]);
    }
    // The server answers for `www.` with the domain of the site.
    const canonical = startHost();
    await canonical.connect();
    await canonical.openSite("www.isagentready.com");
    await canonical.answer(results["v4"]);
    expect(canonical.state()).toBe("report report");
  });

  it("reads the report when the host sends only a part of it", async () => {
    const { issues: _, ...withoutIssues } = contentOf("v4");
    for (const part of [withoutIssues, withoutChecks()]) {
      const host = startHost();
      await host.connect();
      await host.say({
        method: "ui/notifications/tool-result",
        params: { structuredContent: part },
      });
      expect(host.calls()).toMatchObject([{ args: { domain: "isagentready.com" } }]);
    }
  });

  it("reads the full report when the host sends a report", async () => {
    // The assistant can ask for the failed checks only. That report lacks a check without an answer.
    const report = contentOf("v4");
    const categories = listOf(report["categories"]).map((item) => ({
      ...fieldsOf(item),
      checkpoints: [],
    }));
    const host = startHost();
    await host.connect();
    host.type("fallow.tools");
    await host.say({
      method: "ui/notifications/tool-result",
      params: { structuredContent: { ...report, categories } },
    });
    expect(host.state()).toBe("report loading");
    expect(host.calls()).toMatchObject([
      { name: "get_scan_results", args: { domain: "isagentready.com", contract_version: "4.0" } },
    ]);
    await host.answer(results["v4"]);
    expect(host.all(".check").length).toBeGreaterThan(0);
    expect(host.status()).toContain(String(report["overall_score"]));
    await host.click(".back");
    expect(host.root.querySelector("input")?.value).toBe("fallow.tools");
    expect(host.all(".site-name")).toEqual(["isagentready.com"]);
  });
});

describe("the state of a check", () => {
  const withStatus = (status: string): Fields => {
    const report = contentOf("v4");
    const [first] = listOf(report["categories"]).map(fieldsOf);
    const checkpoint = {
      ...fieldsOf(listOf(first?.["checkpoints"])[0]),
      status,
      score: null,
      max_score: null,
    };
    return {
      structuredContent: { ...report, categories: [{ ...first, checkpoints: [checkpoint] }] },
    };
  };

  it("shows a check without an answer as not measured, not as passed", async () => {
    const host = await withReport(withStatus("not_measured"));
    expect(host.text(".check-points")).toBe(en.notMeasured);
    // The text is there one time, also for a screen reader.
    expect(host.text(".check")?.split(en.notMeasured)).toHaveLength(2);
    expect(host.all(".categories .row-meta > span")).toEqual([en.someNotMeasured]);
    // A status that the view does not know is no pass either.
    const unknown = await withReport(withStatus("new_status"));
    expect(unknown.all(".categories .row-meta > span")).toEqual([en.someNotMeasured]);
  });

  it("shows a check that does not apply as not applicable", async () => {
    const host = await withReport(withStatus("skip"));
    expect(host.text(".check-points")).toBe(en.notApplicable);
    expect(host.all(".categories .row-meta > span")).toEqual([en.allPassed]);
  });
});

describe("navigation", () => {
  it("moves the focus to the heading, and goes back with the button and with Escape", async () => {
    const host = await withReport();
    expect(document.activeElement?.textContent).toBe("isagentready.com");
    await host.press("Escape");
    expect(host.state()).toBe("home");
    expect(document.activeElement?.textContent).toBe(en.headline);
    await host.press("Escape");
    expect(host.state()).toBe("home");
  });

  it("ignores the answer for a screen that the person left", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("isagentready.com");
    await host.click(".back");
    await host.answer(results["v4"]);
    expect(host.state()).toBe("home");
    expect(host.all(".site-name")).toEqual([]);
    expect(host.status()).toBe("");
  });

  it("announces a report one time, in one polite live region", async () => {
    const host = await withReport();
    expect(host.root.querySelectorAll("[aria-live], [role=status], [role=alert]")).toHaveLength(1);
    expect(host.status()).toContain("isagentready.com");
    expect(host.status()).toContain(String(contentOf("v4")["overall_score"]));
    await host.click(".back");
    expect(host.status()).toBe("");
  });

  it("keeps the focus on Back when the report arrives", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("isagentready.com");
    const back = host.root.querySelector<HTMLElement>(".back");
    back?.focus();
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    expect(document.activeElement).toBe(back);
  });

  it("changes nothing when the host ends the view between the two contracts", async () => {
    const host = await withReport(olderError);
    await host.say({ id: 9, method: "ui/resource-teardown" });
    expect(host.state()).toBe("report loading");
    expect(host.status()).toBe("");
  });

  it("sends no request for a screen that the person left", async () => {
    const early = startHost();
    await early.openSite("isagentready.com");
    await early.press("Escape");
    await early.connect({ locale: "nl" });
    expect(early.calls()).toEqual([]);

    const late = startHost();
    await late.openSite("isagentready.com");
    await late.connect({ locale: "nl" });
    expect(late.calls().map((call) => call.args["locale"])).toEqual(["nl"]);

    const older = startHost();
    await older.connect();
    await older.openSite("isagentready.com");
    await older.press("Escape");
    await older.answer(olderError);
    expect(older.calls()).toHaveLength(1);
  });

  it("does nothing after the teardown", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("isagentready.com");
    const call = host.calls()[0];
    await host.say({ id: 9, method: "ui/resource-teardown" });
    const count = host.sent.length;
    await host.say({ id: call?.id, result: fieldsOf(results["v4"]) });
    expect(host.state()).toBe("report loading");
    expect(host.sent).toHaveLength(count);
  });
});

describe("the host", () => {
  it("gives the theme, the font and the safe area", async () => {
    const host = startHost();
    await host.connect({
      theme: "dark",
      styles: { variables: { "--font-sans": "Host Sans" } },
      safeAreaInsets: { top: 12, right: 0, bottom: 34, left: 0 },
    });
    const { dataset, style } = document.documentElement;
    expect(dataset["theme"]).toBe("dark");
    expect(style.getPropertyValue("--font")).toBe("Host Sans");
    expect(style.getPropertyValue("--safe-top")).toBe("12px");
    expect(style.getPropertyValue("--safe-bottom")).toBe("34px");
  });

  it("tells when the host refuses the connection", async () => {
    const host = startHost();
    await host.openSite("isagentready.com");
    await host.say({ id: 1, error: { code: -32_601, message: "Method not found" } });
    expect(host.state()).toBe("report failed");
    expect(host.status()).toContain(en.loadFailed);
    // Each new request of the person asks the host for a connection again.
    await host.click(".message-actions .button");
    expect(host.state()).toBe("report loading");
    expect(host.sent.map((message) => message["method"])).toEqual([
      "ui/initialize",
      "ui/initialize",
    ]);
    await host.say({ id: 2, result: { hostCapabilities: {}, hostContext: {} } });
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
  });

  it("waits for the connection also when the host sends its context first", async () => {
    const host = startHost();
    await host.openSite("isagentready.com");
    await speak(host, "nl");
    expect(host.state()).toBe("report loading");
    await host.connect({ locale: "nl" });
    expect(host.calls()).toHaveLength(1);
    await host.answer(results["v4Dutch"]);
    expect(host.state()).toBe("report report");
  });

  it("changes the language of the texts, and asks for the report in that language", async () => {
    const host = await withReport(results["v4Dutch"], { locale: "nl-NL" });
    expect(document.documentElement.lang).toBe("nl");
    expect(host.calls()[0]?.args["locale"]).toBe("nl");
    expect(host.text(".fixes h2")).toBe(nl.fixFirst);
    await speak(host, "en-US");
    expect(host.text(".fixes h2")).toBe(en.fixFirst);
    expect(host.calls().at(-1)?.args["locale"]).toBe("en");
  });

  it("keeps no text of the earlier language for a screen reader", async () => {
    const host = await withReport(resultFor("notFound"));
    expect(host.status()).toBe(en.noScan);
    await speak(host, "nl");
    expect(host.text("h2")).toBe(nl.noScan);
    expect(host.status()).toBe("");
  });

  it("uses the newest language when an earlier answer arrives late", async () => {
    const host = await withReport();
    await speak(host, "nl");
    await speak(host, "en");
    await host.answer(results["v4Dutch"], 1);
    expect(host.text(".categories .row-title")).toBe("Access and discovery");
    // A second read that fails keeps the report on the screen.
    await speak(host, "nl");
    await host.answer(resultFor("notFound"));
    expect(host.state()).toBe("report report");
  });

  it("keeps the open rows and the focus when the report comes in another language", async () => {
    const host = await withReport();
    await speak(host, "nl");
    const rows = [...host.root.querySelectorAll("details")];
    const last = rows.at(-1);
    last?.setAttribute("open", "");
    last?.querySelector("summary")?.focus();
    await host.answer(results["v4Dutch"]);
    const after = [...host.root.querySelectorAll("details")];
    expect(host.text(".categories .row-title")).toBe("Toegang en vindbaarheid");
    expect(after.map((row) => row.open)).toEqual(rows.map((row) => row === last));
    expect(document.activeElement).toBe(after.at(-1)?.querySelector("summary"));
    // The same report is no news. The old text has the old language.
    expect(host.status()).toBe("");
  });

  it("tells the new outcome when the second read gives a newer scan", async () => {
    const host = await withReport();
    await speak(host, "nl");
    const newer = { ...contentOf("blocked"), domain: "isagentready.com" };
    await host.answer({ structuredContent: newer });
    expect(host.text(".notice h2")).toBe(nl.notMeasurable);
    expect(host.status()).toContain(nl.notMeasurable);
    expect(host.status()).not.toContain(String(contentOf("v4")["overall_score"]));
  });

  it("keeps a report behind another screen, and reads it in the language of the view", async () => {
    const host = await withReport();
    await speak(host, "nl");
    await sendReport(host, "blocked");
    await host.answer({ content: [{ type: "text", text: "Boom" }], isError: true }, 1);
    await host.press("Escape");
    expect(host.state()).toBe("report report");
    expect(host.calls().at(-1)?.args).toMatchObject({ domain: "isagentready.com", locale: "nl" });
    await host.answer(results["v4Dutch"]);
    expect(host.text(".categories .row-title")).toBe("Toegang en vindbaarheid");
  });

  it("asks again when the language changes before the answer", async () => {
    const host = startHost();
    await host.connect({ locale: "en" });
    await host.openSite("isagentready.com");
    await speak(host, "nl");
    expect(host.calls().map((call) => call.args["locale"])).toEqual(["en", "nl"]);
    await host.answer(results["v4"], 0);
    expect(host.state()).toBe("report loading");
    await host.answer(results["v4Dutch"], 1);
    expect(host.text(".categories .row-title")).toBe("Toegang en vindbaarheid");
  });

  it("keeps the typed address and the focus when the language changes", async () => {
    const host = startHost();
    await host.connect({ locale: "en" });
    host.type("isagentready.com");
    host.root.querySelector("input")?.focus();
    await speak(host, "nl");
    const field = host.root.querySelector("input");
    expect(host.text("h1")).toBe(nl.headline);
    expect(field?.value).toBe("isagentready.com");
    expect(document.activeElement).toBe(field);
    host.root.querySelector<HTMLElement>(".address button")?.focus();
    await speak(host, "en");
    expect(document.activeElement?.textContent).toBe(en.showReport);
  });

  it("takes the locale of the tool call when the host context has none", async () => {
    const opened = {
      method: "ui/notifications/tool-result",
      params: { structuredContent: { entry: "global" }, _meta: { "openai/locale": "nl-NL" } },
    };
    const host = startHost();
    await host.connect();
    await host.say(opened);
    expect(host.text("h1")).toBe(nl.headline);
    // A later result without a locale changes no language.
    await sendReport(host, "v4Dutch");
    expect(host.calls().at(-1)?.args["locale"]).toBe("nl");
    const other = startHost();
    await other.connect({ locale: "en-US" });
    await other.say(opened);
    expect(other.text("h1")).toBe(en.headline);
  });

  it("reads contract 4.0 when the host sends a report of contract 3.2", async () => {
    const host = startHost();
    await host.connect();
    await sendReport(host, "v3");
    expect(host.state()).toBe("report loading");
    expect(host.calls()[0]?.args["contract_version"]).toBe("4.0");
    await host.answer(results["v4"]);
    expect(host.all(".notice h2")).toEqual([]);
  });

  it("reads a report of contract 3.2 again when the language changes", async () => {
    const host = await withReport(olderError);
    await host.answer(olderReport);
    await speak(host, "nl");
    expect(host.calls().at(-1)?.args).toMatchObject({ contract_version: "4.0", locale: "nl" });
    await host.answer(olderError);
    expect(host.calls().at(-1)?.args).toMatchObject({ contract_version: "3.2", locale: "nl" });
    await host.answer({
      structuredContent: {
        ...olderReport.structuredContent,
        report_url: "/nl/scan/isagentready.com",
      },
    });
    expect(host.state()).toBe("report report");
    expect(host.root.querySelector("a.button")?.getAttribute("href")).toContain("/nl/scan/");
  });

  it("opens a link of the site, and shows its address when it cannot", async () => {
    const host = await withReport();
    const link = host.root.querySelector<HTMLAnchorElement>("a.button");
    expect(new URL(link?.href ?? "").origin).toBe(config.base);
    await host.click("a.button");
    const request = host.sent.at(-1);
    expect(request).toMatchObject({ method: "ui/open-link", params: { url: link?.href } });
    await host.say({ id: request?.["id"], error: { code: -32_000, message: "denied" } });
    expect(host.text(".link-text")).toBe(link?.href);
  });

  it("links no other origin, also when the report names one", async () => {
    for (const url of [
      "//evil.isagentready.com/x",
      "https://isagentready.com.evil/x",
      "javascript:1",
    ]) {
      const host = await withReport({ structuredContent: { ...contentOf("v4"), report_url: url } });
      const links = [...host.root.querySelectorAll("a")].map((link) => link.href);
      expect(links).toEqual(["https://isagentready.com/en/scan/isagentready.com"]);
    }
  });
});

describe("a host that does not answer the connection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives an error after 30 seconds, and can still connect", async () => {
    const host = startHost();
    host.type("isagentready.com");
    host.root.querySelector<HTMLElement>(".address button")?.click();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(host.state()).toBe("report loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(host.state()).toBe("report failed");
    const connecting = host.connect();
    await vi.advanceTimersByTimeAsync(0);
    await connecting;
    // The late connection sends nothing for the request that ended.
    expect(host.calls()).toEqual([]);
    host.root.querySelector<HTMLElement>(".message-actions .button")?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.calls()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
  });
});
