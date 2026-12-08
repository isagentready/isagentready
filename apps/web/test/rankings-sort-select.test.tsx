// @vitest-environment happy-dom
/**
 * The sort select of the rendered rankings page. A change of the select navigates on the client.
 * A sort change removes the category of the view, as the column headers do (issue 288).
 */
import { type Locale, overwriteGetLocale } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import { defaultShellConfig } from "../src/shell/context.ts";

const locale: Locale = "en";
overwriteGetLocale(() => locale);

const headline = [
  { slug: "access-discovery", label: "Access and discovery" },
  { slug: "readable-content", label: "Readable content" },
  { slug: "interaction", label: "Interaction" },
  { slug: "agent-interfaces", label: "Agent interfaces" },
];

const view = (params: Partial<RankingsView["params"]>): RankingsView => ({
  industry: null,
  params: { page: 2, sort: "score_desc", category: null, grade: null, search: "", ...params },
  defaultCategory: null,
  categories: headline,
  grades: [{ id: "high", label: "A-B", min: 70, max: 100, tone: "green" }],
  industries: [],
  stats: { total: 60, average: 50, green: 3, greenMinimum: 70 },
  total: 60,
  pages: 3,
  rows: [
    {
      rank: 26,
      domain: "first.example",
      label: "first.example",
      score: 80,
      grade: "A",
      methodologyVersion: "2027-01",
      categories: [],
    },
  ],
  topList: null,
});

describe("the sort select of the rankings page", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** Renders the page at a URL, changes a select and gives the URL of the navigation. */
  const choose = async (
    start: string,
    shown: RankingsView,
    id: string,
    value: string,
  ): Promise<string> => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: [start] }),
    });
    act(() => {
      root.render(
        <RouterContextProvider router={router}>
          <RankingsRouteView
            context={{ locale, shell: defaultShellConfig }}
            loaded={{ kind: "view", view: shown }}
          />
        </RouterContextProvider>,
      );
    });
    const element = document.getElementById(id);
    const select = element instanceof HTMLSelectElement ? element : null;
    expect(select).not.toBeNull();
    await act(async () => {
      if (select !== null) {
        select.value = value;
        // The select has an option for the value, so the change is one that a visitor can make.
        expect(select.value).toBe(value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return router.history.location.href;
  };

  it("removes the category and goes to page 1 when the visitor chooses another sort", async () => {
    const href = await choose(
      "/en/rankings?category=interaction&page=2",
      view({ category: "interaction" }),
      "rankings-sort",
      "domain",
    );
    expect(href).toBe("/en/rankings?sort=domain");
  });

  it("removes the category when the visitor chooses the same sort without the category", async () => {
    // Review finding: a handler that kept the category when the sort stayed the same passed the
    // test above, because that test changes the sort too.
    const href = await choose(
      "/en/rankings?category=interaction&page=2",
      view({ category: "interaction" }),
      "rankings-sort",
      "score_desc",
    );
    expect(href).toBe("/en/rankings");
  });

  it("keeps the category order when the visitor changes another select", async () => {
    const href = await choose(
      "/en/rankings?category=interaction&page=2&sort=domain",
      view({ category: "interaction", sort: "domain" }),
      "grade-filter",
      "high",
    );
    expect(href).toBe("/en/rankings?category=interaction&grade=high&sort=domain");
  });

  it("applies a sort on a view without a category", async () => {
    const href = await choose("/en/rankings?page=2", view({}), "rankings-sort", "newest");
    expect(href).toBe("/en/rankings?sort=newest");
  });
});
