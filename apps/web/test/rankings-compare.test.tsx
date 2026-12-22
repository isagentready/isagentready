/**
 * The request helpers, the translation and the head of the rankings and compare pages, with
 * local fixtures only.
 */
import { renderToStaticMarkup } from "react-dom/server";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  isRedirect,
  RouterContextProvider,
} from "@tanstack/react-router";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { describe, expect, it } from "vite-plus/test";
import { compareTarget, normalizeCompareInput, scanTarget } from "@isagentready/api/scan-target";
import { normalizeCompareDomain } from "../src/pages/compare-route.ts";
import { rankingsHead } from "../src/pages/rankings-head.ts";
import { isPastEnd, rankingsLoader } from "../src/pages/rankings-route.ts";
import {
  compareApiPath,
  compareRequest,
  isSameOrigin,
  isWebMcpHost,
  noticeQuery,
  parseNotice,
  startNotice,
} from "../src/server/compare-request.ts";
import { localizeView, rankingsApiPath, rankingsRequest } from "../src/server/rankings-request.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

const view = (fields: Partial<RankingsView> = {}): RankingsView => ({
  industry: null,
  params: { page: 1, sort: "score_desc", category: null, grade: null, search: "" },
  defaultCategory: null,
  categories: [{ slug: "access-discovery", label: "Access and discovery" }],
  grades: [{ id: "high", label: "A-B", min: 70, max: 100, tone: "green" }],
  industries: [
    { slug: "tech", label: "Tech" },
    { slug: "finance", label: "Finance" },
  ],
  stats: { total: 30, average: 50, green: 10, greenMinimum: 70 },
  total: 30,
  pages: 2,
  rows: [],
  topList: { total: 30, domains: ['a"</script>.example'] },
  ...fields,
});

const match = (locale: "en" | "nl", pathname: string) => ({
  context: { locale, shell: defaultShellConfig },
  pathname,
});

describe("rankingsRequest", () => {
  it("keeps the known keys, bounds each value and drops the rest", () => {
    const request = rankingsRequest({
      locale: "de",
      industry: "x".repeat(500),
      site: "evil",
      raw: { search: "y".repeat(5_000), page: "2", other: "z" },
    });
    expect(request.locale).toBe("en");
    expect(request.site).toBe("isagentready");
    expect(request.industry).toHaveLength(40);
    expect(request.raw.search).toHaveLength(400);
    expect(Object.keys(request.raw)).not.toContain("other");
  });

  it("encodes every value of the API path", () => {
    expect(
      rankingsApiPath({
        locale: "nl",
        industry: "a/../b?c",
        site: "webmcpaudit",
        raw: { search: "a&b=c#d", page: "2" },
      }),
    ).toBe("/pages/nl/rankings/a%2F..%2Fb%3Fc?page=2&search=a%26b%3Dc%23d&site=webmcpaudit");
  });
});

describe("localizeView", () => {
  it("translates the msgids and sorts the industries by the translated label", () => {
    const localized = localizeView(view(), "nl");
    expect(localized.categories[0]?.label).toBe("Toegang en vindbaarheid");
    expect(localized.grades[0]?.label).toBe("A-B");
    expect(localized.industries.map((industry) => industry.slug)).toEqual(["finance", "tech"]);
  });
});

describe("the grade mix", () => {
  it("puts each letter below its own share and shows no letter without a website", () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/en/rankings"] }),
    });
    const gradeMix = [
      { grade: "F", websites: 5 },
      { grade: "D", websites: 24 },
      { grade: "C", websites: 0 },
      { grade: "B", websites: 0 },
      { grade: "A", websites: 1 },
    ];
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", "/en/rankings").context}
          loaded={{ kind: "view", view: view({ stats: { ...view().stats, gradeMix } }) }}
        />
      </RouterContextProvider>,
    );
    expect(html).toContain('aria-label="Grade mix: F 5, D 24, C 0, B 0, A 1"');
    const mix = html.split('aria-label="Grade mix')[1]?.split("</div>")[0] ?? "";
    const shares = [...mix.matchAll(/style="flex-grow:(\d+)"><span [^>]*><\/span>([A-F])</gu)];
    expect(shares.map(([, share, grade]) => [grade, share])).toEqual([
      ["F", "5"],
      ["D", "24"],
      ["A", "1"],
    ]);
  });
});

