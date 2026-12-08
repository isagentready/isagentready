// @vitest-environment happy-dom
/**
 * The dense table of the rankings: column headers that sort, one cell per category, and the
 * disclosure of a row on a phone.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  RankingTable,
  type RankingTableCategory,
  type RankingTableProps,
} from "../src/features/ranking-table.tsx";

const categories: ReadonlyArray<RankingTableCategory> = [
  { slug: "access-discovery", label: "Access and discovery", href: "/c/access", active: null },
  { slug: "readable-content", label: "Readable content", href: "/c/content", active: null },
  { slug: "interaction", label: "Interaction", href: "/c/interaction", active: "descending" },
  { slug: "agent-interfaces", label: "Agent interfaces", href: "/c/interfaces", active: null },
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
      band: "green",
      categories: [90, 92, 88, 95],
      scanned: { text: "7 Dec 2026", dateTime: "2026-12-07" },
    },
    {
      rank: 2,
      domain: "beta.example",
      href: "/en/scan/beta.example",
      score: 35,
      grade: "F",
      band: "red",
      categories: [40, 30, 20, null],
      scanned: null,
    },
  ],
};

const mount = (element: ReactElement): { container: HTMLDivElement; root: Root } => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, root };
};

const unmount = (container: HTMLDivElement, root: Root): void => {
  act(() => root.unmount());
  container.remove();
};

const button = (container: HTMLElement, domain: string): HTMLButtonElement | null =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="Category scores of ${domain}"]`);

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
    const rows = (html.split("<tbody>")[1] ?? "")
      .split("<tr")
      .slice(1)
      .filter((item) => item.startsWith(" data-ranking-row"));
    expect(rows).toHaveLength(2);
    expect((rows[1]?.match(/<td/g) ?? []).length).toBe((rows[0]?.match(/<td/g) ?? []).length);
    expect(rows[1]).toContain("Not applicable");
    expect(rows[0]).toContain('<time dateTime="2026-12-07">7 Dec 2026</time>');
    expect(html).toContain(">alpha.example</span>");
    expect(html).not.toContain("uppercase");
  });

  it("colors the grade and the score bar by the score band", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    expect(html).toContain("bg-success/12 text-success-strong");
    expect(html).toContain("bg-error/12 text-error-strong");
    expect(html).toContain('class="block h-full rounded-full bg-error" style="width:35%"');
  });

  it("opens and closes the category scores of a row", () => {
    const { container, root } = mount(<RankingTable {...props} />);
    const toggle = button(container, "beta.example");
    const details = (): Element | null =>
      container.querySelector(`#${CSS.escape(toggle?.getAttribute("aria-controls") ?? "")}`);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(details()?.getAttribute("data-ranking-details")).toBe("closed");
    expect(details()?.className).toContain("hidden");
    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(details()?.getAttribute("data-ranking-details")).toBe("open");
    expect(details()?.textContent).toContain("Agent interfaces");
    expect(details()?.textContent).toContain("Not applicable");
    expect(details()?.textContent).toContain("Scanned");
    // The other row stays closed.
    expect(container.querySelectorAll('[data-ranking-details="open"]')).toHaveLength(1);
    act(() => toggle?.click());
    expect(details()?.getAttribute("data-ranking-details")).toBe("closed");
    unmount(container, root);
  });

  it("shows the details on a phone without JavaScript and hides the toggle there", () => {
    const html = renderToStaticMarkup(<RankingTable {...props} />);
    const rows = html.match(/<tr[^>]*data-ranking-details="closed"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toContain("max-lg:[@media(scripting:none)]:table-row");
    }
    expect(html).toContain("[@media(scripting:none)]:hidden");
    // Each toggle controls a row that is in the document.
    for (const [, id] of html.matchAll(/aria-controls="([^"]+)"/g)) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("opens one row when two rows have the same link", () => {
    const { container, root } = mount(
      <RankingTable {...props} rows={props.rows.map((row) => ({ ...row, href: "#" }))} />,
    );
    act(() => button(container, "beta.example")?.click());
    expect(container.querySelectorAll('[data-ranking-details="open"]')).toHaveLength(1);
    unmount(container, root);
  });

  it("closes a row when another website takes its rank after a sort", () => {
    const { container, root } = mount(<RankingTable {...props} />);
    const expanded = (domain: string): string | null | undefined =>
      button(container, domain)?.getAttribute("aria-expanded");
    act(() => button(container, "alpha.example")?.click());
    expect(expanded("alpha.example")).toBe("true");
    expect(expanded("beta.example")).toBe("false");
    const [first, second] = props.rows;
    const sorted =
      first === undefined || second === undefined
        ? []
        : [
            { ...second, rank: 1 },
            { ...first, rank: 2 },
          ];
    act(() => root.render(<RankingTable {...props} rows={sorted} />));
    // alpha.example now has rank 2: its row starts closed, and no other row opens.
    expect(expanded("alpha.example")).toBe("false");
    expect(expanded("beta.example")).toBe("false");
    unmount(container, root);
  });

  it("gives each table its own details ids", () => {
    const html = renderToStaticMarkup(
      <>
        <RankingTable {...props} />
        <RankingTable {...props} />
      </>,
    );
    const ids = [...html.matchAll(/aria-controls="([^"]+)"/g)].map(([, id]) => id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });
});
