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
import { LatestScansCard } from "../src/pages/home/latest-scans.tsx";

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
        load={{ kind: "view", view: view(rows), loadedAt: 0 }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).not.toContain("skeleton");
    expect(html).toContain("Websites scanned");
    expect(html).toContain("5,336");
    expect(html).toMatch(/>58<\/span><span[^>]*>\/100</);
    expect(html).toContain(">42<");
    expect(html).toContain("4 categories");
    // An older API Worker sends no activity: the page then shows no invented chart or grade.
    expect(html).not.toContain("<polyline");
    expect(html).not.toContain("Grade ");
  });

  it("labels each statistic without a heading, so the outline goes from the h1 to the next h2", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection
        load={{ kind: "view", view: view(rows), loadedAt: 0 }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).toContain("Websites scanned");
    expect(html).not.toMatch(/<h[1-6]/);
  });

  it("titles the alert of a failed load with an h2, the level after the page h1", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection load={{ kind: "unavailable" }} checkpointCount={42} categoryCount={4} />,
    );
    expect(html).toMatch(/<h2[^>]*>Could not load stats<\/h2>/);
  });

  it("shows the scanned websites, the growth line and the average grade of the activity", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection
        load={{
          kind: "view",
          loadedAt: 0,
          view: {
            ...view(rows, 5_137),
            activity: {
              latest: [],
              scanned: 5_336,
              growth: [5_000, 5_100, 5_336],
              averageGrade: "D",
              distribution: [{ grade: "D", websites: 10 }],
            },
          },
        }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).toContain("5,336");
    expect(html).toContain("5,137 in the public rankings");
    expect(html).toContain("Grade D");
    expect(html).toContain('points="0.0,32.0 150.0,22.9 300.0,1.3"');
  });

  it("shows the alert of Phoenix when the data cannot load", () => {
    const html = renderToStaticMarkup(
      <HomeStatsSection load={{ kind: "unavailable" }} checkpointCount={42} categoryCount={4} />,
    );
    expect(html).toContain("Could not load stats");
    expect(html).not.toContain("skeleton");
  });

  it("translates the labels in Dutch", () => {
    activeLocale = "nl";
    const html = renderToStaticMarkup(
      <HomeStatsSection
        load={{ kind: "view", view: view(rows), loadedAt: 0 }}
        checkpointCount={42}
        categoryCount={4}
      />,
    );
    expect(html).not.toContain("Websites scanned");
  });
});

describe("the home top rankings", () => {
  it("renders a link per website and the link to all rankings", () => {
    const html = renderToStaticMarkup(
      <HomeTopRankings locale="nl" load={{ kind: "view", view: view(rows), loadedAt: 0 }} />,
    );
    expect(html).not.toContain("skeleton");
    expect(html).toContain('href="/nl/scan/first.example"');
    expect(html).toContain('href="/nl/scan/second.example"');
    expect(html).toContain('href="/nl/rankings"');
    expect(html).toMatch(/<ol[^>]*>/);
    // The second row has no Agent interfaces: it keeps an empty bar, so both cards have 4 bars.
    expect(html).toContain("Not applicable");
    for (const label of ["FIND", "READ", "ACT", "API"]) {
      expect(html.split(`>${label}<`)).toHaveLength(3);
    }
  });

  it("shows an even number of top rankings for the two-column and three-column grids", () => {
    expect(HOME_TOP_COUNT).toBe(6);
    expect(HOME_TOP_COUNT % 2).toBe(0);
    expect(HOME_TOP_COUNT % 3).toBe(0);
  });

  it("shows the empty state of an empty database", () => {
    const html = renderToStaticMarkup(
      <HomeTopRankings locale="en" load={{ kind: "view", view: view([], 0), loadedAt: 0 }} />,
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
      <HomeLiveSections data={{ kind: "view", view: view(rows), loadedAt: 0 }}>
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

/** The tone class of the score of each row, from its limits in methodology 2027-01. */
const limitTones = [
  [76, "text-score-high-text"],
  [75, "text-score-high-text"],
  [74, "text-score-mid-text"],
  [72, "text-score-mid-text"],
  [60, "text-score-mid-text"],
  [59, "text-score-low-text"],
  [45, "text-score-low-text"],
] as const;

/** The class of the element whose text is the score. */
const scoreClass = (html: string, score: number): string =>
  new RegExp(`<span class="([^"]*)">${score}</span>`, "u").exec(html)?.[1] ?? "";

describe("the colour of a score of methodology 2027-01", () => {
  it.each(limitTones)("colours a ranking row with a score of %i as %s", (score, tone) => {
    const html = renderToStaticMarkup(
      <HomeTopRankings
        locale="en"
        load={{ kind: "view", view: view([row(1, "one.example", score, allSlugs)]), loadedAt: 0 }}
      />,
    );
    expect(scoreClass(html, score).split(" ")).toContain(tone);
  });

  it.each(limitTones)("colours a latest scan with a score of %i as %s", (score, tone) => {
    const html = renderToStaticMarkup(
      <LatestScansCard
        locale="en"
        load={{
          kind: "view",
          loadedAt: 0,
          view: {
            ...view([]),
            activity: {
              latest: [
                {
                  domain: "one.example",
                  label: "one.example",
                  completedAt: 0,
                  result: { score, grade: "C" },
                },
              ],
              scanned: 1,
              growth: [1],
              averageGrade: "C",
              distribution: [],
            },
          },
        }}
      />,
    );
    expect(scoreClass(html, score).split(" ")).toContain(tone);
  });
});
