import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { chromium, type Request } from "playwright";
import Stack from "../../alchemy.run.ts";
import { visibleDomain } from "../../packages/rankings-page/src/params.ts";
import { startGate } from "./support/gate.ts";
import { loadThroughNode } from "./support/nodeNetwork.ts";
import { ordinaryIndustry, ordinaryScore } from "./support/rankingsSeed.ts";
import {
  HOSTILE_DOMAINS,
  ORDINARY_DOMAINS,
  ordinaryDomain,
  SEEDED_REPORT_DOMAINS,
} from "./ui-properties/spec/seededDomains.ts";

/**
 * The rankings and compare pages, in local workerd and Docker:
 * - the rankings from seeded synthetic scans: each filter, sort, search and
 *   page without JavaScript, and the client navigation of the filter form in
 *   Chromium;
 * - the compare page through each state: the form, field errors, a domain
 *   without a scan, the start of the scans (two real scans of fixture sites
 *   in the scan runner container) and the comparison.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

// `vite.config.ts` points `D1_MIGRATIONS_DIR` at the product migrations and the seed of
// `support/rankingsSeed.ts`, so the stack starts with the seeded websites.
const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    // The scan runner container asks the open gate before it serves.
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, websiteUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

/** The status, the headers and the body of a request to the website. A redirect is not followed. */
const send = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(request);
    const html = yield* response.text;
    return { status: response.status, headers: response.headers, html };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

const page = (path: string) =>
  Effect.flatMap(context, ({ websiteUrl }) => send(HttpClientRequest.get(`${websiteUrl}${path}`)));

const unescape = (text: string): string =>
  Str.replaceAll(
    "&amp;",
    "&",
  )(Str.replaceAll("&quot;", '"')(Str.replaceAll("&lt;", "<")(Str.replaceAll("&gt;", ">")(text))));

/** The text of the HTML, without the tags and the comments. */
const textOf = (html: string): string => Str.replaceAll(/<[^>]*>/gu, "")(html);

/**
 * The domains of the table rows, in order, from the title of the link in each row. A row
 * without a link gives "", so it fails the comparison. A row shows a domain with its invisible
 * characters replaced (`visibleDomain`), so the expected lists use `shown`.
 */
const rowDomains = (html: string): ReadonlyArray<string> =>
  Arr.map(
    Array.from(Str.matchAll(/<tr data-ranking-row=""[^>]*>([\s\S]*?)<\/tr>/gu)(html)),
    (row) =>
      Str.match(/<a [^>]*title="([^"]*)"/u)(row[1] ?? "").pipe(
        Option.map((link) => unescape(link[1] ?? "")),
        Option.getOrElse(() => ""),
      ),
  );

/** The ranks of the table rows, in order, from the first cell of each row. */
const rowRanks = (html: string): ReadonlyArray<number> =>
  Arr.map(
    Array.from(Str.matchAll(/<tr data-ranking-row=""[^>]*><td[^>]*>(\d+)<\/td>/gu)(html)),
    (match) => Number(match[1]),
  );

const allSites = [
  ...Arr.map(ORDINARY_DOMAINS, (domain, offset) => ({
    domain,
    score: ordinaryScore(offset + 1),
    industry: ordinaryIndustry(offset + 1),
  })),
  ...Arr.map(HOSTILE_DOMAINS, (domain, offset) => ({
    domain,
    score: 55 + offset,
    industry: null,
  })),
];

/** The ranked websites and the two websites with a completed scan that has no rank. */
const SCANNED_SITES = SEEDED_REPORT_DOMAINS.length;

const siteOf = (domain: string) =>
  Option.getOrUndefined(Arr.findFirst(allSites, (site) => visibleDomain(site.domain) === domain));

const shown = (domains: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.map(domains, visibleDomain);

const byScore = Arr.map(
  Arr.sort(
    allSites,
    Order.mapInput(Order.flip(Order.Number), (site: (typeof allSites)[number]) => site.score),
  ),
  (site) => site.domain,
);

test(
  "the default view lists the first 25 websites by score with the statistics and the structured data",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const direct = yield* send(HttpClientRequest.get(`${apiUrl}/pages/en/rankings`));
    expect(direct.status).toBe(404);
    const { status, headers, html } = yield* page("/en/rankings");
    expect(status).toBe(200);
    expect(headers["cache-control"]).toBe("private, max-age=300");
    expect(rowDomains(html)).toEqual(shown(Arr.take(byScore, 25)));
    expect(textOf(html)).toContain("64 websites ranked.");
    expect(html).toContain("Showing 1 to 25 of 64 websites");
    expect(html).toContain('<link rel="canonical" href="https://isagentready.com/en/rankings"');
    expect(html).toContain('"@type":"ItemList"');
    expect(html).toContain('"numberOfItems":64');
    expect(rowRanks(html)).toEqual(Arr.range(1, 25));
  }),
);

