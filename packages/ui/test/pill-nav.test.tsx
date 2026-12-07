/**
 * The `aria-current` value of the active item of a pill navigation.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { PillNav } from "../src/atoms/pill-nav.tsx";

describe("a pill navigation", () => {
  const items = [
    { id: "a", label: "A", href: "/a" },
    { id: "b", label: "B", href: "/b" },
  ];

  it("marks the active link as the current page by default", () => {
    const html = renderToStaticMarkup(<PillNav items={items} active="a" label="Sets" />);
    expect(html).toContain('aria-current="page"');
    expect((html.match(/aria-current/g) ?? []).length).toBe(1);
  });

  it("marks the current item of a set whose link leads to another page", () => {
    const html = renderToStaticMarkup(
      <PillNav items={items} active="b" activeCurrent="true" label="Sets" />,
    );
    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain('aria-current="page"');
  });
});

describe("a segmented pill navigation", () => {
  const sets = [
    { id: "ranked", label: "Ranked websites", href: "/en/rankings" },
    { id: "historical", label: "Earlier methodology, not ranked", href: "/en/rankings/historical" },
  ];

  it("wraps at every width, so no item hides outside a narrow screen", () => {
    const html = renderToStaticMarkup(
      <PillNav items={sets} active="historical" label="Sets" variant="segmented" />,
    );
    const nav = /<nav class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(nav).toContain("flex-wrap");
    expect(nav).not.toContain("flex-nowrap");
    expect(nav).not.toContain("overflow-x-auto");
    expect(html).toMatch(/href="\/en\/rankings\/historical"[^>]*aria-current="page"/);
  });

  it("looks different from the pills of a filter", () => {
    const segmented = renderToStaticMarkup(
      <PillNav items={sets} active="ranked" variant="segmented" />,
    );
    const pills = renderToStaticMarkup(<PillNav items={sets} active="ranked" />);
    expect(segmented).toContain("bg-base-100 text-base-content font-medium");
    expect(segmented).not.toContain("bg-primary text-primary-content");
    expect(pills).toContain("bg-primary text-primary-content");
  });
});