describe("the category tabs", () => {
  it("links to the headline category in the current industry", () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/en/rankings/tech"] }),
    });
    const data = view({
      industry: { slug: "tech", label: "Tech" },
      grades: [{ id: "mid", label: "C", min: 60, max: 74, tone: "orange" }],
      rows: [
        {
          rank: 1,
          domain: "test.example",
          label: "test.example",
          score: 72,
          grade: "C",
          methodologyVersion: "2027-01",
          categories: [
            {
              slug: "access-discovery",
              label: "Access and discovery",
              score: 45,
              weight: 35,
              grade: "D",
              highlights: [],
            },
          ],
        },
      ],
    });
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", "/en/rankings/tech").context}
          loaded={{ kind: "view", view: data }}
        />
      </RouterContextProvider>,
    );
    // The grade has its own tone.
    expect(html).toContain("border-score-mid bg-score-mid-tint");
    expect(html).toContain('href="/en/rankings/tech?category=access-discovery"');
    expect(html).toContain("Tech readiness rankings");
    expect(html).not.toContain(">Discovery</span>");
    const head = html.split("<thead")[1]?.split("</thead>")[0] ?? "";
    expect(head).toMatch(/aria-label="Access and discovery"[^>]*><span>Access<\/span>/);
    expect(html).not.toContain('href="/en/rankings" aria-current="page"');
  });

  it("shows the filter empty state and clears category when a category tab has no rows", () => {
    const renderView = (url: string, fields: Partial<RankingsView>) => {
      const router = createRouter({
        routeTree: createRootRoute(),
        history: createMemoryHistory({ initialEntries: [url] }),
      });
      return renderToStaticMarkup(
        <RouterContextProvider router={router}>
          <RankingsRouteView
            context={match("en", url.split("?")[0] ?? "/en/rankings").context}
            loaded={{ kind: "view", view: view(fields) }}
          />
        </RouterContextProvider>,
      );
    };

    const emptyCategory = renderView("/en/rankings?category=agent-interfaces", {
      params: {
        page: 1,
        sort: "score_desc",
        category: "agent-interfaces",
        grade: null,
        search: "",
      },
      categories: [
        { slug: "access-discovery", label: "Access and discovery" },
        { slug: "agent-interfaces", label: "Agent interfaces" },
      ],
      stats: { total: 10, average: 70, green: 5, greenMinimum: 75 },
      total: 0,
      pages: 0,
      rows: [],
    });
    const emptyResults = emptyCategory.split('id="rankings-results"')[1] ?? "";
    expect(emptyResults).toContain("No websites match these filters");
    expect(emptyResults).not.toContain("No rankings yet");
    // Without a table, a wide screen shows the category pills, so the visitor keeps the search.
    expect(emptyCategory).toMatch(
      /class="max-lg:hidden [^"]* lg:block"><nav[^>]*id="category-filter"/,
    );
    expect(emptyResults).toContain('href="/en/rankings"');

    const emptyDefaultCategory = renderView("/en/rankings?search=none", {
      defaultCategory: "agent-interfaces",
      params: {
        page: 1,
        sort: "score_desc",
        category: "agent-interfaces",
        grade: null,
        search: "none",
      },
      categories: [
        { slug: "access-discovery", label: "Access and discovery" },
        { slug: "agent-interfaces", label: "Agent interfaces" },
      ],
      stats: { total: 10, average: 70, green: 5, greenMinimum: 75 },
      total: 0,
      pages: 0,
      rows: [],
    });
    const emptyDefaultResults = emptyDefaultCategory.split('id="rankings-results"')[1] ?? "";
    expect(emptyDefaultResults).toContain("No websites match these filters");
    expect(emptyDefaultResults).toContain('href="/en/rankings?category=all"');

    const unscannedCategory = renderView("/en/rankings?category=agent-interfaces", {
      params: {
        page: 1,
        sort: "score_desc",
        category: "agent-interfaces",
        grade: null,
        search: "",
      },
      categories: [
        { slug: "access-discovery", label: "Access and discovery" },
        { slug: "agent-interfaces", label: "Agent interfaces" },
      ],
      stats: { total: 0, average: 0, green: 0, greenMinimum: 75 },
      total: 0,
      pages: 0,
      rows: [],
    });
    expect(unscannedCategory.split('id="rankings-results"')[1] ?? "").toContain("No rankings yet");
  });
});

