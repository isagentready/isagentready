import { describe, expect, it } from "vite-plus/test";
import { translate } from "@isagentready/i18n/dynamic";
import { messageId } from "@isagentready/i18n/message-id";
import { categoryOptions } from "@isagentready/rankings-page/build";
import type { HomeView, RankingsView } from "@isagentready/rankings-page/model";
import { allIndustries, categoryLabel } from "@isagentready/scanner/taxonomy";
import { localizeHomeView, localizeView } from "../src/server/rankings-request.ts";

const legacyCategoryLabels = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
].flatMap((id) => {
  const label = categoryLabel(id);
  return label === null ? [] : [label];
});

const allIndustryOptions = allIndustries().map(([slug, label]) => ({ slug, label, websites: 1 }));
const allCategoryOptions = [
  ...categoryOptions(),
  ...legacyCategoryLabels.map((label, index) => ({ slug: `legacy-${index}`, label })),
];

const sampleRows: RankingsView["rows"] = [
  {
    rank: 1,
    domain: "example.com",
    label: "example.com",
    score: 88,
    grade: "B",
    methodologyVersion: "2027-01",
    industry: allIndustryOptions[0]?.label ?? null,
    categories: allCategoryOptions.map((category) => ({
      slug: category.slug,
      label: category.label,
      score: 88,
      weight: 25,
      grade: "B",
      highlights: [],
    })),
  },
];

const sampleView: RankingsView = {
  industry: allIndustryOptions[0] ?? null,
  params: { search: "", category: null, grade: null, sort: "score_desc", page: 1 },
  defaultCategory: null,
  categories: allCategoryOptions,
  grades: [],
  industries: allIndustryOptions,
  stats: { total: 1, average: 88, green: 1, greenMinimum: 75 },
  total: 1,
  pages: 1,
  rows: sampleRows,
  topList: null,
};

const expectedIndustry = (label: string, locale: "en" | "nl"): string =>
  translate(messageId("default", label), {}, locale) ?? label;

const expectedCategory = (label: string, locale: "en" | "nl"): string =>
  translate(messageId("scanner", label), {}, locale) ?? expectedIndustry(label, locale);

describe("rankings-request static i18n lookup", () => {
  it.each(["en", "nl"] as const)(
    "matches dynamic Gettext translation for every industry in %s",
    (locale) => {
      const localized = localizeView(sampleView, locale);
      const bySlug = new Map(localized.industries.map((item) => [item.slug, item.label]));
      for (const industry of allIndustryOptions) {
        expect(bySlug.get(industry.slug), industry.label).toBe(
          expectedIndustry(industry.label, locale),
        );
      }
    },
  );

  it.each(["en", "nl"] as const)(
    "matches dynamic Gettext translation for every category in %s and preserves unknown labels",
    (locale) => {
      const localized = localizeView(sampleView, locale);
      const bySlug = new Map(localized.categories.map((item) => [item.slug, item.label]));
      for (const category of allCategoryOptions) {
        expect(bySlug.get(category.slug), category.label).toBe(
          expectedCategory(category.label, locale),
        );
      }

      const home: HomeView = {
        stats: { total: 1, average: 88, green: 1, greenMinimum: 75 },
        categories: [{ slug: "unknown", label: "A-B" }, ...categoryOptions()],
        grades: [],
        rows: sampleRows,
      };
      expect(localizeHomeView(home, locale).categories[0]?.label).toBe("A-B");
    },
  );
});
