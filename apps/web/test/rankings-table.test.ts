/**
 * The column headers of the rankings table replace the sort select and the category pills. Each
 * header links to the same URL as the control it replaces, so each link of today keeps its
 * result set.
 */
import { m, overwriteGetLocale } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { describe, expect, it } from "vite-plus/test";
import { formFilter, scannedDate, tableHeaders, tableRows } from "../src/pages/rankings-table.ts";

const headline = [
  { slug: "access-discovery", label: "Access and discovery" },
  { slug: "readable-content", label: "Readable content" },
  { slug: "interaction", label: "Interaction" },
  { slug: "agent-interfaces", label: "Agent interfaces" },
];

const view = (fields: Partial<RankingsView> = {}): RankingsView => ({
  industry: null,
  params: { page: 3, sort: "score_desc", category: null, grade: null, search: "" },
  defaultCategory: null,
  categories: headline,
  grades: [
    { id: "high", label: "A-B", min: 75, max: 100, tone: "green" },
    { id: "low", label: "D-F", min: 0, max: 39, tone: "red" },
  ],
  industries: [],
  stats: { total: 100, average: 60, green: 40, greenMinimum: 75 },
  total: 100,
  pages: 4,
  rows: [],
  topList: null,
  ...fields,
});

describe("tableHeaders", () => {
  it("links each sort of the old sort select and each category of the old pills, on page 1", () => {
    const headers = tableHeaders("en", view());
    expect(headers.score).toMatchObject({
      href: "/en/rankings?sort=score_asc",
      active: "descending",
    });
    expect(headers.website).toMatchObject({ href: "/en/rankings?sort=domain", active: null });
    expect(headers.scanned).toMatchObject({ href: "/en/rankings?sort=newest", active: null });
    expect(headers.categories.map((header) => header.href)).toEqual([
      "/en/rankings?category=access-discovery",
      "/en/rankings?category=readable-content",
      "/en/rankings?category=interaction",
      "/en/rankings?category=agent-interfaces",
    ]);
    expect(headers.categories.every((header) => header.active === null)).toBe(true);
  });

  it.each(["en", "nl"] as const)(
    "shows each short category name as a part of its full name in %s (WCAG 2.5.3)",
    (locale) => {
      overwriteGetLocale(() => locale);
      const full = [
        m.web_access_and_discovery_d295a9ee(),
        m.web_readable_content_6d4d8afe(),
        m.web_interaction_26d58a69(),
        m.web_agent_interfaces_dc97bf10(),
      ];
      const short = tableHeaders(locale, view()).categories.map((header) => header.shortLabel);
      overwriteGetLocale(() => "en");
      expect(short).toHaveLength(full.length);
      for (const [index, text] of short.entries()) {
        expect(full[index]?.toLowerCase()).toContain(text.toLowerCase());
      }
    },
  );

  it("keeps the industry, the search and the grade in each link", () => {
    const headers = tableHeaders(
      "nl",
      view({
        industry: { slug: "finance", label: "Financiën" },
        params: { page: 2, sort: "score_desc", category: null, grade: "high", search: "bank" },
      }),
    );
    expect(headers.website.href).toBe("/nl/rankings/finance?grade=high&search=bank&sort=domain");
    expect(headers.categories[0]?.href).toBe(
      "/nl/rankings/finance?category=access-discovery&grade=high&search=bank",
    );
  });

  it("turns the score order around and marks the active sort", () => {
    const ascending = tableHeaders("en", view({ params: { ...view().params, sort: "score_asc" } }));
    expect(ascending.score).toMatchObject({ href: "/en/rankings", active: "ascending" });
    const byDomain = tableHeaders("en", view({ params: { ...view().params, sort: "domain" } }));
    expect(byDomain.website.active).toBe("ascending");
    expect(byDomain.score).toMatchObject({ href: "/en/rankings", active: null });
    const newest = tableHeaders("en", view({ params: { ...view().params, sort: "newest" } }));
    expect(newest.scanned.active).toBe("descending");
  });

  it("marks the category of a category view and clears it for another sort", () => {
    const headers = tableHeaders(
      "en",
      view({ params: { ...view().params, category: "interaction" } }),
    );
    expect(headers.categories.map((header) => header.active)).toEqual([
      null,
      null,
      "descending",
      null,
    ]);
    // The query orders by the category, so no other column is active.
    expect(headers.score).toMatchObject({ href: "/en/rankings", active: null });
    expect(headers.website.href).toBe("/en/rankings?sort=domain");
  });

  it("leaves the default category of webmcpaudit.com with category=all for another sort", () => {
    const headers = tableHeaders(
      "en",
      view({
        defaultCategory: "agent-interfaces",
        params: { ...view().params, category: "agent-interfaces" },
      }),
    );
    expect(headers.categories[3]).toMatchObject({ href: "/en/rankings", active: "descending" });
    expect(headers.score.href).toBe("/en/rankings?category=all");
    expect(headers.website.href).toBe("/en/rankings?category=all&sort=domain");
  });

  it("leaves out a category that is not a headline category", () => {
    const headers = tableHeaders(
      "en",
      view({ categories: [...headline, { slug: "security", label: "Security" }] }),
    );
    expect(headers.categories.map((header) => header.slug)).toEqual(
      headline.map((category) => category.slug),
    );
  });
});

