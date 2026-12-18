/**
 * The default category of webmcpaudit.com in the rankings filter form: the sort select shows the
 * order of the list, a form without JavaScript applies a sort, and an empty search in a category
 * gives a way out of the category that keeps the search (issue 286).
 */
import { type Locale, overwriteGetLocale } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  isRedirect,
  RouterContextProvider,
} from "@tanstack/react-router";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import { rankingsLoader } from "../src/pages/rankings-route.ts";
import {
  parseSortChoice,
  sameFilters,
  sortChoice,
  sortChoiceValue,
} from "../src/pages/rankings-sort.ts";
import { formFilter } from "../src/pages/rankings-table.ts";
import { shellConfig } from "../src/shell/config.ts";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);

const webmcp: ShellConfig = shellConfig({}, "webmcpaudit");

const headline = [
  { slug: "access-discovery", label: "Access and discovery" },
  { slug: "readable-content", label: "Readable content" },
  { slug: "interaction", label: "Interaction" },
  { slug: "agent-interfaces", label: "Agent interfaces" },
];

const row = {
  rank: 1,
  domain: "first.example",
  label: "first.example",
  score: 80,
  grade: "A",
  methodologyVersion: "2027-01",
  categories: [],
};

const view = (fields: Partial<RankingsView> = {}): RankingsView => ({
  industry: null,
  params: { page: 1, sort: "score_desc", category: "agent-interfaces", grade: null, search: "" },
  defaultCategory: "agent-interfaces",
  categories: headline,
  grades: [{ id: "high", label: "A-B", min: 70, max: 100, tone: "green" }],
  industries: [],
  stats: { total: 10, average: 50, green: 3, greenMinimum: 70 },
  total: 1,
  pages: 1,
  rows: [row],
  topList: { total: 10, domains: [] },
  ...fields,
});

const render = (
  shell: ShellConfig,
  fields: Partial<RankingsView>,
  locale: Locale = "en",
): string => {
  activeLocale = locale;
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [`/${locale}/rankings`] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <RankingsRouteView
        context={{ locale, shell }}
        loaded={{ kind: "view", view: view(fields) }}
      />
    </RouterContextProvider>,
  );
};

/** The options of the sort select, with the selected one marked. */
const sortSelect = (html: string): string =>
  html.split('id="rankings-sort"')[1]?.split("</select>")[0] ?? "";

/** The results region: from its start to the industry directory after it. */
const results = (html: string): string =>
  html
    .split('id="rankings-results"')[1]
    ?.split("<footer")[0]
    ?.split('aria-labelledby="industries-title"')[0] ?? "";

type Node = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

/** The elements of a tree with a tag name, in document order. */
const elementsNamed = (nodes: ReadonlyArray<Node>, tagName: string): ReadonlyArray<Element> =>
  nodes.flatMap((node) => [
    ...("tagName" in node && node.tagName === tagName ? [node] : []),
    ...("childNodes" in node ? elementsNamed(node.childNodes, tagName) : []),
  ]);

/** The text of all descendants of a node. */
const textOf = (node: Node): string =>
  node.nodeName === "#text" && "value" in node
    ? node.value
    : "childNodes" in node
      ? node.childNodes.map(textOf).join("")
      : "";

/**
 * The parsed fragment. A browser without scripts parses the content of a
 * `noscript` element as elements, so the parser does the same.
 */
const parse = (html: string): ReadonlyArray<Node> =>
  parseFragment(html, { scriptingEnabled: false }).childNodes;

/** The links of a part of the page: the href and the visible text of each. */
const links = (html: string): ReadonlyArray<readonly [string, string]> =>
  elementsNamed(parse(html), "a").map((anchor) => [
    anchor.attrs.find((attribute) => attribute.name === "href")?.value ?? "",
    textOf(anchor).trim(),
  ]);

