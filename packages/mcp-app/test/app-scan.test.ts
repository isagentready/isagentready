// @vitest-environment happy-dom
/** The scan flow of the app view. The test plays the host and the clock. */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import { type Fields, fieldsOf } from "../src/values.ts";
import { config, contentOf, resultFor, results, startHost } from "./support/app-host.ts";

const { en, nl } = config.copy;
const SCAN = "scan_website";
const READ = "get_scan_results";

type Host = ReturnType<typeof startHost>;

const toolError = (text: string, reason?: Fields): Fields => ({
  content: [{ type: "text", text }],
  isError: true,
  ...(reason === undefined ? {} : { _meta: { "io.isagentready/error": reason } }),
});

const named = (host: Host, selector: string): ReadonlyArray<string> =>
  host.all(`${selector} button, ${selector} a`);

const clickButton = async (host: Host, label: string): Promise<void> => {
  const button = [...host.root.querySelectorAll("button")].find(
    (node) => node.textContent === label,
  );
  expect(button, `The button ${label}`).toBeDefined();
  button?.click();
  await vi.advanceTimersByTimeAsync(0);
};

const callsOf = (host: Host, name: string): number =>
  host.calls().filter((call) => call.name === name).length;

/** The view with a click on "Scan" on Home. */
const withScan = async (answer?: unknown): Promise<Host> => {
  const host = startHost();
  await host.connect();
  host.type("isagentready.com");
  await clickButton(host, en.scan);
  if (answer !== undefined) {
    await host.answer(answer);
  }
  return host;
};

/** The answer of the read tool for a scan that waits or runs. Only the start gives `started`. */
const active = (state: "pending" | "running"): Fields => ({
  structuredContent: {
    ...contentOf("started"),
    domain: "isagentready.com",
    state,
    report_url: null,
  },
});

const sendReport = (host: Host, name: string): Promise<void> =>
  host.say({ method: "ui/notifications/tool-result", params: fieldsOf(results[name]) });

/** Lets the scan run for a number of reads. The host answers each one. */
const keepRunning = async (host: Host, reads: number): Promise<void> => {
  for (let read = 0; read < reads; read += 1) {
    await vi.advanceTimersByTimeAsync(4000);
    if (host.state() === "scan running") {
      await host.answer(active(read === 0 ? "pending" : "running"));
    }
  }
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the start of a scan", () => {
  it("happens only after a click on a button with the word Scan", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("isagentready.com");
    await host.answer(resultFor("notFound"));
    await host.click(".back");
    await host.press("Enter", host.root.querySelector("input"));
    await host.answer(results["v4"]);
    await host.press("Escape");
    await host.click(".site");
    await host.answer(active("running"));
    await vi.advanceTimersByTimeAsync(400_000);
    await clickButton(host, en.checkAgain);
    expect(host.calls().every((call) => call.name === READ)).toBe(true);

    for (const language of [config.copy.en, config.copy.nl]) {
      expect([language.scan, language.scanAgain].every((text) => /scan/iu.test(text))).toBe(true);
    }
  });

  it("asks for a scan of the address, and shows that it runs", async () => {
    const host = await withScan();
    expect(host.calls()).toMatchObject([
      {
        name: SCAN,
        args: { url: "https://isagentready.com", contract_version: "4.0", locale: "en" },
      },
    ]);
    expect(host.state()).toBe("scan running");
    expect(host.text("h1")).toBe("isagentready.com");
    expect(host.root.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe(
      en.scanning,
    );
    expect(host.status()).toBe(`${en.scanning}: isagentready.com`);
    expect(host.text("a.button")).toBe(en.openSite);
  });

  it("refuses a bad address at the field, without a call", async () => {
    const host = startHost();
    await host.connect();
    host.type("not a site");
    await clickButton(host, en.scan);
    expect(host.text(".field-error")).toBe(en.badAddress);
    expect(host.calls()).toEqual([]);
  });

  it("returns to the field when the scanner refuses the address", async () => {
    const host = await withScan(toolError("Invalid URL: private host", { code: "invalid_url" }));
    expect(host.state()).toBe("home");
    expect(host.text(".field-error")).toBe(en.refusedAddress);
    expect(host.root.querySelector("input")?.value).toBe("isagentready.com");
    expect(document.activeElement?.tagName).toBe("INPUT");
  });

  it("puts the refused address in the field when the field has another one", async () => {
    const host = startHost();
    await host.connect({ locale: "nl" });
    host.type("isagentready.com");
    await sendReport(host, "blocked");
    await host.answer(resultFor("notFound", "webmcpaudit.com"));
    await clickButton(host, nl.scan);
    await host.answer(toolError("Invalid URL", { code: "invalid_url" }));
    expect([host.state(), host.text(".field-error")]).toEqual(["home", nl.refusedAddress]);
    expect(host.root.querySelector("input")?.value).toBe("https://webmcpaudit.com");
    expect(host.root.textContent).not.toContain("Invalid URL");
  });

  it("starts nothing when the person leaves before the host is connected", async () => {
    const host = startHost();
    host.type("isagentready.com");
    await clickButton(host, en.scan);
    await host.click(".back");
    await host.connect();
    expect(host.calls()).toEqual([]);
  });
});

