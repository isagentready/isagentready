/** The view model of a page scan: what it takes from the page report, and its bounds. */
import { describe, expect, it } from "@effect/vitest";
import { buildPageReport, type PageReportOptions } from "@isagentready/report/page/build";
import type { StoredPageScan } from "@isagentready/report/page/stored-page-scan";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { storedPage } from "../../report/test/support/page-scan.ts";
import { buildPageScan, pageReportView } from "../src/page-scan-build.ts";
import { PageReportView, PageScanModel } from "../src/page-scan.ts";
import { dependencies } from "./dependencies.ts";

const decode = Schema.decodeUnknownResult(PageReportView, { onExcessProperty: "error" });

const site = {
  domain: "example.com",
  url: "https://example.com/",
  overall_score: 81,
  letter_grade: "B",
  methodology_version: "2027-01",
  scanned_at: "2027-01-09T10:00:00.000000Z",
} as const;

const viewOf = (stored: StoredPageScan, options: Partial<PageReportOptions> = {}): PageReportView =>
  Result.getOrThrow(
    decode(
      pageReportView(
        buildPageReport({ ...dependencies, host: "isagentready.com" }, stored, {
          locale: "en",
          site: null,
          score: "withheld",
          ...options,
        }),
      ),
    ),
  );

const checkpointsOf = (view: PageReportView) =>
  Arr.flatMap(view.categories, ({ checkpoints }) => checkpoints);

describe("pageReportView", () => {
  it.effect("has no points and no shares while the page score is withheld", () =>
    Effect.gen(function* () {
      const view = viewOf(yield* storedPage());
      expect(view.outcome.status).toBe("scored");
      expect(view.page_score).toBeNull();
      expect(
        Arr.every(view.categories, ({ percentage, share }) => (percentage ?? share) === null),
      ).toBe(true);
      expect(
        Arr.every(
          checkpointsOf(view),
          ({ max_score, score, share }) => (share ?? score ?? max_score) === null,
        ),
      ).toBe(true);
      expect(Arr.every(view.issues, ({ score_impact }) => score_impact === null)).toBe(true);
      expect(view.issues.length).toBeGreaterThan(0);
      expect(Arr.some(view.issues, (issue) => "potential_gain" in issue)).toBe(false);
      expect(Arr.map(view.journey, ({ step }) => step)).toEqual(["find", "read", "act"]);
    }),
  );

  it.effect("has the points and the shares of a report with a page score", () =>
    Effect.gen(function* () {
      const view = viewOf(yield* storedPage(), { score: "shown" });
      expect(view.page_score).not.toBeNull();
      expect(view.score_bands).toHaveLength(3);
      const shares = Arr.map(view.categories, ({ share }) => share ?? 0);
      expect(Arr.reduce(shares, 0, (sum, share) => sum + share)).toBeCloseTo(100, 5);
      expect(Arr.some(checkpointsOf(view), ({ max_score }) => max_score !== null)).toBe(true);
    }),
  );

  it.effect("names the host of a redirect only when it is another host", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage();
      const redirectTo = (final_url: string) =>
        viewOf({ ...stored, scan: { ...stored.scan, final_url } }).redirect;
      expect(viewOf(stored).redirect).toBeNull();
      expect(redirectTo("https://example.com/docs/new")).toEqual({
        url_text: "https://example.com/docs/new",
        other_host: null,
      });
      expect(redirectTo("https://docs.example.net/start")).toEqual({
        url_text: "https://docs.example.net/start",
        other_host: "docs.example.net",
      });
    }),
  );

  it.effect("says that the site scan used another scheme", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage();
      expect(viewOf(stored, { site }).site).toEqual({
        url: "https://example.com/",
        overall_score: 81,
        letter_grade: "B",
        scanned_at: "2027-01-09T10:00:00.000000Z",
        other_scheme: false,
      });
      expect(viewOf(stored, { site: { ...site, url: "http://example.com/" } }).site).toMatchObject({
        other_scheme: true,
      });
    }),
  );
});

describe("buildPageScan", () => {
  const scan = {
    id: "33333333-3333-4333-8333-333333333333",
    status: "failed",
    error_message: Str.repeat(2_000)("x"),
    methodology_version: "2027-01",
    completed_at: 0,
  } as const;

  it("bounds the text of the path, and keeps the exact URL for the forms", () => {
    const path = `/${Str.repeat(1_000)("a")}\u202e\n`;
    const model = buildPageScan({
      scan,
      target: { origin: "https://example.com", domain: "example.com", path },
      recent: false,
      history: [{ id: scan.id, completed_at: 0, outcome: null }],
      report: null,
    });
    expect(
      Result.isSuccess(Schema.decodeResult(PageScanModel, { onExcessProperty: "error" })(model)),
    ).toBe(true);
    if (model.kind === "missing") {
      return expect.unreachable("expected the page scan");
    }
    expect(model.target.url).toBe(`https://example.com${path}`);
    expect(model.target.path_text).toHaveLength(301);
    expect(model.scan.error_message).toHaveLength(1_001);
    expect(model.scan.completed_at).toBe("1970-01-01T00:00:00.000Z");
    const short = buildPageScan({
      scan,
      target: { origin: "https://example.com", domain: "example.com", path: "/a\u202eb\n" },
      recent: false,
      history: [],
      report: null,
    });
    expect(short).toMatchObject({ target: { path_text: "/a\\u202Eb\\u000A" } });
  });
});