test(
  "the asset layer keeps each hashed build file for a year and keeps the indexing rule",
  Effect.gen(function* () {
    const { html } = yield* page("/en/rankings");
    const files = Arr.dedupe(
      Arr.map(
        Array.from(Str.matchAll(/"(\/assets\/[^"]+\.(?:css|js))"/gu)(html)),
        (m) => m[1] ?? "",
      ),
    );
    expect(Arr.some(files, Str.endsWith(".css"))).toBe(true);
    expect(Arr.some(files, Str.endsWith(".js"))).toBe(true);
    for (const file of files) {
      const { status, headers } = yield* page(file);
      expect(status, file).toBe(200);
      expect(headers["cache-control"], file).toBe("public, max-age=31536000, immutable");
      // The stack lane stage blocks indexing, so the `/*` rule still applies to the same file.
      expect(headers["x-robots-tag"], file).toBe("noindex, nofollow");
    }
    // A file outside `/assets/` keeps the default of the asset layer.
    const { status, headers } = yield* page("/favicon.svg");
    expect(status).toBe(200);
    expect(headers["cache-control"]).toBe("public, max-age=0, must-revalidate");
  }),
);

/** The HTML between the first `start` and the next `end`, or "". */
const between = (html: string, start: string, end: string): string =>
  Option.getOrElse(
    Option.flatMap(Arr.get(Str.split(start)(html), 1), (rest) => Arr.head(Str.split(end)(rest))),
    () => "",
  );

/** The scan links of the top rankings on the home page, in order. */
const homeDomains = (html: string): ReadonlyArray<string> =>
  Arr.map(
    Array.from(
      Str.matchAll(/href="\/(?:en|nl)\/scan\/([^"]*)"/gu)(
        between(html, 'id="home-top-rankings"', "</ol>"),
      ),
    ),
    (match) => decodeURIComponent(unescape(match[1] ?? "")),
  );

test(
  "the home page renders the statistics and the top rankings on the server",
  Effect.gen(function* () {
    const average = Math.round(
      Arr.reduce(allSites, 0, (sum, site) => sum + site.score) / allSites.length,
    );
    for (const locale of ["en", "nl"] as const) {
      const { status, html } = yield* page(`/${locale}/`);
      expect(status).toBe(200);
      const stats = between(html, 'id="home-stats"', "</section>");
      expect(stats).not.toContain("skeleton");
      const values = Arr.map(
        Array.from(Str.matchAll(/data-home-stat=""[^>]*>([^<]*)</gu)(stats)),
        (match) => match[1],
      );
      expect(Arr.take(values, 2)).toEqual([String(SCANNED_SITES), String(average)]);
      expect(textOf(stats)).toContain(`${average}/100`);
      expect(homeDomains(html)).toEqual(Arr.take(byScore, 6));
      expect(between(html, 'id="home-top-rankings"', "</section>")).toContain(
        `href="/${locale}/rankings"`,
      );
    }
  }),
);

test(
  "a stage without a PostHog token serves no analytics and no consent controls",
  Effect.gen(function* () {
    const { headers, html } = yield* page("/en/");
    expect(html).not.toContain('name="posthog-token"');
    expect(html).not.toContain("data-analytics-settings");
    expect(html).not.toContain('id="analytics-consent"');
    expect(headers["content-security-policy"]).not.toContain("posthog");
  }),
);

test(
  "the home statistics keep their values after the hydration and after a client navigation",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    );
    const tab = yield* Effect.promise(() =>
      browser.newPage({ viewport: { width: 1440, height: 2400 } }),
    );
    yield* loadThroughNode(tab);
    const problems: Array<string> = [];
    tab.on("pageerror", (error) => problems.push(String(error)));
    const counts = () =>
      Effect.promise(() =>
        tab
          .locator("#home-stats [data-home-stat]")
          .evaluateAll((spans) => Array.from(spans, (span) => span.textContent ?? "")),
      );
    yield* Effect.promise(() => tab.goto(`${websiteUrl}/en/`, { waitUntil: "networkidle" }));
    // A card in view keeps the value of the server: it does not drop to 0 and count up again.
    for (const delay of [50, 400, 1200]) {
      yield* Effect.promise(() => tab.waitForTimeout(delay));
      expect(Arr.take(yield* counts(), 1)).toEqual([String(SCANNED_SITES)]);
    }
    yield* Effect.promise(() =>
      tab.goto(`${websiteUrl}/en/rankings`, { waitUntil: "networkidle" }),
    );
    yield* Effect.promise(() => tab.locator('nav a[href="/en/"]').first().click());
    yield* Effect.promise(() =>
      tab.locator("#home-top-rankings ol > li").first().waitFor({ timeout: 20_000 }),
    );
    expect(yield* Effect.promise(() => tab.locator("#home-top-rankings ol > li").count())).toBe(6);
    expect(problems).toEqual([]);
  }).pipe(Effect.scoped),
);

