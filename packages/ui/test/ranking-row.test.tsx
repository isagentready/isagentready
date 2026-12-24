/**
 * The categories of methodology 2027-01 in the ranking row and the score chip.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { CategoryScoreChip } from "../src/features/category-score-chip.tsx";
import { RankingRow, type RankingCategory } from "../src/features/ranking-row.tsx";
import {
  categoryBarBg,
  categoryIcon,
  headlineCategoryStyles,
  type HeadlineCategory,
} from "../src/lib/helpers.tsx";

const slugs: ReadonlyArray<HeadlineCategory> = [
  "access-discovery",
  "readable-content",
  "interaction",
  "agent-interfaces",
];

const categories = (interfaces: number | null): ReadonlyArray<RankingCategory> =>
  slugs.map((slug) => ({
    category: slug,
    label: slug,
    shortLabel: slug,
    score: slug === "agent-interfaces" ? interfaces : 80,
  }));

/** The text of the HTML between two markers. */
const between = (html: string, start: string, end: string): string =>
  html.split(start)[1]?.split(end)[0] ?? "";

describe("the categories of methodology 2027-01", () => {
  it("give each category its own icon from one table", () => {
    const icons = slugs.map((slug) => categoryIcon(slug));
    expect(new Set(icons).size).toBe(slugs.length);
    expect(categoryIcon("interaction")).toBe("ph-cursor-click-duotone");
    expect(categoryIcon("interaction")).not.toBe(categoryIcon("search"));
    // The category id of the scanner gives the same icon as the slug of the filter.
    expect(categoryIcon("agent_interfaces")).toBe(headlineCategoryStyles["agent-interfaces"].icon);
    expect(categoryBarBg("interaction")).toBe("bg-[var(--color-cat-search)]");
  });

  it("keep the icons and the colors of the earlier categories", () => {
    expect(categoryIcon("search")).toBe("ph-brackets-curly-duotone");
    expect(categoryIcon("protocols")).toBe("ph-plugs-connected-duotone");
    expect(categoryBarBg("security")).toBe("bg-[var(--color-cat-security)]");
  });

  it("show the icon of the category in the popout of a chip", () => {
    const html = renderToStaticMarkup(
      <CategoryScoreChip label="Interaction" score={70} category="interaction" />,
    );
    expect(html).toContain("ph-cursor-click-duotone");
    expect(html).not.toContain("ph-brackets-curly-duotone");
    expect(html).toContain("var(--color-cat-search)");
  });
});

describe("a ranking row with a category that does not apply", () => {
  it("keeps a slot for each category, so the rows align", () => {
    const full = renderToStaticMarkup(
      <RankingRow
        rank={1}
        domain="a.example"
        score={90}
        grade="A"
        band="green"
        categories={categories(90)}
        href="/a"
      />,
    );
    const partial = renderToStaticMarkup(
      <RankingRow
        rank={2}
        domain="b.example"
        score={60}
        grade="C"
        band="orange"
        categories={categories(null)}
        href="/b"
      />,
    );
    const slotCount = (html: string): number =>
      (html.match(/group\/chip relative flex-1|data-not-applicable/g) ?? []).length;
    expect(slotCount(full)).toBe(4);
    expect(slotCount(partial)).toBe(4);
    expect(partial).toContain("Not applicable");
    const compact = between(partial, '<div class="lg:hidden">', "</a>");
    expect((compact.match(/flex flex-col items-center gap-0\.5/g) ?? []).length).toBe(4);
    expect(compact).toContain("Not applicable");
    // Compact bars push to the bottom so wrapped and unwrapped labels keep bars aligned.
    expect((compact.match(/mt-auto w-full rounded-full/g) ?? []).length).toBe(4);
    // Rank badges and N/A values meet light-mode contrast and the row link shows a focus ring.
    expect(partial).not.toContain("text-base-content/40");
    expect(partial).not.toContain("text-base-content/50");
    expect(partial).toMatch(/<a[^>]*focus-visible:outline-2/);
  });
});
