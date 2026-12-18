/**
 * The OG card of a stored scan on each site. The card shows the same
 * headline as the scan page of that site.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { siteHeadline } from "@isagentready/scan-page/build";
import { apiScan, olderScan } from "../../../packages/scan-page/test/fixtures.ts";
import { projectionBuilder } from "../src/reports/builder.ts";
import { ogCard } from "../src/rendering/og.ts";

const reportOf = (scan: StoredScan) => {
  const report = Result.getOrThrow(
    projectionBuilder.buildV3(scan, "example.com", { locale: "en" }),
  );
  return { scan, report };
};

/** The text of each element of a part of the card, joined with a space. */
const partOf = (svg: string, part: string): string =>
  Arr.join(
    Arr.map(
      Arr.fromIterable(
        Str.matchAll(new RegExp(`data-part="${part}"[^>]*>([^<]*)</text>`, "g"))(svg),
      ),
      (match) => match[1] ?? "",
    ),
    " ",
  );

describe("OG card of a report older than contract 4.0", () => {
  it("shows the site score on IsAgentReady", () => {
    const { scan, report } = reportOf(olderScan());
    const svg = ogCard(scan, report, "isagentready");
    expect(partOf(svg, "brand")).toBe("IsAgentReady.com");
    expect(partOf(svg, "score")).toBe("70");
    expect(partOf(svg, "caption")).toBe("out of 100");
  });

  it("shows no score on WebMCP Audit when the page shows no Agent interfaces score", () => {
    const { scan, report } = reportOf(olderScan());
    const svg = ogCard(scan, report, "webmcpaudit");
    expect(partOf(svg, "brand")).toBe("WebMCP Audit");
    expect(partOf(svg, "score")).toBe("");
    expect(partOf(svg, "outcome")).toBe("Score unavailable");
    expect(partOf(svg, "caption")).toBe("Protocols");
  });
});

describe("OG card of a current v3 report of an API site on WebMCP Audit", () => {
  it("shows the Agent interfaces score of the scan page, not the site score", () => {
    const { scan, report } = reportOf(apiScan());
    const headline = siteHeadline("webmcpaudit", scan, report);
    expect(headline.score).not.toBeNull();
    expect(headline.score).not.toBe(report.overall_score);
    const svg = ogCard(scan, report, "webmcpaudit");
    expect(partOf(svg, "score")).toBe(String(headline.score));
    expect(partOf(svg, "grade-label")).toBe(`Grade ${headline.grade}`);
    // The score is the score of one category, so the card names that category.
    const label = Option.getOrNull(
      Option.flatMapNullishOr(
        Arr.findFirst(report.categories, (category) => category.id === "agent_protocols"),
        (category) => category.label,
      ),
    );
    expect(label).not.toBeNull();
    expect(partOf(svg, "caption")).toBe(`${label}, out of 100`);
  });
});