test(
  "a scan path without a domain renders Scan Not Found in the site layout with a 404",
  Effect.gen(function* () {
    for (const path of ["/en/scan", "/nl/scan", "/en/scan/a.example/b/c"]) {
      const { status, html } = yield* page(path);
      expect(status, path).toBe(404);
      expect(html).toContain('<main id="main-content"');
      expect(html).toContain('<meta name="robots" content="noindex, follow"');
    }
    const { html } = yield* page("/en/scan");
    expect(html).toContain("Scan not found");
    expect(html).toContain("<title>Scan not found");
    expect(html).toContain('href="/en/"');
  }),
);

test(
  "unknown blog slugs and unmatched routes render a 404 inside the site shell",
  Effect.gen(function* () {
    for (const [path, heading] of [
      ["/en/blog/no-such-post", "Page not found"],
      ["/nl/blog/no-such-post", "Pagina niet gevonden"],
      ["/en/this-page-does-not-exist", "Page not found"],
      ["/nl/this-page-does-not-exist", "Pagina niet gevonden"],
    ] as const) {
      const { status, html } = yield* page(path);
      expect(status, path).toBe(404);
      expect(Array.from(Str.matchAll(/<header id="app-header"/gu)(html)).length, path).toBe(1);
      expect(Array.from(Str.matchAll(/<main id="main-content"/gu)(html)).length, path).toBe(1);
      expect(Array.from(Str.matchAll(/<footer /gu)(html)).length, path).toBe(1);
      expect(html, path).toContain(heading);
    }
  }),
);

test(
  "links blocked scans to their reports and labels historical results with their methodology",
  Effect.gen(function* () {
    const blocked = yield* page("/nl/rankings/not-measurable");
    expect(blocked.status).toBe(200);
    expect(blocked.html).toMatch(/<h1[^>]*>Niet meetbaar</u);
    expect(blocked.html).toContain(
      'href="/nl/scan/blocked-list.example/snapshots/00000002-0000-4000-8000-00000000012d"',
    );
    expect(blocked.html).toContain("De website toonde een toegangscontrole.");
    const earlier = yield* page("/en/rankings/historical");
    expect(earlier.status).toBe(200);
    expect(earlier.html).toContain("historical-list.example");
    expect(earlier.html).toContain("2026-10-30");
  }),
);

test(
  "pages, sorts, filters and searches without JavaScript",
  Effect.gen(function* () {
    const third = yield* page("/en/rankings?page=3");
    expect(third.status).toBe(200);
    expect(rowDomains(third.html)).toEqual(shown(Arr.drop(byScore, 50)));
    expect(rowRanks(third.html)).toEqual(Arr.range(51, allSites.length));
    expect(third.html).toContain("https://isagentready.com/en/rankings?page=3");
    const pastEnd = yield* page("/en/rankings?page=4");
    expect(pastEnd.status).toBe(200);
    expect(pastEnd.html).toContain("Page 4 of 3");
    expect(pastEnd.html).toContain('content="noindex, follow"');
    expect((yield* page("/en/rankings?page=abc")).status).toBe(200);

    const domain = yield* page("/en/rankings?sort=domain");
    const sorted = Arr.sort(
      Arr.map(allSites, (site) => site.domain),
      Order.String,
    );
    expect(rowDomains(domain.html)).toEqual(shown(Arr.take(sorted, 25)));

    const high = yield* page("/en/rankings?grade=high");
    const highDomains = rowDomains(high.html);
    expect(highDomains.length).toBeGreaterThan(0);
    for (const name of highDomains) {
      expect(siteOf(name)?.score ?? 0).toBeGreaterThanOrEqual(75);
    }

    const search = yield* page("/en/rankings?search=SITE-1");
    expect([...rowDomains(search.html)].sort()).toEqual(
      Arr.map(Arr.range(10, 19), (index) => ordinaryDomain(index)),
    );
    expect(search.html).toContain('content="noindex, follow"');

    const finance = yield* page("/en/rankings/finance");
    expect(finance.status).toBe(200);
    expect(rowDomains(finance.html)).toEqual(
      shown(
        Arr.take(
          Arr.filter(byScore, (domain) => siteOf(visibleDomain(domain))?.industry === "Finance"),
          25,
        ),
      ),
    );
    const unknownIndustry = yield* page("/en/rankings/no-such-industry");
    expect(unknownIndustry.status).toBe(200);
    expect(unknownIndustry.html).toContain("No rankings found for this industry");
    expect(unknownIndustry.html).toContain('content="noindex, follow"');

    const none = yield* page("/en/rankings?search=zzzz");
    expect(none.status).toBe(200);
    expect(none.html).toContain("No websites match these filters");

    const category = yield* page("/nl/rankings?category=agent-interfaces");
    expect(category.status).toBe(200);
    expect(category.html).toMatch(/aria-current="page"[^>]*>Agentinterfaces</u);
  }),
);