/** The opening tag of the element with an id. */
const tagOf = (html: string, id: string): string =>
  new RegExp(`<[a-z]+[^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? "";

const redirectHref = async (
  shell: ShellConfig,
  raw: Readonly<Record<string, string>>,
): Promise<string | null> => {
  const result = await rankingsLoader({
    locale: "en",
    industry: null,
    context: { locale: "en", shell },
    raw,
  });
  return isRedirect(result) ? (result.options.href ?? null) : null;
};

describe("the sort choice of the filter form", () => {
  it("is the category order on a category view and the sort on another view", () => {
    expect(sortChoiceValue(sortChoice(view().params))).toBe("category:score_desc");
    expect(sortChoiceValue(sortChoice({ ...view().params, sort: "domain" }))).toBe(
      "category:domain",
    );
    expect(sortChoiceValue(sortChoice({ ...view().params, category: null, sort: "newest" }))).toBe(
      "newest",
    );
  });

  it("reads a sort and the category order, and nothing else", () => {
    expect(parseSortChoice("domain")).toEqual({ sort: "domain", category: false });
    expect(parseSortChoice("category:domain")).toEqual({ sort: "domain", category: true });
    expect(parseSortChoice("category")).toBeNull();
    expect(parseSortChoice("category:agent-interfaces")).toBeNull();
    expect(parseSortChoice("")).toBeNull();
    expect(parseSortChoice("agent-interfaces")).toBeNull();
  });

  it("sees a change of the category as a change of the list", () => {
    // Review finding: a visitor who chose "Highest score" before the hydration got no new list,
    // because the check before the hydration did not compare the category.
    const params = view().params;
    expect(
      sameFilters(
        { industry: null, params },
        { industry: null, params: { ...params, category: null } },
      ),
    ).toBe(false);
    expect(sameFilters({ industry: null, params }, { industry: null, params })).toBe(true);
  });

  it("keeps the category for the category order and removes it for a sort", () => {
    const params = view().params;
    expect(
      formFilter(
        { ...params, sort: "domain" },
        { search: "bank", grade: null, sort: { sort: "domain", category: true } },
      ),
    ).toEqual({ ...params, sort: "domain", search: "bank" });
    // The view orders by the category and shows "score_desc" as its sort. Before, the select
    // showed "Highest score", and a choice of that value changed nothing.
    expect(
      formFilter(params, {
        search: "",
        grade: null,
        sort: { sort: "score_desc", category: false },
      }),
    ).toEqual({
      ...params,
      category: null,
    });
  });
});

describe("the sort select on a category view", () => {
  it("shows the default category of webmcpaudit.com as the active order", () => {
    const select = sortSelect(render(webmcp, {}));
    expect(select).toMatch(
      /<option value="category:score_desc" selected="">Agent interfaces<\/option>/,
    );
    expect(select).toMatch(/<option value="score_desc">Highest score<\/option>/);
  });

  it("shows the category in Dutch", () => {
    const select = sortSelect(
      render(
        webmcp,
        { categories: [{ slug: "agent-interfaces", label: "Agentinterfaces" }] },
        "nl",
      ),
    );
    expect(select).toMatch(
      /<option value="category:score_desc" selected="">Agentinterfaces<\/option>/,
    );
  });

  it("keeps the sort of a category view in the value of the category order", () => {
    const select = sortSelect(render(webmcp, { params: { ...view().params, sort: "domain" } }));
    expect(select).toMatch(
      /<option value="category:domain" selected="">Agent interfaces<\/option>/,
    );
  });

  it("shows only the sorts on a view without a category", () => {
    const select = sortSelect(
      render(defaultShellConfig, {
        defaultCategory: null,
        params: { ...view().params, category: null, sort: "newest" },
      }),
    );
    expect(select).not.toContain('value="category:');
    expect(select).toMatch(/<option value="newest" selected="">/);
  });
});

describe("the filter form without JavaScript", () => {
  it("applies a sort on webmcpaudit.com and leaves the default category", async () => {
    // Before, the redirect kept the default category, which orders the list before the sort.
    expect(await redirectHref(webmcp, { industry: "all", sort: "domain" })).toBe(
      "/en/rankings?category=all&sort=domain",
    );
  });

  it("removes a category of the hidden field for a sort", async () => {
    expect(
      await redirectHref(defaultShellConfig, {
        industry: "all",
        category: "interaction",
        sort: "newest",
        search: "bank",
      }),
    ).toBe("/en/rankings?search=bank&sort=newest");
  });

  it("keeps the category for the category order", async () => {
    expect(
      await redirectHref(webmcp, { industry: "all", sort: "category:score_desc", search: "bank" }),
    ).toBe("/en/rankings?search=bank");
    expect(
      await redirectHref(defaultShellConfig, {
        industry: "news",
        category: "interaction",
        sort: "category:score_desc",
      }),
    ).toBe("/en/rankings/news?category=interaction");
  });

  it("keeps the sort of a category view for a search", async () => {
    // Review finding: the redirect lost `sort=domain`, so the list was no longer A-Z after the
    // visitor removed the category.
    expect(
      await redirectHref(defaultShellConfig, {
        industry: "news",
        category: "interaction",
        sort: "category:domain",
        search: "bank",
      }),
    ).toBe("/en/rankings/news?category=interaction&search=bank&sort=domain");
  });

  it("keeps the category of a request without a sort", async () => {
    expect(
      await redirectHref(defaultShellConfig, { industry: "news", category: "interaction" }),
    ).toBe("/en/rankings/news?category=interaction");
  });

  it("shows the selects and no category button on a narrow screen", () => {
    const html = render(defaultShellConfig, {});
    expect(tagOf(html, "rankings-filters-toggle")).toContain("[@media(scripting:none)]:hidden");
    for (const id of ["industry-filter", "grade-filter", "rankings-sort"]) {
      const label = html.split(`id="${id}"`)[0]?.split("<label").at(-1) ?? "hidden";
      expect(label.split(">")[0]).not.toContain("hidden");
    }
  });

  it("shows the category pills on a narrow screen without JavaScript", () => {
    // Issue 332: without JavaScript a phone showed no category control. The button and the pills
    // were hidden, and the table hides its category headers below 1024 px.
    const pillsWrapper = (html: string): string =>
      /<div[^>]*\sclass="([^"]*)"><nav[^>]*id="category-filter"/.exec(html)?.[1] ?? "";
    const withTable = pillsWrapper(render(defaultShellConfig, {}));
    expect(withTable.split(" ")).toContain("max-lg:hidden");
    expect(withTable.split(" ")).toContain("lg:hidden");
    expect(withTable.split(" ")).toContain("max-lg:[@media(scripting:none)]:!block");
    expect(withTable.split(" ")).not.toContain("lg:block");
    const withoutTable = pillsWrapper(render(defaultShellConfig, { rows: [], total: 0 }));
    expect(withoutTable.split(" ")).toContain("lg:block");
    expect(withoutTable.split(" ")).toContain("max-lg:[@media(scripting:none)]:!block");
  });

  it("names the submit button Zoeken on the Dutch page", () => {
    // Public issue 26: the button shared the message of the category label and read
    // "Zoeksignalen" ("search signals").
    const submit = (html: string): string => {
      const noscript = elementsNamed(parse(html), "noscript")[0];
      const button = noscript === undefined ? undefined : elementsNamed([noscript], "button")[0];
      return button === undefined ? "" : textOf(button);
    };
    expect(submit(render(defaultShellConfig, {}, "nl"))).toBe("Zoeken");
    expect(submit(render(defaultShellConfig, {}, "en"))).toBe("Search");
  });
});

describe("the category button on a narrow screen", () => {
  it("names the category pills in aria-controls", () => {
    const html = render(defaultShellConfig, {});
    expect(tagOf(html, "rankings-filters-toggle")).toContain(
      'aria-controls="rankings-category-controls"',
    );
    expect(html).toMatch(/id="rankings-category-controls"[^>]*><nav[^>]*id="category-filter"/);
  });

  it("is absent on webmcpaudit.com, which shows no category pills", () => {
    const html = render(webmcp, {});
    expect(html).not.toContain("rankings-filters-toggle");
    expect(html).not.toContain("rankings-category-controls");
    expect(tagOf(html, "rankings-sort")).not.toBe("");
  });
});

describe("the empty state of a search in a category", () => {
  const empty: Partial<RankingsView> = {
    params: { ...view().params, search: "none" },
    total: 0,
    pages: 0,
    rows: [],
  };

  it("removes only the category on webmcpaudit.com, which shows no category pills", () => {
    const html = render(webmcp, empty);
    expect(html).not.toContain('id="category-filter"');
    const state = results(html);
    expect(state).toContain("No websites match these filters");
    expect(links(state)).toEqual([
      ["/en/rankings?category=all&search=none", "Show all categories"],
      ["/en/rankings?category=all", "Show all websites"],
    ]);
  });

  it("keeps the grade when it removes a category on isagentready.com", () => {
    const state = results(
      render(defaultShellConfig, {
        defaultCategory: null,
        params: { ...view().params, category: "interaction", grade: "high" },
        total: 0,
        pages: 0,
        rows: [],
      }),
    );
    expect(links(state)).toEqual([
      ["/en/rankings?grade=high", "Show all categories"],
      ["/en/rankings", "Show all websites"],
    ]);
  });

  it("gives one action for an empty category without a search or a grade", () => {
    const state = results(
      render(defaultShellConfig, {
        defaultCategory: null,
        params: { ...view().params, category: "interaction" },
        total: 0,
        pages: 0,
        rows: [],
      }),
    );
    expect(links(state)).toEqual([["/en/rankings", "Show all websites"]]);
  });

  it("gives one action for a search without a category", () => {
    const state = results(
      render(defaultShellConfig, {
        defaultCategory: null,
        params: { ...view().params, category: null, search: "none" },
        total: 0,
        pages: 0,
        rows: [],
      }),
    );
    expect(links(state)).toEqual([["/en/rankings", "Show all websites"]]);
  });
});

describe("the table of webmcpaudit.com", () => {
  const rows = [
    {
      ...row,
      categories: [
        {
          slug: "agent-interfaces",
          label: "Agent interfaces",
          score: 87,
          weight: 15,
          grade: "A",
          highlights: [],
        },
      ],
    },
    { ...row, rank: 2, domain: "second.example", label: "second.example" },
  ];
  const headers = (html: string): ReadonlyArray<string> =>
    elementsNamed(parse(results(html)), "th").map((cell) => textOf(cell).trim());

  it("shows the agent interfaces next to the overall score, and no other category", () => {
    const html = render(webmcp, { rows });
    expect(headers(html)).toEqual(["#Rank", "Domain", "Agent interfaces", "Overall", "Scanned"]);
    expect(results(html)).toContain('aria-sort="descending"');
    const cells = elementsNamed(parse(results(html)), "td").map((cell) => textOf(cell).trim());
    expect(cells).toContain("Agent interfaces: 87");
    expect(cells).toContain("Agent interfaces: N/ANot applicable");
  });

  it("keeps the four categories on isagentready.com", () => {
    expect(headers(render(defaultShellConfig, { defaultCategory: null, rows }))).toContain(
      "Content",
    );
  });
});
