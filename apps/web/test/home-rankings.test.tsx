/**
 * The live sections of the home page: the statistics and the top rankings. The server renders
 * the values; the skeletons are only for a client navigation.
 */
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import { HOME_TOP_COUNT } from "@isagentready/rankings-page/build";
import type { HomeView, Row } from "@isagentready/rankings-page/model";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  HomeLiveSections,
  HomeStatsSection,
  HomeTopRankings,
  settleHome,
} from "../src/slots/home-rankings.tsx";

const row = (rank: number, domain: string, score: number, slugs: ReadonlyArray<string>): Row => ({
  rank,
  domain,
  label: domain,
  score,
  grade: score >= 75 ? "A" : "C",
  methodologyVersion: "2027-01",
  categories: slugs.map((slug) => ({
    slug,
    label: `Label ${slug}`,
    score: 80,
    weight: 35,
    grade: "A",
    highlights: [],
  })),
});

const allSlugs = ["access-discovery", "readable-content", "interaction", "agent-interfaces"];

const view = (rows: ReadonlyArray<Row>, total = 5_336): HomeView => ({
  stats: { total, average: 58, green: 10, greenMinimum: 75 },
  categories: allSlugs.map((slug) => ({ slug, label: `Label ${slug}` })),
  grades: [
    { id: "high", label: "A-B", min: 75, max: 100, tone: "green" },
    { id: "mid", label: "C", min: 60, max: 74, tone: "orange" },
    { id: "low", label: "D-F", min: 0, max: 59, tone: "red" },
  ],
  rows,
});

const rows = [
  row(1, "first.example", 96, allSlugs),
  row(2, "second.example", 64, allSlugs.slice(0, 3)),
];

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);

afterEach(() => {
  activeLocale = "en";
});

describe("the home statistics", () => {
  it("renders the real values on the server, not a skeleton", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection
        locale="en"
        load={{ kind: "view", view: view(rows) }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).not.toContain("skeleton");
    expect(html).toContain("WEBSITES SCANNED");
    expect(html).toContain("5,336");
    expect(html).toContain("58/100");
    expect(html).toContain(">42<");
    expect(html).toContain("Across 4 weighted categories");
  });

  it("shows the alert of Phoenix when the data cannot load", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection
        locale="en"
        load={{ kind: "unavailable" }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).toContain("Could not load stats");
    expect(html).not.toContain("skeleton");
  });

  it("translates the labels in Dutch", () => {
    activeLocale = "nl";
    const html = renderToStaticMarkup(
      <HomeStatsSection
        locale="nl"
        load={{ kind: "view", view: view(rows) }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).not.toContain("WEBSITES SCANNED");
  });
});

describe("the home top rankings", () => {
  it("renders a link per website and the link to all rankings", () => {
    const html = renderToStaticMarkup(
      <HomeTopRankings locale="nl" load={{ kind: "view", view: view(rows) }} />,
    );
    expect(html).not.toContain("skeleton");
    expect(html).toContain('href="/nl/scan/first.example"');
    expect(html).toContain('href="/nl/scan/second.example"');
    expect(html).toContain('href="/nl/rankings"');
    expect(html).toMatch(/<ol[^>]*>/);
    // The second row has no Agent interfaces: it keeps an empty slot, so both rows have 4 columns.
    expect(html).toContain("Not applicable");
    const columns = (html.match(/flex flex-col items-center gap-0\.5/g) ?? []).length;
    expect(columns).toBe(8);
  });

  it("shows an even number of top rankings for the two-column grid", () => {
    expect(HOME_TOP_COUNT).toBe(6);
    expect(HOME_TOP_COUNT % 2).toBe(0);
  });

  it("shows the empty state of an empty database", () => {
    const html = renderToStaticMarkup(
      <HomeTopRankings locale="en" load={{ kind: "view", view: view([], 0) }} />,
    );
    expect(html).toContain("No rankings yet");
    expect(html).toContain("Be the first to scan a website and claim the top spot.");
    expect(html).not.toContain('href="/en/rankings"');
  });

  it("shows the alert of Phoenix when the data cannot load", () => {
    const html = renderToStaticMarkup(
      <HomeTopRankings locale="en" load={{ kind: "unavailable" }} />,
    );
    expect(html).toContain("Could not load rankings");
  });
});

describe("the home live sections", () => {
  it("render the values of resolved data and the skeletons of pending data", () => {
    const resolved = renderToStaticMarkup(
      <HomeLiveSections data={{ kind: "view", view: view(rows) }}>
        {(load) => <HomeTopRankings locale="en" load={load} />}
      </HomeLiveSections>,
    );
    expect(resolved).toContain("first.example");
    const pending = renderToStaticMarkup(
      <HomeLiveSections data={new Promise(() => undefined)} fallback={<p>skeleton</p>}>
        {(load) => <HomeTopRankings locale="en" load={load} />}
      </HomeLiveSections>,
    );
    expect(pending).toContain("skeleton");
    expect(pending).not.toContain("first.example");
  });
});

describe("a failed load of the home data", () => {
  it("gives the alerts, not the error page", async () => {
    await expect(settleHome(Promise.reject(new Error("offline")))).resolves.toEqual({
      kind: "unavailable",
    });
    const view = { kind: "unavailable" } as const;
    await expect(settleHome(Promise.resolve(view))).resolves.toBe(view);
  });
});
