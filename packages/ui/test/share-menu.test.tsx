// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { CategoryTiles, type CategoryTile } from "../src/features/score-composition.tsx";
import { ShareMenu } from "../src/features/share-buttons.tsx";

describe("ShareMenu", () => {
  it("closes on a click outside the menu and on Escape, and keeps a click inside open", () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const outside = document.createElement("button");
    document.body.appendChild(container);
    document.body.appendChild(outside);
    const root = createRoot(container);
    act(() =>
      root.render(<ShareMenu label="Share" url="https://example.com/a" title="example.com" />),
    );
    const menu = container.querySelector<HTMLDetailsElement>("[data-share-menu]");
    if (menu === null) return expect.unreachable("expected the menu");
    expect(menu.querySelectorAll('a[href*="linkedin.com"]')).toHaveLength(1);

    act(() => {
      menu.open = true;
    });
    act(() => {
      menu.querySelector("a")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(menu.open).toBe(true);
    act(() => {
      outside.click();
    });
    expect(menu.open).toBe(false);

    act(() => {
      menu.open = true;
    });
    menu.querySelector("a")?.focus();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(menu.querySelector("summary"));

    // Escape with the focus outside the menu leaves the focus where it is.
    act(() => {
      menu.open = true;
    });
    outside.focus();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.activeElement).toBe(outside);
    expect(menu.open).toBe(false);

    act(() => root.unmount());
    container.remove();
    outside.remove();
  });
});

describe("CategoryTiles", () => {
  it("lets the caller move to a tile target itself, and keeps the link otherwise", () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const selected: Array<string> = [];
    const tile = (id: string): CategoryTile => ({
      id,
      label: id,
      tone: "discovery",
      points: null,
      stateText: "Unavailable",
      href: `#cat-${id}`,
      accessibleLabel: `${id}: unavailable`,
      step: "Find",
      summary: "The scanner could not measure enough.",
    });
    act(() =>
      root.render(
        <CategoryTiles
          label="Category scores"
          tiles={[tile("a"), tile("b")]}
          onFollow={(href) => {
            selected.push(href);
            return href === "#cat-a";
          }}
        />,
      ),
    );
    const click = (id: string): boolean => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      act(() => {
        container.querySelector(`[data-category-tile="${id}"]`)?.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(click("a")).toBe(true);
    expect(click("b")).toBe(false);
    // A modified click (a new tab) stays with the browser.
    const modified = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
    act(() => {
      container.querySelector('[data-category-tile="a"]')?.dispatchEvent(modified);
    });
    expect(modified.defaultPrevented).toBe(false);
    expect(selected).toEqual(["#cat-a", "#cat-b"]);
    expect(container.textContent).toContain("Unavailable");
    act(() => root.unmount());
    container.remove();
  });
});
