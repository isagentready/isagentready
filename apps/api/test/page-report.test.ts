/** The page report of the Worker: the site block of the request, and no page score. */
import { describe, expect, it } from "@effect/vitest";
import {
  decodeStoredPageScan,
  type StoredPageScan,
} from "@isagentready/report/page/stored-page-scan";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { pendingScan, rankedWebsite } from "../../../packages/db/test/support/fixtures.ts";
import { pageReport } from "../src/reports/builder.ts";
import { pageTarget } from "../src/scans/target.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const stored: StoredPageScan = {
  schema: "page-scan-document/1",
  scan: {
    id: "33333333-3333-4333-8333-333333333333",
    domain: "example.com",
    url: "https://example.com/docs/",
    final_url: "https://example.com/docs/",
    path: "/docs/",
    status: "completed",
    methodology_version: "2027-01",
    outcome: { status: "scored", reason: null },
    page_score: 82,
    category_scores: [
      { id: "readable_content", state: "scored", percentage: 78, unavailable_reason: null },
    ],
    surfaces: ["website"],
    completed_at: "2027-01-10T10:00:00.000000Z",
  },
  categories: [],
};

describe("pageReport", () => {
  it.effect("shows the newest completed site scan, and withholds the page score", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        expect((yield* pageReport(stored, "en")).site).toBeNull();
        const { website } = yield* rankedWebsite("example.com", 64, Date.UTC(2027, 0, 9, 10));
        yield* pendingScan(website.id);
        const report = yield* pageReport(stored, "nl");
        expect(report.site).toEqual({
          domain: "example.com",
          url: website.url,
          overall_score: 64,
          letter_grade: "C",
          methodology_version: "2027-01",
          scanned_at: "2027-01-09T10:00:00.000000Z",
          report_url: "https://isagentready.com/nl/scan/example.com",
        });
        expect(report).toMatchObject({
          outcome: { status: "scored" },
          page_score: null,
          score_bands: null,
          categories: [{ label: "Leesbare inhoud", percentage: null }],
        });
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );
});

describe("decodeStoredPageScan", () => {
  it("reads each target of `pageTarget`", () => {
    for (const input of [
      "example.com",
      "http://www.example.com/docs/?token=a#b",
      "https://BÜCHER.example/a b/../%7Ec/é",
      "https://xn--bcher-kva.example/a",
      "https://8.8.8.8/a",
      "https://example.com//a//",
    ]) {
      const target = pageTarget(input);
      expect(target.ok, input).toBe(true);
      if (target.ok) {
        const { domain, path, targetUrl: url } = target;
        const scan = { ...stored.scan, domain, path, url };
        const read = decodeStoredPageScan({ ...stored, scan });
        expect(Result.isSuccess(read), input).toBe(true);
      }
    }
  });
});