describe("a running scan", () => {
  it("reads the report each 4 seconds, and shows it", async () => {
    const host = await withScan(resultFor("started"));
    await vi.advanceTimersByTimeAsync(3999);
    expect(callsOf(host, READ)).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(callsOf(host, READ)).toBe(1);
    // The next read waits for the answer.
    await vi.advanceTimersByTimeAsync(8000);
    expect(callsOf(host, READ)).toBe(1);
    await host.answer(active("pending"));
    await vi.advanceTimersByTimeAsync(4000);
    expect(callsOf(host, READ)).toBe(2);
    expect(host.text(".elapsed")).toBe("0:16");
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    expect(host.text(".score-value")).toBe(String(contentOf("v4")["overall_score"]));
    expect(host.all(".notice h2")).toEqual([]);
    expect(host.status()).toContain("isagentready.com");
    await vi.advanceTimersByTimeAsync(400_000);
    expect(host.calls()).toHaveLength(3);
    await host.click(".back");
    expect(host.state()).toBe("home");
  });

  it("says after 120 seconds that it takes longer, and keeps the focus", async () => {
    const host = await withScan(resultFor("started"));
    const link = host.root.querySelector<HTMLElement>("a.button");
    link?.focus();
    await keepRunning(host, 29);
    expect(host.text(".slow")).toBe("");
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.text(".slow")).toBe(en.scanSlow);
    expect(host.status()).toBe(en.scanSlow);
    expect(document.activeElement).toBe(link);
    // The line stays when the view draws the screen again.
    await host.say({ method: "ui/notifications/host-context-changed", params: { locale: "nl" } });
    expect(host.text(".slow")).toBe(config.copy.nl.scanSlow);
  });

  it("stops after 5 minutes, and reads again only after a click", async () => {
    const host = await withScan(resultFor("started"));
    await keepRunning(host, 75);
    expect([host.state(), host.text("h2")]).toEqual(["scan stopped", en.scanStopped]);
    const count = host.calls().length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(host.calls()).toHaveLength(count);
    await clickButton(host, en.checkAgain);
    expect(host.state()).toBe("scan running");
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("reads no more after the person leaves", async () => {
    const host = await withScan(resultFor("started"));
    await keepRunning(host, 1);
    await host.press("Escape");
    expect(host.state()).toBe("home");
    // The test starts no other view before this: that would end this view.
    const count = host.sent.length;
    // The text for the assistant has a timeout of 10 seconds.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(400_000);
    expect(host.sent).toHaveLength(count);
  });

  it("stops at the teardown, and the controls then do nothing", async () => {
    const host = await withScan(resultFor("started"));
    await host.say({ id: 77, method: "ui/resource-teardown" });
    expect(vi.getTimerCount()).toBe(0);
    expect(host.root.inert).toBe(true);
    const count = host.sent.length;
    await vi.advanceTimersByTimeAsync(400_000);
    expect(host.sent).toHaveLength(count);
  });

  it("keeps the screen when the host sends a report of another site", async () => {
    const host = await withScan(resultFor("started"));
    await keepRunning(host, 1);
    await sendReport(host, "blocked");
    expect([host.state(), host.text("h1")]).toEqual(["scan running", "isagentready.com"]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.calls().map((call) => call.args["domain"])).toEqual([
      undefined,
      "isagentready.com",
      "isagentready.com",
    ]);
    await host.answer(results["v4"]);
    expect([host.state(), host.text("h1")]).toEqual(["report report", "isagentready.com"]);
    // Without a wait, the report of the host opens.
    await sendReport(host, "blocked");
    expect([host.state(), host.text("h1")]).toEqual(["report loading", "webmcpaudit.com"]);
  });

  it("goes on after a state of another site", async () => {
    const host = await withScan(resultFor("started"));
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["notFound"]);
    expect(host.state()).toBe("scan running");
  });

  it("reads contract 3.2 when the scan has an older methodology", async () => {
    const host = await withScan();
    await vi.advanceTimersByTimeAsync(34_000);
    await host.answer(toolError("Another contract", { code: "report_contract" }));
    expect(host.calls().at(-1)).toMatchObject({ name: READ, args: { contract_version: "3.2" } });
    await host.answer(results["v3"]);
    expect(host.state()).toBe("report report");
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("counts the 5 minutes from the click, also when the start gives no answer", async () => {
    const host = await withScan();
    await vi.advanceTimersByTimeAsync(30_000);
    await keepRunning(host, 67);
    expect([host.state(), host.text(".elapsed")]).toEqual(["scan running", "4:58"]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(host.state()).toBe("scan stopped");
    // "Check again" has its own 5 minutes, and the clock counts from the start.
    await clickButton(host, en.checkAgain);
    await keepRunning(host, 74);
    expect([host.state(), host.text(".elapsed")]).toEqual(["scan running", "9:56"]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.state()).toBe("scan stopped");
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("starts no scan when the host does not connect in 30 seconds", async () => {
    const host = startHost();
    host.type("isagentready.com");
    await clickButton(host, en.scan);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(host.state()).toBe("scan failed");
    await host.connect();
    expect(host.calls()).toEqual([]);
    await clickButton(host, en.scanAgain);
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("starts no scan after 30 seconds, also when the browser stopped the timers", async () => {
    for (const [seconds, calls] of [
      [29, 1],
      [31, 0],
      [301, 0],
    ] as const) {
      const host = startHost();
      host.type("isagentready.com");
      await clickButton(host, en.scan);
      // The clock goes on, and no timer runs before the answer of the host.
      vi.setSystemTime(Date.now() + seconds * 1000);
      await host.connect();
      expect(host.state()).toBe(calls === 0 ? "scan failed" : "scan running");
      expect(host.calls()).toHaveLength(calls);
    }
  });

  it("reads no report after 30 seconds, and reads it after a new click", async () => {
    for (const [seconds, calls] of [
      [29, 1],
      [31, 0],
      [301, 0],
    ] as const) {
      const host = startHost();
      await host.openSite("isagentready.com");
      vi.setSystemTime(Date.now() + seconds * 1000);
      await host.connect();
      expect(host.state()).toBe(calls === 0 ? "report failed" : "report loading");
      expect(host.calls()).toHaveLength(calls);
      if (calls === 0) {
        await clickButton(host, en.tryAgain);
        expect(callsOf(host, READ)).toBe(1);
      }
    }
  });

  it("shows a failed or canceled scan, and scans again after a click", async () => {
    const host = await withScan(resultFor("started"));
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(resultFor("notFound"));
    expect([host.state(), host.text("h2")]).toEqual(["scan unfinished", en.scanUnfinished]);
    expect(host.status()).toBe(`${en.scanUnfinished} ${en.scanUnfinishedBody}`);
    await clickButton(host, en.scanAgain);
    expect([host.state(), callsOf(host, SCAN)]).toEqual(["scan running", 2]);
    await host.click(".back");
    expect(host.state()).toBe("home");
  });

  it("goes on after one bad answer, and stops after three in a row", async () => {
    const host = await withScan(resultFor("started"));
    for (const answer of [toolError("a"), toolError("b"), active("running"), toolError("c")]) {
      await vi.advanceTimersByTimeAsync(4000);
      await host.answer(answer);
      expect(host.state()).toBe("scan running");
    }
    for (const text of ["d", "e"]) {
      await vi.advanceTimersByTimeAsync(4000);
      await host.answer(toolError(text));
    }
    expect(host.state()).toBe("scan stopped");
  });

  it("follows a scan that it did not start", async () => {
    const host = startHost();
    await host.connect();
    await host.openSite("isagentready.com");
    await host.answer(active("pending"));
    expect(host.state()).toBe("scan running");
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    expect(callsOf(host, SCAN)).toBe(0);
  });
});

describe("a scan that does not start", () => {
  it("shows the limit with the time to wait, and offers the report", async () => {
    const reason = { code: "rate_limited", retry_after_seconds: 1441 };
    const host = await withScan(toolError("Rate limit exceeded.", reason));
    expect(host.state()).toBe("scan limit");
    expect(host.text("h2")).toBe(en.scanLimit);
    expect(host.text(".message p")).toBe("Try again in 25 min.");
    expect(named(host, ".message-actions")).toEqual([en.showReport, en.scanAgain, en.openSite]);
    await clickButton(host, en.showReport);
    expect(host.calls().at(-1)?.name).toBe(READ);
  });

  it("shows the text of the tool for another error", async () => {
    const host = await withScan(toolError("Internal error"));
    expect([host.state(), host.text(".message p")]).toEqual(["scan failed", "Internal error"]);
    const refused = await withScan();
    await refused.say({ id: refused.calls()[0]?.id, error: { code: -1, message: "x" } });
    expect([refused.state(), refused.text(".message p")]).toEqual(["scan failed", en.noAnswer]);
  });

  it("repeats no general error in English", async () => {
    const host = await withScan();
    await host.say({ method: "ui/notifications/host-context-changed", params: { locale: "nl" } });
    await host.answer({
      ...toolError("The scan could not be started."),
      structuredContent: { error: { code: "scan_failed" } },
    });
    expect(host.status()).toBe(`${nl.scanFailed} ${nl.noAnswer}`);
  });

  it("reads the report after a timeout, and starts no second scan", async () => {
    const host = await withScan();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(host.state()).toBe("scan running");
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.calls().map((call) => call.name)).toEqual([SCAN, READ]);
  });
});

describe("Scan again", () => {
  it("shows the stored report and its date when the last scan is recent", async () => {
    const host = await withScan(results["v4"]);
    expect(host.state()).toBe("report report");
    expect(host.text(".notice h2")).toBe(en.recentScan);
    expect(host.text(".notice p")).toMatch(/\d{4}, \d{1,2}:\d{2}/u);
  });

  it("reads contract 3.2 when the recent scan has an older methodology", async () => {
    const host = await withScan(toolError("Another contract", { code: "report_contract" }));
    expect(host.calls().at(-1)).toMatchObject({ name: READ, args: { contract_version: "3.2" } });
    await host.answer(results["v3"]);
    expect(host.all(".notice h2")).toEqual([en.recentScan, en.older]);
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("offers a read, not a scan, when it cannot read the stored report", async () => {
    const host = await withScan(toolError("Another contract", { code: "report_contract" }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect([host.state(), host.text("h2")]).toEqual(["report failed", en.loadFailed]);
    expect(host.status()).toContain(en.loadFailed);
    await clickButton(host, en.tryAgain);
    expect(host.calls().at(-1)).toMatchObject({ name: READ, args: { contract_version: "4.0" } });
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("puts the new report in the place of the old one", async () => {
    const host = await withScan(results["v4"]);
    await clickButton(host, en.scanAgain);
    expect(host.state()).toBe("scan running");
    await host.click(".back");
    expect(host.state()).toBe("report report");
    await clickButton(host, en.scanAgain);
    await host.answer(resultFor("started"));
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    await host.click(".back");
    expect(host.state()).toBe("home");
    expect(host.all(".site-name")).toEqual(["isagentready.com"]);
  });
});

describe("the notice about a recent scan", () => {
  it("goes away with the arrival of a newer scan", async () => {
    const host = await withScan(results["v4"]);
    expect(host.all(".notice h2")).toEqual([en.recentScan]);
    await host.say({ method: "ui/notifications/host-context-changed", params: { locale: "nl" } });
    expect(host.all(".notice h2")).toEqual([nl.recentScan]);
    await host.answer({
      structuredContent: { ...contentOf("v4Dutch"), scanned_at: "2026-12-22T09:00:00.000000Z" },
    });
    expect(host.all(".notice h2")).toEqual([]);
  });
});

describe("the language of a scan", () => {
  const speakDutch = (host: Host): Promise<void> =>
    host.say({ method: "ui/notifications/host-context-changed", params: { locale: "nl" } });

  it("reads the report again when the language changed after the request", async () => {
    const host = await withScan();
    await speakDutch(host);
    expect(host.text("h1")).toBe("isagentready.com");
    await host.answer(results["v4"], 0);
    expect(host.calls().at(-1)).toMatchObject({ name: READ, args: { locale: "nl" } });
    await host.answer(results["v4Dutch"]);
    expect(host.state()).toBe("report report");
    expect(host.text(".categories .row-title")).toBe("Toegang en vindbaarheid");
    expect(callsOf(host, SCAN)).toBe(1);
  });

  it("reads a report again that has another language after Back", async () => {
    const host = await withScan(results["v4"]);
    await clickButton(host, en.scanAgain);
    await speakDutch(host);
    await host.click(".back");
    expect(host.state()).toBe("report report");
    expect(host.calls().at(-1)).toMatchObject({ name: READ, args: { locale: "nl" } });
    await host.answer(results["v4Dutch"]);
    expect(host.text(".categories .row-title")).toBe("Toegang en vindbaarheid");
  });

  it("waits on when the language changes while the scan runs", async () => {
    const host = await withScan();
    await speakDutch(host);
    await host.answer(resultFor("started"), 0);
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.calls().map((call) => call.name)).toEqual([SCAN, READ]);
    expect(host.text(".elapsed")).toBe("0:04");
  });

  it("reads the report one time when the language stays", async () => {
    const host = await withScan(resultFor("started"));
    await speakDutch(host);
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4Dutch"]);
    expect(host.state()).toBe("report report");
    expect(callsOf(host, READ)).toBe(1);
  });
});
