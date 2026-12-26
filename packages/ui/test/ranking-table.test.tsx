/**
 * The dense table of the rankings: column headers that sort, one cell per category, and the
 * labels of the values for a phone, which shows no column headers.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  RankingTable,
  type RankingTableCategory,
  type RankingTableProps,
} from "../src/features/ranking-table.tsx";

const categories: ReadonlyArray<RankingTableCategory> = [
  {
    slug: "access-discovery",
    label: "Access and discovery",
    shortLabel: "Access",
    href: "/c/access",
    active: null,
  },
  {
    slug: "readable-content",
    label: "Readable content",
    shortLabel: "Content",
    href: "/c/content",
    active: null,
  },
  {
    slug: "interaction",
    label: "Interaction",
    shortLabel: "Interaction",
    href: "/c/interaction",
    active: "descending",
  },
  {
    slug: "agent-interfaces",
    label: "Agent interfaces",
    shortLabel: "Interfaces",
    href: "/c/interfaces",
    active: null,
  },
];

const props: RankingTableProps = {
  caption: "Ranked websites",
  website: { label: "Website", href: "/s/domain", active: null },
  score: { label: "Score", href: "/s/score", active: null },
  scanned: { label: "Scanned", href: "/s/newest", active: null },
  categories,
  rows: [
    {
      rank: 1,
      domain: "alpha.example",
      href: "/en/scan/alpha.example",
      score: 91,
      grade: "A",
      gradeLabel: "Agent-ready",
      band: "green",
      categories: [90, 92, 88, 95],
      scanned: { text: "7 Dec", dateTime: "2026-12-07" },
    },
    {
      rank: 2,
      domain: "beta.example",
      href: "/en/scan/beta.example",
      score: 35,
      grade: "F",
      gradeLabel: "Not ready",
      band: "red",
      categories: [40, 30, 20, null],
      scanned: null,
    },
  ],
};

describe("RankingTable", () => {
  it("is a table with a caption, column headers with a scope and one sorted column", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    expect(html).toContain('<caption class="sr-only">Ranked websites</caption>');
    expect((html.match(/<th scope="col"/g) ?? []).length).toBe(4 + categories.length + 1);
    expect(html.match(/aria-sort="[a-z]+"/g)).toEqual(['aria-sort="descending"']);
    const sorted = html.split('aria-sort="descending"')[1]?.split("</th>")[0] ?? "";
    expect(sorted).toContain('href="/c/interaction"');
    expect(sorted).toContain("ph-caret-down-bold");
  });

  it("links each sortable header and each website", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    for (const href of ["/s/domain", "/s/score", "/s/newest", "/c/access", "/c/interfaces"]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('href="/en/scan/alpha.example"');
  });

  it("keeps a cell for each category, shows a missing one as not applicable, and keeps domains as text", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    const rows = (html.split("<tbody")[1] ?? "")
      .split("<tr")
      .slice(1)
      .filter((item) => item.startsWith(" data-ranking-row"));
    expect(rows).toHaveLength(2);
    expect((rows[1]?.match(/<td/g) ?? []).length).toBe((rows[0]?.match(/<td/g) ?? []).length);
    expect(rows[1]).toContain("Not applicable");
    expect(rows[0]).toContain('<time dateTime="2026-12-07">7 Dec</time>');
    // The visible text of a domain keeps its case.
    const domain =
      /<span data-ranking-domain="" class="([^"]*)">alpha\.example<\/span>/.exec(html)?.[1] ??
      "uppercase";
    expect(domain.split(" ")).toContain("truncate");
    expect(domain).not.toContain("uppercase");
  });

  it("shows the short name of a category and gives the full name to assistive technology", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    const head = html.split("<thead")[1]?.split("</thead>")[0] ?? "";
    expect(head).toContain("<span>Content</span>");
    expect(head).toMatch(/href="\/c\/content" aria-label="Readable content"/);
    expect(head).toMatch(/href="\/c\/interaction" class=/);
  });

  it("colors and names the grade", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    expect(html).toContain("border-score-high bg-score-high ");
    expect(html).toContain("border-score-low bg-score-low ");
    expect(html).toContain("Agent-ready</span>");
    expect(html).toContain("Not ready</span>");
  });

  it("uses the tone of the score band for a grade without its own tone", () => {
    const html = renderToStaticMarkup(
      <RankingTable {...props} rows={props.rows.map((row) => ({ ...row, grade: "?" }))} />,
    );
    expect(html).toContain("border-score-high bg-score-high-tint");
    expect(html).toContain("border-score-low bg-score-low-tint");
  });

  it("names each category value of a row, because a phone shows no column headers", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    const row = (html.split("data-ranking-row")[2] ?? "").replaceAll(/<[^>]+>/g, "");
    expect(row).toContain("Access and discovery: 40");
    expect(row).toContain("Agent interfaces: N/ANot applicable");
    expect(html).toContain('<thead class="hidden ');
  });

  it("shows the footer after the table", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} footer="Page 1" />);
    expect(html.split("</table>")[1]).toContain("Page 1");
  });
});