test(
  "renders hostile stored domains and search values as text",
  Effect.gen(function* () {
    const list = yield* page("/en/rankings?sort=domain");
    expect(list.html).not.toContain('<script>alert("x")</script>');
    expect(list.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;.example");
    const hostile = yield* page(
      `/en/rankings?search=${encodeURIComponent('"><img src=x onerror=alert(1)>\u202E%_')}`,
    );
    expect(hostile.status).toBe(200);
    expect(hostile.html).not.toContain("<img src=x");
    // `%` and `_` match only themselves: three characters use the trigram search.
    const wildcard = yield* page(`/en/rankings?search=${encodeURIComponent("%_o")}`);
    expect(rowDomains(wildcard.html)).toEqual(["100%_off.example"]);
    // A search of one or two characters matches the start of a domain.
    const prefix = yield* page(`/en/rankings?search=${encodeURIComponent("%_")}`);
    expect(rowDomains(prefix.html)).toEqual([]);
    // The router bounds the parameter (400 characters) and redirects to the bounded URL.
    const bounded = yield* page(`/en/rankings?search=${Str.repeat(5_000)("a")}`);
    expect(bounded.status).toBe(307);
    const long = yield* page(bounded.headers["location"] ?? "");
    expect(long.status).toBe(200);
    expect(
      Str.match(/<input[^>]*name="search"[^>]*>/u)(long.html).pipe(Option.map((match) => match[0])),
    ).toEqual(Option.some(expect.stringContaining(`value="${Str.repeat(100)("a")}"`)));
  }),
);

/** The data rows of the rankings table. */
const ROWS = "#rankings-results tr[data-ranking-row]";

/** The visible domain text of each row: the text of the row link, without the badge initial. */
const DOMAINS = `${ROWS} a[title] [data-ranking-domain]`;

/**
 * The viewports of the rankings browser tests. Each screen shows the industry, grade and sort
 * selects. Below 1024 px a button opens the category links. A wide screen hides them: the column
 * headers of the table sort there.
 */
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

/** A Chromium tab with the helpers of the rankings browser tests. */
const rankingsTab = (viewport: { readonly width: number; readonly height: number }) =>
  Effect.gen(function* () {
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    );
    const tab = yield* Effect.promise(() => browser.newPage({ viewport }));
    yield* loadThroughNode(tab);
    // The errors of the page explain a timeout of the steps below.
    const problems: Array<string> = [];
    tab.on("pageerror", (error) => problems.push(String(error)));
    tab.on("response", (response) => {
      if (response.status() >= 500) {
        problems.push(`${response.status()} ${response.url()}`);
      }
    });
    // Without a complete answer, `loadThroughNode` fails the request and the page gets no status.
    tab.on("requestfailed", (request) => {
      if (request.failure()?.errorText === "net::ERR_FAILED") {
        problems.push(`failed ${request.url()}`);
      }
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (problems.length > 0) {
          process.stderr.write(`page problems: ${Arr.join(problems, "\n")}\n`);
        }
      }),
    );
    /**
     * Waits until React committed the hydration of the element: before that, a select change has
     * no handler. The element has React props from the render; the root has a child after the
     * commit. The check runs in the page as text, so it needs no types of React.
     */
    const hydrated = (selector: string) =>
      Effect.promise(() =>
        tab.waitForFunction(
          `(selector) => {
          const element = document.querySelector(selector);
          const props = element !== null && Object.keys(element).some((key) => key.startsWith("__reactProps$"));
          const container = Object.keys(document).find((key) => key.startsWith("__reactContainer$"));
          return props && container !== undefined && document[container].stateNode.current.child !== null;
        }`,
          selector,
        ),
      );
    /**
     * Holds each request that the predicate selects until the returned effect opens the gate.
     * Each held request then goes on in its order. Two holds stack: a request that one hold does
     * not select goes on to the other.
     */
    const hold = (held: (request: Request) => boolean) =>
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const run = Effect.runPromiseWith(yield* Effect.context<never>());
        yield* Effect.promise(() =>
          tab.route("**/*", (route) =>
            run(
              Effect.andThen(
                held(route.request()) ? Deferred.await(gate) : Effect.void,
                Effect.promise(() => route.fallback()),
              ),
            ),
          ),
        );
        return { release: Deferred.succeed(gate, undefined) };
      });
    /** Opens a rankings view and waits for the hydration of the filter form. */
    const open = (url: string) =>
      Effect.andThen(
        Effect.promise(() => tab.goto(url, { waitUntil: "networkidle" })),
        hydrated("#rankings-sort"),
      );
    /**
     * On a phone, a button shows the category links below the selects. The click moves
     * the focus to the button, so a test checks the focus of the first render before this step.
     */
    const showFilters = Effect.gen(function* () {
      expect(viewport.width).toBeLessThan(1024);
      yield* Effect.promise(() => tab.click("#rankings-filters-toggle"));
      yield* Effect.promise(() => tab.locator("#rankings-sort").waitFor());
    });
    const focusOf = Effect.promise(() => tab.evaluate(() => document.activeElement?.id));
    /** The visible domain text of the shown rows, in order. */
    const domains = Effect.promise(() => tab.locator(DOMAINS).allTextContents());
    /** The visible state of each row domain: a hidden table holds the right text too. */
    const visibility = Effect.promise(() =>
      tab
        .locator(DOMAINS)
        .evaluateAll((texts) => Array.from(texts, (text) => text.checkVisibility())),
    );
    /** Waits until the rows show the domains, in order, and each row is visible. */
    const rowsOf = (expected: ReadonlyArray<string>) =>
      Effect.tryPromise(() =>
        tab.waitForFunction(
          // The function runs in the page, without Effect.
          (wanted) => {
            const texts = document.querySelectorAll(wanted.selector);
            if (texts.length !== wanted.domains.length) {
              return false;
            }
            for (const [index, text] of texts.entries()) {
              if (text.textContent !== wanted.domains[index] || !text.checkVisibility()) {
                return false;
              }
            }
            return true;
          },
          { selector: DOMAINS, domains: expected },
        ),
      ).pipe(
        Effect.catch(() =>
          Effect.map(Effect.all([domains, visibility]), ([shownRows, visible]) =>
            expect({ rows: shownRows, visible }).toEqual({
              rows: expected,
              visible: Arr.map(expected, () => true),
            }),
          ),
        ),
        Effect.asVoid,
      );
    /** The control value, the URL and the first rendered row: they explain a failed wait. */
    const stateOf = (selector: string) =>
      Effect.promise(() =>
        Promise.all([
          tab.inputValue(selector),
          tab.evaluate((rows) => document.querySelector(rows)?.textContent ?? "", ROWS),
        ]),
      ).pipe(
        Effect.map(([current, first]) => ({
          selector,
          current,
          url: tab.url(),
          first: Str.slice(0, 60)(Str.trim(first)),
        })),
      );
    /** Waits until the control shows the value. */
    const valueOf = (selector: string, value: string, timeout?: number) =>
      Effect.tryPromise(() =>
        tab.waitForFunction(
          (wanted) => {
            const element = document.querySelector(wanted.selector);
            return (
              (element instanceof HTMLSelectElement || element instanceof HTMLInputElement) &&
              element.value === wanted.value
            );
          },
          { selector, value },
          timeout === undefined ? {} : { timeout },
        ),
      ).pipe(
        Effect.catch(() =>
          Effect.map(stateOf(selector), (state) =>
            expect(state).toEqual({ ...state, current: value }),
          ),
        ),
        Effect.asVoid,
      );
    return { tab, open, showFilters, focusOf, valueOf, hold, domains, rowsOf };
  });

