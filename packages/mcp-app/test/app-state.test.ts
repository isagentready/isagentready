/** The pure parts of the app view: the address, the state and the report. */
import { describe, expect, it } from "@effect/vitest";
import { addressOf, isSameSite } from "../src/app/address.ts";
import { noAnswer, siteResultOf } from "../src/app/report.ts";
import {
  type AppState,
  canGoBack,
  current,
  goBack,
  initialState,
  open,
  replace,
  type ReportScreen,
  settle,
} from "../src/app/state.ts";
import type { Fields } from "../src/values.ts";
import { contentOf } from "./support/app-host.ts";

const siteResult = (structuredContent: Fields) =>
  siteResultOf({ isError: false, text: "", structuredContent, meta: {} });

const openSite = (state: AppState, domain: string): AppState =>
  open(state, {
    kind: "report",
    domain,
    url: `https://${domain}`,
    recent: false,
    result: { kind: "loading" },
  });

/** A result as the Report screen takes it. */
const reportOf = (structuredContent: Fields): ReportScreen["result"] => {
  const result = siteResult(structuredContent);
  return result.kind === "running" ? noAnswer : result;
};

describe("addressOf", () => {
  it("reads a host name and a complete URL", () => {
    const expected = { domain: "isagentready.com", url: "https://isagentready.com" };
    for (const input of [
      "isagentready.com",
      " ISAGENTREADY.com/en?a=1 ",
      "https://isagentready.com/x",
      "https://isagentready.com/@user",
      "https://isagentready.com?to=@user",
    ]) {
      expect(addressOf(input), input).toEqual(expected);
    }
    expect(addressOf("http://isagentready.com")?.url).toBe("http://isagentready.com");
  });

  it("refuses a text that names no public website", () => {
    for (const input of [
      "",
      "  ",
      "localhost",
      "two words.com",
      "ftp://isagentready.com",
      "javascript:alert(1)",
      "example.",
      "https://user@example.com/",
      "https://user:secret@example.com/",
      "https://:@isagentready.com/",
      "https:///user@example.com/",
      "https:///:@isagentready.com/",
      "https:\\\\@isagentready.com/",
      "//user@example.com",
      "@isagentready.com",
      "https://\t/@isagentready.com",
      "https://\t/:@isagentready.com",
    ]) {
      expect(addressOf(input), input).toBeNull();
    }
  });
});

describe("isSameSite", () => {
  it("compares two domains as the server does", () => {
    expect(isSameSite("www.isagentready.com", "IsAgentReady.com")).toBe(true);
    expect(isSameSite("xn--mnchen-3ya.de", "münchen.de")).toBe(true);
    expect(isSameSite("docs.isagentready.com", "isagentready.com")).toBe(false);
    expect(isSameSite("", "")).toBe(false);
  });
});

describe("the state", () => {
  it("goes back to the screen before, and never past Home", () => {
    const state = openSite(openSite(initialState, "isagentready.com"), "fallow.tools");
    expect(current(goBack(state)).screen).toMatchObject({ domain: "isagentready.com" });
    const home = goBack(goBack(state));
    expect(canGoBack(home)).toBe(false);
    expect(goBack(home)).toBe(home);
  });

  it("drops an answer for a screen that is gone or replaced", () => {
    const first = openSite(initialState, "isagentready.com");
    const { id, screen } = current(first);
    const answer = reportOf(contentOf("v4"));
    expect(settle(goBack(first), id, answer).sites).toEqual([]);
    const second = replace(first, screen);
    expect(settle(second, id, answer)).toBe(second);
    expect(settle(second, current(second).id, answer).sites).toHaveLength(1);
  });

  it("lists a site one time, the newest first, with at most ten sites", () => {
    const domains = Array.from({ length: 12 }, (_, index) => `s${index}.isagentready.com`);
    const state = [...domains, "s5.isagentready.com"].reduce((before, domain) => {
      const next = openSite(before, domain);
      return settle(next, current(next).id, reportOf({ ...contentOf("v4"), domain }));
    }, initialState);
    const listed = state.sites.map((site) => site.domain);
    expect(listed).toHaveLength(10);
    expect(listed.slice(0, 2)).toEqual(["s5.isagentready.com", "s11.isagentready.com"]);
    expect(new Set(listed).size).toBe(10);
  });
});

describe("siteResultOf", () => {
  it("tells the results of the tools apart", () => {
    const kinds = ["v4", "v3", "blocked", "notFound", "started"].map(
      (name) => siteResult(contentOf(name)).kind,
    );
    expect(kinds).toEqual(["report", "report", "report", "not_found", "running"]);
    expect(siteResult({ state: "other" })).toEqual(noAnswer);
  });

  it("reads the reason of a tool error from the metadata", () => {
    const failure = (reason: Fields) =>
      siteResultOf({
        isError: true,
        text: "Text",
        structuredContent: null,
        meta: { "io.isagentready/error": reason },
      });
    const cases: ReadonlyArray<readonly [Fields, Fields]> = [
      [
        { code: "rate_limited", retry_after_seconds: 61 },
        { kind: "limit", minutes: 2 },
      ],
      [
        { code: "rate_limited", retry_after_seconds: 0 },
        { kind: "limit", minutes: 1 },
      ],
      [{ code: "invalid_url" }, { kind: "address" }],
      [{ code: "report_contract" }, { kind: "contract" }],
      [{ code: "other" }, { kind: "other" }],
      [{}, { kind: "other" }],
    ];
    for (const [reason, cause] of cases) {
      expect(failure(reason)).toEqual({ kind: "failed", text: "Text", cause });
    }
  });

  it("gives no number for a value that is not one", () => {
    const report = {
      ...contentOf("v4"),
      overall_score: "73",
      categories: [{ percentage: Number.NaN, checkpoints: [] }],
    };
    expect(siteResult(report)).toMatchObject({
      report: { score: null, categories: [{ percentage: null, state: "unavailable" }] },
    });
  });
});
