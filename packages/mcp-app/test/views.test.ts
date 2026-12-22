import { describe, expect, it } from "@effect/vitest";
import { scorecardHtml } from "../src/views.ts";

describe("the HTML of the scorecard", () => {
  it("holds the config as JSON that cannot close its script element", () => {
    const base = "https://isagentready.com/</script><b>$&";
    const html = scorecardHtml(base);
    const json = /id="view-config">(.*?)<\/script>/su.exec(html)?.[1] ?? "";
    expect(JSON.parse(json)).toMatchObject({
      base,
      copy: { en: { fullReport: "View the full report" }, nl: {} },
    });
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("__VIEW_CONFIG__");
  });

  it("loads nothing: each script and style is inline", () => {
    const html = scorecardHtml("https://isagentready.com");
    expect(html).not.toMatch(/<(?:link|img|iframe)\b|\bsrc=|@import|url\(/u);
    expect(html.match(/<script\b/gu)).toHaveLength(2);
  });
});