test(
  "the filter form navigates on the client and moves the focus to the results",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, open, showFilters, focusOf, valueOf } = yield* rankingsTab(PHONE);
    yield* open(`${websiteUrl}/en/rankings`);
    // The first render keeps the focus at the top of the page.
    expect(yield* focusOf).not.toBe("rankings-results");
    yield* showFilters;
    // A select change keeps the focus on the select (WCAG 3.2.2).
    yield* Effect.promise(() => tab.focus("#rankings-sort"));
    yield* Effect.promise(() => tab.selectOption("#rankings-sort", "domain"));
    yield* Effect.promise(() => tab.waitForURL(/sort=domain/u));
    expect(yield* focusOf).toBe("rankings-sort");
    // A link moves the focus to the results.
    yield* Effect.promise(() =>
      tab.locator("#category-filter a", { hasText: "Agent interfaces" }).click(),
    );
    yield* Effect.promise(() => tab.waitForURL(/category=agent-interfaces/u));
    yield* Effect.promise(() =>
      tab.waitForFunction(() => document.activeElement?.id === "rankings-results"),
    );
    // The back button shows the parameters of the view in the controls.
    yield* Effect.promise(() => tab.goBack());
    yield* Effect.promise(() => tab.waitForURL(/sort=domain$/u));
    yield* Effect.promise(() => tab.goBack());
    yield* Effect.promise(() => tab.waitForURL(/\/en\/rankings$/u));
    yield* valueOf("#rankings-sort", "score_desc");
    yield* Effect.promise(() => tab.fill("#rankings-search", "site-0"));
    yield* Effect.promise(() => tab.waitForURL(/search=site-0/u));
    yield* Effect.promise(() =>
      tab.waitForFunction((rows) => document.querySelectorAll(rows).length === 9, ROWS),
    );
    expect(yield* focusOf).toBe("rankings-search");
    // "Show all websites" of an empty result resets the controls.
    yield* open(`${websiteUrl}/en/rankings?search=zzzz&grade=high`);
    yield* Effect.promise(() => tab.getByText("Show all websites").click());
    yield* Effect.promise(() => tab.waitForURL(/\/en\/rankings$/u));
    yield* valueOf("#grade-filter", "all");
  }).pipe(Effect.scoped),
);

