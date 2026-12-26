import type { ReactElement } from "react";
import { CategoryRankingTable } from "../../src/features/category-ranking-table.tsx";
import {
  RankingTable,
  type RankingTableCategory,
  type RankingTableRow,
  type SortableHeader,
} from "../../src/features/ranking-table.tsx";

export default {
  title: "Next/Ranking Table",
  component: RankingTable,
  parameters: {
    docs: {
      description: {
        component:
          "The ranked websites as one dense table. Each sortable column header is a link. A phone shows the rank, the website, the score and the grade, with the category bars below them.",
      },
    },
  },
};

const header = (label: string, active: SortableHeader["active"] = null): SortableHeader => ({
  label,
  href: "#",
  active,
});

const categories = (active: string | null): ReadonlyArray<RankingTableCategory> =>
  (
    [
      ["access-discovery", "Access and discovery", "Access"],
      ["readable-content", "Readable content", "Content"],
      ["interaction", "Interaction", "Interaction"],
      ["agent-interfaces", "Agent interfaces", "Interfaces"],
    ] as const
  ).map(([slug, label, shortLabel]) => ({
    slug,
    shortLabel,
    ...header(label, slug === active ? "descending" : null),
  }));

const gradeLabels: Readonly<Record<string, string>> = {
  A: "Agent-ready",
  B: "Strong",
  C: "Developing",
  D: "Weak",
  F: "Not ready",
};

const rows: ReadonlyArray<RankingTableRow> = [
  ["northwind.example", 100, "A", "green", [100, 100, 100, 100]],
  ["acme-labs.example.com", 92, "A", "green", [94, 90, 96, null]],
  ["brightpath.example.org", 78, "B", "green", [80, 77, 70, 84]],
  ["quietfox.example.net", 61, "C", "orange", [66, 58, 55, null]],
  ["lumen-docs.example.dev", 44, "D", "orange", [40, 52, 31, 60]],
  ["a-very-long-domain-name-for-the-truncation.example", 18, "F", "red", [10, 25, 20, null]],
].map(([domain, score, grade, band, values], index) => ({
  rank: index + 1,
  domain: String(domain),
  href: "#",
  score: Number(score),
  grade: String(grade),
  gradeLabel: gradeLabels[String(grade)] ?? "",
  band: band === "green" || band === "orange" || band === "red" ? band : undefined,
  categories: Array.isArray(values)
    ? values.map((value) => (typeof value === "number" ? value : null))
    : [],
  scanned: { text: `${7 - index} Dec`, dateTime: `2026-12-0${7 - index}` },
}));

const Table = ({
  sort,
  category = null,
}: {
  readonly sort: "score" | "category";
  readonly category?: string | null;
}): ReactElement => (
  <RankingTable
    caption="Ranked websites"
    website={header("Domain")}
    score={header("Score", sort === "score" ? "descending" : null)}
    scanned={header("Scanned")}
    categories={categories(category)}
    rows={rows}
  />
);

/** The light theme and the dark theme next to each other. */
const Themes = ({ children }: { readonly children: ReactElement }): ReactElement => (
  <div className="grid gap-4">
    <div data-theme="light" className="rounded-2xl bg-base-100 p-4">
      {children}
    </div>
    <div data-theme="dark" className="rounded-2xl bg-base-100 p-4">
      {children}
    </div>
  </div>
);

export const ByScore = {
  render: (): ReactElement => (
    <Themes>
      <Table sort="score" />
    </Themes>
  ),
};

export const ByCategory = {
  render: (): ReactElement => (
    <Themes>
      <Table sort="category" category="interaction" />
    </Themes>
  ),
};

const lead: RankingTableCategory = {
  slug: "agent-interfaces",
  shortLabel: "Interfaces",
  ...header("Agent interfaces", "descending"),
};

/** The table of WebMCP Audit: the agent interfaces next to the overall score. */
export const OneCategory = {
  render: (): ReactElement => (
    <Themes>
      <CategoryRankingTable
        caption="Ranked websites"
        website={header("Domain")}
        score={header("Overall")}
        scanned={header("Scanned")}
        category={lead}
        rows={rows.map((row) => ({ ...row, categories: row.categories.slice(3) }))}
      />
    </Themes>
  ),
};
