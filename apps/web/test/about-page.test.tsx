/** Facts that the about page and the footer show as fixed text. The source of each fact is elsewhere. */
import { m } from "@isagentready/i18n";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { categoryWeights } from "../src/pages/about-sections.tsx";

describe("the facts of the about page and the footer", () => {
  it("draws the weight bar with the category weights of the methodology", () => {
    expect(categoryWeights.map(([, weight]) => weight)).toEqual(
      version202701.categories.map((category) => category.weight),
    );
  });

  it("names the prices of the default audit plans in the footer link", () => {
    const settings = readFileSync(
      path.join(import.meta.dirname, "../../../packages/site-audits/src/Settings.ts"),
      "utf8",
    );
    const prices = [...settings.matchAll(/amountCents: (\d+), currency: "eur"/g)].map(
      (match) => `€${Number(match[1]) / 100}`,
    );
    expect(prices).toHaveLength(2);
    expect(m.web_site_audits_39_or_99_ca291e13({}, { locale: "en" })).toBe(
      `Site audits, ${prices.join(" or ")}`,
    );
  });
});