test(
  "a phone without JavaScript shows the category links and opens a category view",
  Effect.gen(function* () {
    // Issue 332: without JavaScript the category button is hidden, and the table hides its
    // category headers below 1024 px. The category links must show, as the selects do.
    const { websiteUrl } = yield* context;
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    );
    const tab = yield* Effect.promise(() =>
      browser.newPage({ viewport: PHONE, javaScriptEnabled: false }),
    );
    yield* loadThroughNode(tab);
    yield* Effect.promise(() => tab.goto(`${websiteUrl}/en/rankings`));
    expect(yield* Effect.promise(() => tab.locator("#rankings-filters-toggle").isVisible())).toBe(
      false,
    );
    const link = tab.locator("#category-filter a", { hasText: "Agent interfaces" });
    expect(yield* Effect.promise(() => link.isVisible())).toBe(true);
    yield* Effect.promise(() => link.click());
    yield* Effect.promise(() => tab.waitForURL(/category=agent-interfaces/u));
    expect(yield* Effect.promise(() => tab.locator(ROWS).count())).toBeGreaterThan(0);
  }).pipe(Effect.scoped),
);

test(
  "the controls show the view after a back step that overtakes a select change",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, open, showFilters, valueOf, hold } = yield* rankingsTab(PHONE);
    yield* open(`${websiteUrl}/en/rankings`);
    yield* showFilters;
    // Each load of a view waits until the test opens the gate, so the select change and the back
    // step overlap. Only the last navigation shows a view: the default view again.
    const { release } = yield* hold((request) => Str.includes("/_serverFn/")(request.url()));
    yield* Effect.promise(() => tab.selectOption("#rankings-sort", "domain"));
    yield* Effect.promise(() => tab.waitForURL(/sort=domain/u));
    yield* Effect.promise(() => tab.goBack());
    yield* Effect.promise(() => tab.waitForURL(/\/en\/rankings$/u));
    yield* release;
    // One render after the last load. Before the fix, the select kept "domain" for good.
    yield* valueOf("#rankings-sort", "score_desc", 5_000);
  }).pipe(Effect.scoped),
);

test(
  "a select change before the hydration applies after it",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    // Each screen shows the grade select without JavaScript.
    const { tab, valueOf, hold, rowsOf } = yield* rankingsTab(DESKTOP);
    // The scripts wait, so the visitor changes the select of the server HTML. The load of the
    // chosen view waits too, so the test sees the form while the navigation runs.
    const scripts = yield* hold((request) => request.resourceType() === "script");
    const loads = yield* hold((request) => Str.includes("/_serverFn/")(request.url()));
    yield* Effect.promise(() =>
      tab.goto(`${websiteUrl}/en/rankings`, { waitUntil: "domcontentloaded" }),
    );
    const entries = Effect.promise(() => tab.evaluate(() => history.length));
    const before = yield* entries;
    yield* Effect.promise(() => tab.selectOption("#grade-filter", "high"));
    yield* scripts.release;
    // Before the fix, the select showed "high" and the list kept every grade.
    yield* Effect.promise(() => tab.waitForURL(/grade=high/u));
    // The choice replaces the history entry: the browser can also restore a form value.
    expect(yield* entries).toBe(before);
    // While the view loads, the select keeps the choice of the visitor.
    expect(yield* Effect.promise(() => tab.inputValue("#grade-filter"))).toBe("high");
    yield* loads.release;
    // The list shows only the websites of the high band (75 and up), in the score order.
    yield* rowsOf(
      shown(
        Arr.take(
          Arr.filter(byScore, (domain) => (siteOf(visibleDomain(domain))?.score ?? 0) >= 75),
          25,
        ),
      ),
    );
    yield* valueOf("#grade-filter", "high");
  }).pipe(Effect.scoped),
);