describe("the result sets, the filter form and the rows", () => {
  const headline = [
    { slug: "access-discovery", label: "Access and discovery" },
    { slug: "readable-content", label: "Readable content" },
    { slug: "interaction", label: "Interaction" },
    { slug: "agent-interfaces", label: "Agent interfaces" },
  ];
  const row = (rank: number, domain: string, slugs: ReadonlyArray<string>) => ({
    rank,
    domain,
    label: domain,
    score: 80,
    grade: "A",
    methodologyVersion: "2027-01",
    categories: slugs.map((slug) => ({
      slug,
      label: headline.find((category) => category.slug === slug)?.label ?? slug,
      score: 80,
      weight: 15,
      grade: "A",
      highlights: [],
    })),
  });
  const renderAt = (url: string, fields: Partial<RankingsView>): string => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: [url] }),
    });
    return renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", url).context}
          loaded={{ kind: "view", view: view({ categories: headline, ...fields }) }}
        />
      </RouterContextProvider>,
    );
  };

  it("shows the result sets as pills with the active set for assistive technology", () => {
    const html = renderAt("/en/rankings", {});
    const sets = html.split('id="ranking-lists"')[1]?.split("</nav>")[0] ?? "";
    expect(sets).toMatch(/href="\/en\/rankings"[^>]*aria-current="page"/);
    expect(sets).toContain("bg-ink text-ink-content");
    // The switch comes before the industry pills, and it looks different from them.
    expect(html.indexOf('id="ranking-lists"')).toBeLessThan(html.indexOf('id="industry-nav"'));
    expect(sets).not.toContain("bg-primary text-primary-content");
    expect(sets).toContain('href="/en/rankings/not-measurable"');
    expect(sets).not.toContain('class="link"');
    const industry = renderAt("/en/rankings/tech", { industry: { slug: "tech", label: "Tech" } });
    const industrySets = industry.split('id="ranking-lists"')[1]?.split("</nav>")[0] ?? "";
    expect(industrySets).toMatch(/href="\/en\/rankings"[^>]*aria-current="true"/);
  });

  it("shows the submit button of the filter form only without JavaScript", () => {
    const html = renderAt("/en/rankings", {});
    const form = html.split('id="rankings-filter-form"')[1]?.split("</form>")[0] ?? "";
    expect(form).toMatch(/<noscript[^>]*><button type="submit"/);
    expect(form.replace(/<noscript[^>]*>.*?<\/noscript>/s, "")).not.toContain('type="submit"');
  });

  it("compacts industry filtering into a select inside the toolbar and moves industry links below results", () => {
    const html = renderAt("/en/rankings", {
      rows: [row(1, "alpha.example", ["access-discovery"])],
    });
    const beforeResults = html.split('id="rankings-results"')[0] ?? "";
    expect(beforeResults).toContain('id="industry-filter"');
    expect(beforeResults).toContain('name="industry"');
    expect(beforeResults).not.toContain('id="industry-nav"');
    expect(html.indexOf('id="rankings-results"')).toBeLessThan(html.indexOf('id="industry-nav"'));
  });

  it("keeps one column per headline category in each row", () => {
    const html = renderAt("/en/rankings", {
      rows: [
        row(
          1,
          "full.example",
          headline.map((category) => category.slug),
        ),
        row(2, "partial.example", ["access-discovery", "readable-content", "interaction"]),
      ],
    });
    const body = html.split("<tbody")[1]?.split("</tbody>")[0] ?? "";
    const items = body
      .split("<tr")
      .slice(1)
      .filter((item) => item.startsWith(" data-ranking-row"));
    expect(items).toHaveLength(2);
    for (const item of items) {
      // Rank, website, score, grade, four categories, the scan date and the arrow.
      expect((item.match(/<td/g) ?? []).length).toBe(10);
    }
    expect(items[0]).not.toContain("Not applicable");
    // The missing category keeps its cell, so the columns of all rows align.
    expect(items[1]).toContain("Not applicable");
  });

  it("adds focus rings, a caption and sort state, and meets contrast", () => {
    const html = renderAt("/en/rankings", {
      total: 4234,
      pages: 170,
      rows: [
        {
          rank: 1,
          domain: "alpha.example",
          label: "alpha.example",
          score: 95,
          grade: "A",
          methodologyVersion: "2027-01",
          categories: [
            {
              slug: "access-discovery",
              label: "Access and discovery",
              score: 95,
              weight: 35,
              grade: "A",
              highlights: [{ name: "robots.txt", status: "pass", score: 10, maxScore: 10 }],
            },
            {
              slug: "interaction",
              label: "Interaction",
              score: 90,
              weight: 15,
              grade: "A",
              highlights: [],
            },
          ],
        },
      ],
    });
    // Total count uses thousands separators matching the summary sentence.
    expect(html).toContain("Showing 1 to 25 of 4,234 websites, page 1 of 170.");
    // Pagination counter meets the /65 contrast floor.
    expect(html).not.toContain("text-base-content/30");
    // The table has a caption and column headers with a scope.
    expect(html).toContain('<caption class="sr-only">Ranked websites</caption>');
    expect(html).toMatch(/<th scope="col" aria-sort="descending"[^>]*>/);
    expect((html.match(/aria-sort=/g) ?? []).length).toBe(1);
    // Ranking row links and pagination links have visible focus rings.
    const rowLink = html.split("<tbody")[1]?.split('<a href="/en/scan/')[1]?.split(">")[0] ?? "";
    expect(rowLink).toContain("focus-visible:outline-2");
    const nav = html.split('aria-label="Pagination"')[1]?.split("</nav>")[0] ?? "";
    expect(nav).toContain("focus-visible:outline-2");
    expect(nav).not.toContain("text-base-content/60");
    expect(nav).not.toContain("text-base-content/50");
    // The muted text of the table meets the contrast floor.
    // The favicon initial of `CompanyBadge` sits on its own background and has its own check.
    const table = (html.split("<table")[1]?.split("</table>")[0] ?? "").replaceAll(
      /<span class="[^"]*" data-favicon-initial="">/g,
      "",
    );
    expect(table).not.toMatch(/text-base-content\/(?:[1-5]\d|60)\b/);
    // Inactive industry and category pills meet the /65 contrast floor.
    const industryNav = html.split('id="industry-nav"')[1]?.split("</nav>")[0] ?? "";
    expect(industryNav).not.toContain("text-base-content/50");
  });

  it("localizes pagination link labels in Dutch", async () => {
    const { paraglideMiddleware } = await import("@isagentready/i18n/server");
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/nl/rankings"] }),
    });
    const response = await paraglideMiddleware(
      new Request("https://isagentready.com/nl/rankings"),
      () =>
        new Response(
          renderToStaticMarkup(
            <RouterContextProvider router={router}>
              <RankingsRouteView
                context={match("nl", "/nl/rankings").context}
                loaded={{
                  kind: "view",
                  view: view({
                    categories: headline,
                    total: 50,
                    pages: 2,
                    rows: [row(1, "alpha.example", ["access-discovery"])],
                  }),
                }}
              />
            </RouterContextProvider>,
          ),
        ),
    );
    const html = await response.text();
    const nav = html.split('aria-label="Paginering"')[1]?.split("</nav>")[0] ?? "";
    expect(nav).toContain('aria-label="Pagina 2 van 2"');
    expect(nav).not.toContain('aria-label="Page 2"');
  });

  it("renders unranked lists with a heading, linked rows, an empty state and pagination", () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ["/en/rankings/not-measurable?page=2"] }),
    });
    const listHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", "/en/rankings/not-measurable").context}
          loaded={{
            kind: "unranked",
            view: {
              group: "not-measurable",
              page: 2,
              hasNext: true,
              sites: [
                {
                  domain: "blocked.example",
                  scanId: "scan-1",
                  reason: "access_blocked",
                  methodologyVersion: "2027-01",
                },
              ],
            },
          }}
        />
      </RouterContextProvider>,
    );
    expect(listHtml).toMatch(/<h1[^>]*>Not measurable<\/h1>/);
    expect(listHtml).toContain("focus-visible:outline-2");
    expect(listHtml).toContain("/en/scan/blocked.example/snapshots/scan-1");
    expect(listHtml).toContain("The site blocked the scan.");
    expect(listHtml).toContain('href="/en/rankings/not-measurable"');
    expect(listHtml).toContain('href="/en/rankings/not-measurable?page=3"');
    expect(listHtml).toContain('rel="prev"');
    expect(listHtml).toContain('rel="next"');

    const emptyHtml = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", "/en/rankings/historical").context}
          loaded={{
            kind: "unranked",
            view: { group: "historical", page: 1, hasNext: false, sites: [] },
          }}
        />
      </RouterContextProvider>,
    );
    expect(emptyHtml).toContain("No websites in this list.");
    expect(emptyHtml).toContain('href="/en/rankings"');
  });

  it("shows a reset link when filters are active", () => {
    const unfiltered = renderAt("/en/rankings", {
      categories: headline,
      rows: [
        row(1, "first.example", ["access-discovery"]),
        row(2, "second.example", ["access-discovery"]),
        row(3, "third.example", ["access-discovery"]),
        row(4, "fourth.example", ["access-discovery"]),
      ],
      total: 4,
      pages: 1,
    });
    expect(unfiltered).not.toContain("Show all websites");
    expect((unfiltered.match(/data-ranking-row=""/g) ?? []).length).toBe(4);

    const filtered = renderAt("/en/rankings?search=first&grade=a&category=access-discovery", {
      categories: headline,
      params: { ...view().params, search: "first", grade: "a", category: "access-discovery" },
      rows: [row(1, "first.example", ["access-discovery"])],
      total: 1,
      pages: 1,
    });
    const results = filtered.split('id="rankings-results"')[1] ?? "";
    expect(results).toContain("Show all websites");
    expect(results).toContain('href="/en/rankings"');

    // On a site with a non-null defaultCategory, resetting filters returns to the default category.
    const webmcpFiltered = renderAt("/en/rankings?search=first", {
      defaultCategory: "agent-interfaces",
      categories: headline,
      params: { ...view().params, search: "first", category: "agent-interfaces" },
      rows: [row(1, "first.example", ["access-discovery"])],
      total: 1,
      pages: 1,
    });
    const webmcpReset = webmcpFiltered.split('id="rankings-results"')[1]?.split("<table")[0] ?? "";
    expect(webmcpReset).toContain('href="/en/rankings"');
    expect(webmcpReset).not.toContain("category=all");
  });
});