describe("tableRows", () => {
  it("gives a value or null for each category column, the band and the report link", () => {
    const data = view({
      rows: [
        {
          rank: 51,
          domain: "a b.example",
          label: "a b.example",
          score: 30,
          grade: "F",
          methodologyVersion: "2027-01",
          completedAt: Date.UTC(2026, 11, 7, 23, 30),
          categories: [
            {
              slug: "interaction",
              label: "Interaction",
              score: 44,
              weight: 15,
              grade: "D",
              highlights: [],
            },
          ],
        },
      ],
    });
    const headers = tableHeaders("en", data);
    const [row] = tableRows("en", data, headers.categories);
    expect(row).toMatchObject({
      rank: 51,
      domain: "a b.example",
      href: "/en/scan/a%20b.example",
      band: "red",
      categories: [null, null, 44, null],
      scanned: { text: "7 Dec", dateTime: "2026-12-07" },
    });
  });
});

describe("scannedDate", () => {
  it("formats the date in UTC for each locale", () => {
    // 23:30 UTC is already the next day east of UTC. The page shows the UTC day on the server and
    // in the browser, so the hydration matches.
    const at = Date.UTC(2026, 11, 7, 23, 30);
    expect(scannedDate("en", at)).toEqual({ text: "7 Dec", dateTime: "2026-12-07" });
    expect(scannedDate("nl", at)).toEqual({ text: "7 dec", dateTime: "2026-12-07" });
  });

  it("gives the same month names on each runtime", () => {
    // The ICU data of workerd writes "Sept" for en-GB; a browser can write "Sep".
    const september = Date.UTC(2026, 8, 7);
    expect(scannedDate("en", september)?.text).toBe("7 Sep");
    expect(scannedDate("nl", Date.UTC(2026, 2, 1))?.text).toBe("1 mrt");
  });

  it("is null without a time or for a time that is not a date", () => {
    expect(scannedDate("en", null)).toBeNull();
    expect(scannedDate("en", undefined)).toBeNull();
    expect(scannedDate("en", Number.NaN)).toBeNull();
  });
});

describe("formFilter", () => {
  const params = {
    page: 3,
    sort: "score_desc",
    category: "interaction",
    grade: null,
    search: "",
  } as const;

  it("removes the category when the sort changes, as the column headers do", () => {
    expect(
      formFilter(params, {
        search: "",
        grade: null,
        sort: { sort: "domain", category: false },
      }),
    ).toEqual({
      page: 1,
      sort: "domain",
      category: null,
      grade: null,
      search: "",
    });
  });

  it("keeps the category for a search or a grade with the category order", () => {
    expect(
      formFilter(params, {
        search: "bank",
        grade: "high",
        sort: { sort: "score_desc", category: true },
      }),
    ).toEqual({
      page: 1,
      sort: "score_desc",
      category: "interaction",
      grade: "high",
      search: "bank",
    });
  });
});