test(
  "the back button resets the search text, also with the focus in the search field",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, open, showFilters, focusOf, valueOf } = yield* rankingsTab(PHONE);
    yield* open(`${websiteUrl}/en/rankings`);
    yield* showFilters;
    // A select change makes a history step; the search then replaces that step.
    yield* Effect.promise(() => tab.selectOption("#rankings-sort", "domain"));
    yield* Effect.promise(() => tab.waitForURL(/sort=domain/u));
    yield* Effect.promise(() => tab.fill("#rankings-search", "site-0"));
    yield* Effect.promise(() => tab.waitForURL(/search=site-0/u));
    yield* Effect.promise(() =>
      tab.waitForFunction((rows) => document.querySelectorAll(rows).length === 9, ROWS),
    );
    yield* Effect.promise(() => tab.goBack());
    yield* Effect.promise(() => tab.waitForURL(/\/en\/rankings$/u));
    expect(yield* focusOf).toBe("rankings-search");
    // Before the fix, the field kept "site-0" over the list of all websites.
    yield* valueOf("#rankings-search", "", 5_000);
  }).pipe(Effect.scoped),
);

test(
  "Back cancels a search that still waits for the typing pause",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, open, showFilters, valueOf, domains } = yield* rankingsTab(PHONE);
    const initial = `${websiteUrl}/en/rankings?search=site-10`;
    const rows = tab.locator(DOMAINS);
    yield* Effect.promise(() => tab.clock.install());
    yield* open(initial);
    yield* showFilters;
    yield* Effect.promise(() => tab.selectOption("#rankings-sort", "domain"));
    yield* Effect.promise(() => tab.waitForURL(/sort=domain/u));
    yield* Effect.promise(() => tab.fill("#rankings-search", "site-20"));
    yield* Effect.promise(() => rows.filter({ hasText: ordinaryDomain(20) }).waitFor());
    const pauseAt = (yield* Clock.currentTimeMillis) + 1_000;
    yield* Effect.promise(() => tab.clock.pauseAt(pauseAt));
    yield* Effect.promise(() => tab.fill("#rankings-search", "site-30"));
    yield* Effect.promise(() => tab.focus("#rankings-sort"));
    yield* Effect.promise(() => tab.goBack());
    yield* Effect.promise(() => tab.waitForURL(initial));
    // Advance past the 300 ms search delay before checking the restored entry.
    yield* Effect.promise(() => tab.clock.runFor(301));
    yield* Effect.promise(() => tab.clock.resume());
    expect(tab.url()).toBe(initial);
    yield* Effect.promise(() => rows.filter({ hasText: ordinaryDomain(10) }).waitFor());
    yield* valueOf("#rankings-search", "site-10");
    yield* valueOf("#rankings-sort", "score_desc");
    expect(yield* domains).toEqual([ordinaryDomain(10)]);
  }).pipe(Effect.scoped),
);

const pair = "/en/compare/ready.fixture.test/twin.fixture.test";

/** The first `<form>` start tag that contains the text, whatever the order of its attributes. */
const formTag = (html: string, text: string): string =>
  Arr.findFirst(Array.from(Str.matchAll(/<form[^>]*>/gu)(html)), (match) =>
    Str.includes(text)(match[0]),
  ).pipe(
    Option.map((match) => match[0]),
    Option.getOrElse(() => ""),
  );

