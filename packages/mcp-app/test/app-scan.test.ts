// @vitest-environment happy-dom
/** The scan flow of the app view. The test plays the host and the clock. */
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import type { Fields } from "../src/values.ts";
import { config, contentOf, results, startHost } from "./support/app-host.ts";

const { en } = config.copy;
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

/** Lets the scan run for a number of reads. The host answers each one. */
const keepRunning = async (host: Host, reads: number): Promise<void> => {
  for (let read = 0; read < reads; read += 1) {
    await vi.advanceTimersByTimeAsync(4000);
    if (host.state() === "scan running") {
      await host.answer(results["started"]);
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
    await host.answer(results["notFound"]);
    await host.click(".back");
    await host.press("Enter", host.root.querySelector("input"));
    await host.answer(results["v4"]);
    await host.press("Escape");
    await host.click(".site");
    await host.answer(results["started"]);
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
    const host = await withScan(results["started"]);
    await vi.advanceTimersByTimeAsync(3999);
    expect(callsOf(host, READ)).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(callsOf(host, READ)).toBe(1);
    // The next read waits for the answer.
    await vi.advanceTimersByTimeAsync(8000);
    expect(callsOf(host, READ)).toBe(1);
    await host.answer(results["started"]);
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
    const host = await withScan(results["started"]);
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
    const host = await withScan(results["started"]);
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

  it("stops at the teardown and when the person leaves", async () => {
    const left = await withScan(results["started"]);
    await left.press("Escape");
    expect(left.state()).toBe("home");
    const torn = await withScan(results["started"]);
    await torn.say({ id: 77, method: "ui/resource-teardown" });
    const counts = [left.sent.length, torn.sent.length];
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(400_000);
    expect([left.sent.length, torn.sent.length]).toEqual(counts);
  });

  it("shows a failed or canceled scan, and scans again after a click", async () => {
    const host = await withScan(results["started"]);
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["notFound"]);
    expect([host.state(), host.text("h2")]).toEqual(["scan unfinished", en.scanUnfinished]);
    expect(host.status()).toBe(`${en.scanUnfinished} ${en.scanUnfinishedBody}`);
    await clickButton(host, en.scanAgain);
    expect([host.state(), callsOf(host, SCAN)]).toEqual(["scan running", 2]);
    await host.click(".back");
    expect(host.state()).toBe("home");
  });

  it("goes on after one bad answer, and stops after three in a row", async () => {
    const host = await withScan(results["started"]);
    for (const answer of [toolError("a"), toolError("b"), results["started"], toolError("c")]) {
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
    await host.answer(results["started"]);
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

  it("puts the new report in the place of the old one", async () => {
    const host = await withScan(results["v4"]);
    await clickButton(host, en.scanAgain);
    expect(host.state()).toBe("scan running");
    await host.click(".back");
    expect(host.state()).toBe("report report");
    await clickButton(host, en.scanAgain);
    await host.answer(results["started"]);
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4"]);
    expect(host.state()).toBe("report report");
    await host.click(".back");
    expect(host.state()).toBe("home");
    expect(host.all(".site-name")).toEqual(["isagentready.com"]);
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
    await host.answer(results["started"], 0);
    await vi.advanceTimersByTimeAsync(4000);
    expect(host.calls().map((call) => call.name)).toEqual([SCAN, READ]);
    expect(host.text(".elapsed")).toBe("0:04");
  });

  it("reads the report one time when the language stays", async () => {
    const host = await withScan(results["started"]);
    await speakDutch(host);
    await vi.advanceTimersByTimeAsync(4000);
    await host.answer(results["v4Dutch"]);
    expect(host.state()).toBe("report report");
    expect(callsOf(host, READ)).toBe(1);
  });
});