describe("isPastEnd", () => {
  it("is true after the last page and after page 400, not on page 1 of an empty list", () => {
    expect(isPastEnd(view({ params: { ...view().params, page: 3 } }))).toBe(true);
    expect(isPastEnd(view({ params: { ...view().params, page: 2 } }))).toBe(false);
    expect(isPastEnd(view({ pages: 0, total: 0 }))).toBe(false);
    expect(isPastEnd(view({ pages: 400, params: { ...view().params, page: 401 } }))).toBe(true);
  });

  it("renders empty states for unknown industry and pages past the end instead of 404 or error", () => {
    const renderLoaded = (
      url: string,
      loaded: Parameters<typeof RankingsRouteView>[0]["loaded"],
    ) => {
      const router = createRouter({
        routeTree: createRootRoute(),
        history: createMemoryHistory({ initialEntries: [url] }),
      });
      return renderToStaticMarkup(
        <RouterContextProvider router={router}>
          <RankingsRouteView
            context={match("en", url.split("?")[0] ?? "/en/rankings").context}
            loaded={loaded}
          />
        </RouterContextProvider>,
      );
    };

    const unknownIndustry = renderLoaded("/en/rankings/not-an-industry", { kind: "not-found" });
    expect(unknownIndustry).toContain("No rankings found for this industry");
    expect(unknownIndustry).toContain("Ranked websites</a>");
    expect(unknownIndustry).toContain('href="/en/rankings"');
    expect(unknownIndustry).not.toContain("Could not load rankings");

    const pastEndView = view({
      params: { ...view().params, page: 3 },
      pages: 2,
      total: 30,
      rows: [],
    });
    const pastEnd = renderLoaded("/en/rankings?page=3", { kind: "view", view: pastEndView });
    expect(pastEnd).toContain("Page 3 of 2");
    expect(pastEnd).toContain("Go to page 1");
    expect(pastEnd).toContain('href="/en/rankings"');
    expect(pastEnd).not.toContain("No rankings yet");

    const pastEndHead = rankingsHead(match("en", "/en/rankings"), {
      kind: "view",
      view: pastEndView,
    });
    expect(pastEndHead.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
});

describe("rankingsHead", () => {
  const head = (fields: Partial<RankingsView>) =>
    rankingsHead(match("en", "/en/rankings"), { kind: "view", view: view(fields) });

  it("gives the canonical URL with the page and the ItemList of the top list", () => {
    const result = head({ params: { ...view().params, page: 2, sort: "domain" } });
    expect(result.links).toContainEqual(
      expect.objectContaining({
        rel: "canonical",
        href: "https://isagentready.com/en/rankings?page=2",
      }),
    );
    const scripts = JSON.stringify(result.scripts);
    expect(scripts).toContain("ItemList");
    expect(scripts).not.toContain("</script>");
  });

  it("does not index a search view", () => {
    const result = head({ params: { ...view().params, search: "abc" } });
    expect(result.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
});

describe("compare requests", () => {
  it("normalizes the domain of /compare/:a as normalize_domain/1", () => {
    expect(normalizeCompareDomain("  HTTPS://www.Example.com/path?q=1 ")).toBe("example.com");
    expect(Array.from(normalizeCompareDomain("a".repeat(400)))).toHaveLength(253);
  });

  it("prefills the domain that the compare scans", () => {
    expect(normalizeCompareDomain("www.www.Example.com")).toBe("example.com");
    expect(normalizeCompareDomain("https://WWW.ΟΣ-1.gr/x")).toBe("οσ-1.gr");
    // An input that the scan API refuses stays, so the compare reports the error.
    expect(normalizeCompareDomain("example.com:65536")).toBe("example.com:65536");
    // A long URL with a valid domain keeps the full domain.
    const long = `${"a.".repeat(120)}ab.com`;
    expect(normalizeCompareDomain(`https://${long}`)).toBe(long);
    // An overlong URL keeps its length refusal instead of stripping the path to a valid domain.
    for (const overlong of [
      `https://example.org/${"x".repeat(2_100)}`,
      `https://example.org/${"é".repeat(1_025)}`,
      `https://example.org/${" ".repeat(2_100)}x`,
      `https://example.org/a\n${"x".repeat(2_100)}`,
      `https://example.org/a\r\n${"x".repeat(2_100)}`,
      `https://example.org/a${"\n".repeat(2_100)}x`,
      "a".repeat(2_049),
    ]) {
      const prefill = normalizeCompareDomain(overlong);
      // `<input type="text">` strips CR and LF before submitting the form.
      const serialized = prefill.replaceAll(/[\r\n]/g, "");
      expect(serialized).toBe(prefill);
      expect(scanTarget(serialized)).toEqual({
        ok: false,
        message: "URL is too long (max 2048 characters)",
      });
    }
    // A bare domain whose https:// origin exceeds 2048 bytes stays refused.
    const overlongOrigin = `a.${"b".repeat(2_040)}.com`;
    expect(scanTarget(normalizeCompareDomain(overlongOrigin))).toEqual({
      ok: false,
      message: "Please enter a valid domain",
    });
    // Refused values with line breaks or NUL keep their exact refusal after HTML parsing and `<input type="text">` submit.
    const browserSubmit = (value: string): string =>
      value.replaceAll("\0", "\uFFFD").replaceAll(/[\r\n]/g, "");
    for (const [input, message] of [
      ["https://a\nb@intranet", "URL must not contain credentials"],
      ["https://a\r\nb@intranet", "URL must not contain credentials"],
      ["x\n:pass@intranet", "URL must not contain credentials"],
      ["https://\n@intranet", "URL must not contain credentials"],
      ["https://exa\nmple.com", "Please enter a valid domain"],
      ["a\n.com", "Please enter a valid domain"],
      ["https://\nexample.com", "Please enter a valid domain"],
      ["https://\r@intranet", "URL must not contain credentials"],
      ["a@\n@", "Please enter a valid domain"],
      ["https://a b@\n@", "Please enter a valid domain"],
      [`not a domain\0${"x".repeat(2_034)}`, "Please enter a valid domain"],
      [`not a domain\0${"x".repeat(2_035)}`, "Please enter a valid domain"],
    ] as const) {
      const prefill = normalizeCompareDomain(input);
      const serialized = browserSubmit(prefill);
      expect(serialized).toBe(prefill);
      expect(scanTarget(serialized)).toEqual({ ok: false, message });
    }
  });

  it("gives the same validation result across prefill, form and submit for random inputs with NUL, CR, LF and @", () => {
    const browserSubmit = (value: string): string =>
      value.replaceAll("\0", "\uFFFD").replaceAll(/[\r\n]/g, "");
    const outcome = (input: string): string => {
      const target = compareTarget(input);
      return target.ok ? `ok:${target.domain}` : `err:${target.message}`;
    };

    // Deterministic mulberry32 PRNG so failures reproduce on every run.
    let state = 0x51a7_2048;
    const next = (): number => {
      state = (state + 0x6d2b_79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
    const pick = (items: ReadonlyArray<string>): string =>
      items[Math.floor(next() * items.length)] ?? "";

    const tokens = [
      "\0",
      "\r",
      "\n",
      "\r\n",
      "@",
      " ",
      "https://",
      "http://",
      "ftp://",
      "www.",
      ":",
      "/",
      "?",
      "#",
      "[",
      "]",
      ".",
      "a",
      "b",
      "1",
      "example.com",
      "intranet",
      "localhost",
      "127.0.0.1",
      "é",
      "😀",
    ] as const;

    const assertConsistent = (input: string): void => {
      const direct = compareTarget(input);
      const prefill = normalizeCompareDomain(input);
      const formValue = compareRequest({ locale: "en", a: input, b: "other.example" }).a;

      expect(browserSubmit(direct.value)).toBe(direct.value);
      expect(browserSubmit(prefill)).toBe(prefill);
      expect(browserSubmit(formValue)).toBe(formValue);
      expect(normalizeCompareInput(formValue)).toBe(formValue);

      const expected = direct.ok ? `ok:${direct.domain}` : `err:${direct.message}`;
      expect(outcome(browserSubmit(prefill))).toBe(expected);
      expect(outcome(browserSubmit(formValue))).toBe(expected);
      expect(outcome(browserSubmit(direct.value))).toBe(expected);
    };

    for (let i = 0; i < 500; i += 1) {
      const count = Math.floor(next() * 14);
      let input = "";
      for (let j = 0; j < count; j += 1) {
        input += pick(tokens);
      }
      assertConsistent(input);
    }

    // Boundary-length inputs around the 2048-byte limit with NUL, CR, LF and @.
    const prefixes = [
      "https://example.org/",
      "not a domain",
      "https://a\nb@intranet/",
      "a@\n@",
      "http://user:pass@example.com/",
      "",
    ] as const;
    const fillers = ["x", "\0", "\r", "\n", "@", " ", "é"] as const;
    for (let i = 0; i < 100; i += 1) {
      const targetLen = 2_045 + (i % 8);
      let input = pick(prefixes);
      while (input.length < targetLen) {
        const remaining = targetLen - input.length;
        if (remaining > 32 && next() < 0.7) {
          input += "x".repeat(Math.min(remaining - 4, 256));
        } else {
          input += pick(fillers);
        }
      }
      assertConsistent(input);
    }
  });

  it("bounds the domains and encodes the API path", () => {
    const request = compareRequest({ locale: "nl", a: "x".repeat(3_000), b: "b&c=d" });
    expect(request.a).toHaveLength(2_049);
    expect(scanTarget(request.a)).toEqual({
      ok: false,
      message: "URL is too long (max 2048 characters)",
    });
    const overlong = compareRequest({
      locale: "en",
      a: `https://example.org/${"x".repeat(2_100)}`,
      b: "other.example",
    });
    expect(scanTarget(overlong.a)).toEqual({
      ok: false,
      message: "URL is too long (max 2048 characters)",
    });
    expect(compareApiPath({ ...request, a: "a.example" })).toBe(
      "/pages/nl/compare?a=a.example&b=b%26c%3Dd",
    );
  });

  it("accepts a POST of this site only", () => {
    const post = (headers: Record<string, string>) =>
      new Request("https://isagentready.com/en/compare/a.example/b.example", {
        method: "POST",
        headers,
      });
    expect(isSameOrigin(post({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOrigin(post({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(isSameOrigin(post({ origin: "https://isagentready.com" }))).toBe(true);
    expect(isSameOrigin(post({ origin: "https://evil.example" }))).toBe(false);
    expect(isSameOrigin(post({}))).toBe(false);
  });

  it("starts no scan on webmcpaudit.com", () => {
    expect(
      isWebMcpHost(new Request("https://webmcpaudit.com/en/compare/a.example/b.example")),
    ).toBe(true);
    expect(isWebMcpHost(new Request("https://www.webmcpaudit.com/en/compare/a/b"))).toBe(true);
    expect(isWebMcpHost(new Request("https://isagentready.com/en/compare/a/b"))).toBe(false);
  });
});

describe("the notice of a start of the scans", () => {
  it("names the wait of a rate limit in minutes, as rate_limit_message/1", () => {
    expect(
      startNotice([
        { status: 202, retryAfter: null },
        { status: 429, retryAfter: 600 },
      ]),
    ).toEqual({ kind: "rate_limited", minutes: 10 });
    expect(startNotice([{ status: 429, retryAfter: 30 }])).toEqual({
      kind: "rate_limited",
      minutes: 1,
    });
    expect(startNotice([{ status: 503, retryAfter: null }])).toEqual({ kind: "failed" });
    expect(
      startNotice([
        { status: 202, retryAfter: 5 },
        { status: 200, retryAfter: null },
      ]),
    ).toBeNull();
    expect(startNotice([])).toBeNull();
  });

  it("travels in a bounded query", () => {
    expect(noticeQuery({ kind: "rate_limited", minutes: 3 })).toBe("?start=rate_limited&minutes=3");
    expect(parseNotice("rate_limited", "3")).toEqual({ kind: "rate_limited", minutes: 3 });
    expect(parseNotice("rate_limited", "999999")).toEqual({ kind: "rate_limited", minutes: 1440 });
    expect(parseNotice("rate_limited", "<b>")).toBeNull();
    expect(parseNotice("failed", undefined)).toEqual({ kind: "failed" });
    expect(parseNotice("evil", "1")).toBeNull();
  });
});

describe("rankings industry query redirect sanitization", () => {
  const ctx = { shell: defaultShellConfig, locale: "en" as const };

  it("redirects valid industry slugs to their canonical path", async () => {
    const result = await rankingsLoader({
      locale: "en",
      industry: null,
      context: ctx,
      raw: { industry: "News" },
    });
    expect(isRedirect(result)).toBe(true);
    if (isRedirect(result)) {
      expect(result.options.href).toBe("/en/rankings/news");
    }
  });

  it("returns the unknown-industry empty state instead of redirecting on unsafe industry values", async () => {
    for (const unsafe of [
      "foo\r\nbar",
      "../../en/monitoring/logout",
      "foo/bar",
      "news?grade=high",
      "news#frag",
    ]) {
      const result = await rankingsLoader({
        locale: "en",
        industry: null,
        context: ctx,
        raw: { industry: unsafe },
      });
      expect(isRedirect(result), unsafe).toBe(false);
      expect(result, unsafe).toEqual({ kind: "not-found", status: 200 });
    }
  });

  it("shows the chosen filters in the selects and keeps the category pills behind a button on a phone", () => {
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({
        initialEntries: ["/en/rankings/news?grade=high&sort=newest"],
      }),
    });
    const html = renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <RankingsRouteView
          context={match("en", "/en/rankings/news?grade=high&sort=newest").context}
          loaded={{
            kind: "view",
            view: view({
              industry: { slug: "news", label: "News" },
              params: {
                page: 1,
                sort: "newest",
                category: "access-discovery",
                grade: "high",
                search: "",
              },
            }),
          }}
        />
      </RouterContextProvider>,
    );
    expect(html).toContain('id="rankings-filters-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="rankings-category-controls"');
    const chosen = (id: string): string | undefined =>
      /<option value="([^"]*)" selected="">/.exec(
        html.split(`id="${id}"`)[1]?.split("</select>")[0] ?? "",
      )?.[1];
    expect(chosen("grade-filter")).toBe("high");
    expect(chosen("rankings-sort")).toBe("category:newest");
    expect(html).toContain('id="category-filter"');
  });
});