test(
  "the compare form shows field errors and goes on to the pair of two valid domains",
  Effect.gen(function* () {
    const empty = yield* page("/en/compare");
    expect(empty.status).toBe(200);
    const form = formTag(empty.html, "compare-form");
    expect(form).toContain('method="get"');
    expect(form).toContain('action="/en/compare"');
    const invalid = yield* page("/en/compare?domain_a=&domain_b=ready.fixture.test");
    expect(invalid.status).toBe(200);
    expect(invalid.html).toContain("Please enter a URL");
    expect(invalid.html).toContain('content="noindex, follow"');
    const same = yield* page("/nl/compare/ready.fixture.test/https%3A%2F%2Fwww.ready.fixture.test");
    expect(same.html).toContain("Vul twee verschillende domeinen in");
    const valid = yield* page(
      `/en/compare?domain_a=${encodeURIComponent("https://www.ready.fixture.test/x")}&domain_b=twin.fixture.test`,
    );
    expect(valid.status).toBe(302);
    expect(valid.headers["location"]).toBe(pair);
    const prefilled = yield* page("/en/compare/HTTPS%3A%2F%2Fwww.Ready.fixture.test%2Fpath");
    expect(prefilled.html).toContain('value="ready.fixture.test"');
    // The seeded scans have no R2 document, so the comparison fails: 503, not indexed, not cached.
    const failed = yield* page("/en/compare/site-01.example/site-02.example");
    expect(failed.status).toBe(503);
    expect(failed.html).toContain('content="noindex, follow"');
    expect(failed.headers["cache-control"]).toBe("max-age=0, private, must-revalidate");
    const hostile = yield* page(
      `/en/compare/${encodeURIComponent("<script>x</script>")}/b.example`,
    );
    expect(hostile.status).toBe(200);
    expect(hostile.html).not.toContain("<script>x</script>");
  }),
);

test(
  "the compare page starts the missing scans with a same-site POST and then compares",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const pending = yield* page(pair);
    expect(pending.status).toBe(200);
    expect(pending.html).toContain("Not scanned yet");
    const start = formTag(pending.html, `action="${pair}"`);
    expect(start).toContain('method="post"');
    const foreign = yield* send(
      HttpClientRequest.post(`${websiteUrl}${pair}`).pipe(
        HttpClientRequest.setHeader("origin", "https://evil.example"),
      ),
    );
    expect(foreign.status).toBe(403);
    const started = yield* send(
      HttpClientRequest.post(`${websiteUrl}${pair}`).pipe(
        HttpClientRequest.setHeader("origin", websiteUrl),
      ),
    );
    expect(started.status).toBe(303);
    expect(started.headers["location"]).toBe(pair);
    const running = yield* page(pair);
    expect(running.html).toMatch(/http-equiv="refresh" content="5"|id="compare-overview"/u);
    const compared = yield* page(pair).pipe(
      Effect.filterOrFail((result) => Str.includes('id="compare-overview"')(result.html)),
      Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 90 }),
      Effect.orDie,
    );
    expect(compared.status).toBe(200);
    expect(compared.html).toContain("ready.fixture.test vs twin.fixture.test");
    expect(compared.html).toContain(
      '<link rel="canonical" href="https://isagentready.com/en/compare/ready.fixture.test/twin.fixture.test"',
    );
    expect(compared.html).toContain('"@type":"BreadcrumbList"');
    expect(compared.html).toContain('href="/en/compare/twin.fixture.test/ready.fixture.test"');
    expect(compared.html).toContain("<details");
    expect(compared.html).not.toContain('http-equiv="refresh"');
  }),
  { timeout: 300_000 },
);

test(
  "a comparison of methodology 2027-01 shows the category cards without a radar",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    );
    const tab = yield* Effect.promise(() => browser.newPage());
    yield* loadThroughNode(tab);
    // The errors of the page explain a timeout of the steps below.
    const problems: Array<string> = [];
    tab.on("pageerror", (error) => problems.push(String(error)));
    tab.on("response", (response) => {
      if (response.status() >= 500) {
        problems.push(`${response.status()} ${response.url()}`);
      }
    });
    // Without a complete answer, `loadThroughNode` fails the request and the page gets no status.
    tab.on("requestfailed", (request) => {
      if (request.failure()?.errorText === "net::ERR_FAILED") {
        problems.push(`failed ${request.url()}`);
      }
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (problems.length > 0) {
          process.stderr.write(`page problems: ${Arr.join(problems, "\n")}\n`);
        }
      }),
    );
    yield* Effect.promise(() => tab.goto(`${websiteUrl}${pair}`, { waitUntil: "networkidle" }));
    // The first category is open. A click on the second one opens it too.
    const open = tab.locator("#compare-results details[open]");
    expect(yield* Effect.promise(() => open.count())).toBe(1);
    yield* Effect.promise(() => tab.locator("#compare-results summary").nth(1).click());
    expect(yield* Effect.promise(() => open.count())).toBe(2);
    // Methodology 2027-01 has four categories: a radar would be a diamond, or a triangle without
    // Agent interfaces. The comparison shows the category cards only.
    expect(yield* Effect.promise(() => tab.locator("#compare-radar").count())).toBe(0);
    expect(
      yield* Effect.promise(() => tab.locator("#compare-results h3").allTextContents()),
    ).toEqual(["Access and discovery", "Readable content", "Interaction", "Agent interfaces"]);
    expect(problems).toEqual([]);
  }).pipe(Effect.scoped),
);
