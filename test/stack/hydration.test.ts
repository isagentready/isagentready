/**
 * History and locale changes while a page hydrates, in Chromium against the production build of
 * the website in local workerd. A test holds the scripts or a route chunk of the page, so the
 * visitor or a script acts before the hydration ends. Issues 192, 193 and 194.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { chromium, type Page, type Request } from "playwright";
import Stack from "../../alchemy.run.ts";
import { startGate } from "./support/gate.ts";
import { navigate as navigatePage } from "./support/navigate.ts";
import { loadThroughNode } from "./support/nodeNetwork.ts";

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    ).pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { websiteUrl, browser };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

/** The route chunk of a page of the build, for example `/assets/about-<hash>.js`. */
const routeChunk =
  (name: string) =>
  (request: Request): boolean =>
    Str.includes(`/assets/${name}-`)(request.url());

const isScript = (request: Request): boolean => request.resourceType() === "script";

/** A Chromium tab in an isolated browser context that records hydration and uncaught errors. */
const hydrationTab = Effect.gen(function* () {
  const { browser } = yield* context;
  const browserContext = yield* Effect.acquireRelease(
    Effect.promise(() => browser.newContext()),
    (opened) => Effect.promise(() => opened.close()),
  );
  const tab = yield* Effect.promise(() => browserContext.newPage());
  // Before `hold`, so a held request also goes through Node after the release.
  yield* loadThroughNode(tab);
  const errors: Array<string> = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  tab.on("console", (message) => {
    if (message.type() === "error" && /418|hydrat/iu.test(message.text())) {
      errors.push(message.text());
    }
  });
  /**
   * Holds each request that the predicate selects until the returned effect opens the gate. The
   * release checks that the gate held a request: else the page hydrated without a wait, and the
   * test proves nothing.
   */
  const hold = (held: (request: Request) => boolean) =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const run = Effect.runPromiseWith(yield* Effect.context<never>());
      let matched = 0;
      yield* Effect.promise(() =>
        tab.route("**/*", (route) => {
          const isHeld = held(route.request());
          matched += isHeld ? 1 : 0;
          return run(
            Effect.andThen(
              isHeld ? Deferred.await(gate) : Effect.void,
              Effect.promise(() => route.fallback()),
            ),
          );
        }),
      );
      return {
        release: Effect.andThen(
          Effect.sync(() => expect(matched).toBeGreaterThan(0)),
          Deferred.succeed(gate, undefined),
        ),
      };
    });
  return { tab, errors, hold };
});

/** The text of each `<h1>` of the page. */
const headings = (tab: Page) => Effect.promise(() => tab.locator("h1").allInnerTexts());

/** The heading of a page after a plain load and the hydration. */
const headingOf = (tab: Page, url: string) =>
  Effect.gen(function* () {
    yield* navigatePage(tab, url, { waitUntil: "networkidle" });
    const [heading] = yield* headings(tab);
    return heading ?? "";
  });

/** Waits until the page shows one `<h1>` with the text, and the network is idle. */
const shows = (tab: Page, heading: string) =>
  Effect.gen(function* () {
    yield* Effect.promise(() =>
      tab.waitForFunction(
        // A function, not a string: the CSP of the site refuses `eval`.
        (text) => {
          const found = Array.from(document.querySelectorAll("h1"), (element) => element.innerText);
          return found.length === 1 && found[0] === text;
        },
        heading,
        { timeout: 15_000 },
      ),
    );
    yield* Effect.promise(() => tab.waitForLoadState("networkidle"));
  });

/** Starts a client navigation of the router in the page. The test does not wait for it. */
const navigate = (tab: Page, target: string | { readonly search: Record<string, string> }) =>
  Effect.promise(() =>
    tab.evaluate((options) => {
      // TanStack Router puts the browser router on `window`.
      const router: unknown = Reflect.get(window, "__TSR_ROUTER__");
      const go: unknown =
        typeof router === "object" && router !== null ? Reflect.get(router, "navigate") : undefined;
      if (typeof go !== "function") {
        return false;
      }
      void Reflect.apply(go, router, [typeof options === "string" ? { href: options } : options]);
      return true;
    }, target),
  ).pipe(Effect.map((started) => expect(started).toBe(true)));

/**
 * Opens `from`, does a client navigation to `to`, and loads `to` again with the held requests.
 * Then it does a Back to `from` in the same document, before the hydration.
 */
const backDuringHydration = (options: {
  readonly from: string;
  readonly to: string;
  readonly held: (request: Request) => boolean;
  /** Fakes the clock of the page and moves it 31 seconds on between the Back and the release. */
  readonly longWait?: true;
  /** A script that runs before each document of the page. */
  readonly init?: () => void;
  /** Does the Back after the router read the location of the history. */
  readonly afterRouterStart?: true;
}) =>
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors, hold } = yield* hydrationTab;
    const expected = yield* headingOf(tab, `${websiteUrl}${options.from}`);
    const init = options.init;
    if (init !== undefined) {
      yield* Effect.promise(() => tab.addInitScript(init));
    }
    yield* navigatePage(tab, `${websiteUrl}${options.from}`, { waitUntil: "networkidle" });
    yield* navigate(tab, options.to);
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}${options.to}`));
    yield* Effect.promise(() => tab.waitForLoadState("networkidle"));
    const { release } = yield* hold(options.held);
    if (options.longWait === true) {
      yield* Effect.promise(() => tab.clock.install());
    }
    yield* Effect.promise(() => tab.reload({ waitUntil: "commit" }));
    yield* Effect.promise(() => tab.locator("h1").first().waitFor({ state: "attached" }));
    if (options.afterRouterStart === true) {
      yield* Effect.promise(() => tab.waitForFunction(() => Reflect.has(window, "__TSR_ROUTER__")));
      // The held route chunk stops the hydration, so the Back comes before its end.
      yield* Effect.promise(() => tab.waitForTimeout(500));
    }
    yield* Effect.promise(() =>
      tab.evaluate(() => {
        Reflect.set(window, "sameDocument", true);
      }),
    );
    yield* Effect.promise(() => tab.evaluate(() => history.back()));
    yield* Effect.promise(() =>
      tab.waitForURL(`${websiteUrl}${options.from}`, { waitUntil: "commit" }),
    );
    // A Back to an entry of another document would load that document: then the test proves nothing.
    expect(
      yield* Effect.promise(() => tab.evaluate(() => Reflect.get(window, "sameDocument"))),
    ).toBe(true);
    if (options.longWait === true) {
      yield* Effect.promise(() => tab.clock.runFor(31_000));
    }
    yield* release;
    yield* shows(tab, expected);
    expect(tab.url()).toBe(`${websiteUrl}${options.from}`);
    const lang = yield* Effect.promise(() => tab.getAttribute("html", "lang"));
    return { errors: [...errors], lang };
  }).pipe(Effect.scoped);

test(
  "the hydration history of the router stays for more than 30 seconds: a Back then shows the page of the new URL",
  Effect.gen(function* () {
    // The test guards two things: the router uses the hydration history, and no timer ends the
    // hydration. Before the fix, a timer ended it after 30 seconds. The history then reported the
    // URL of the browser. The locale follows the history, so React hydrated the English HTML with
    // Dutch text: React error 418. A Back to a page in the same locale does not show this fault.
    const { errors } = yield* backDuringHydration({
      from: "/nl/privacy",
      to: "/en/about",
      held: routeChunk("about"),
      longWait: true,
      // Without the router, the clock moves before a timer exists.
      afterRouterStart: true,
    });
    expect(errors).toEqual([]);
  }),
  { timeout: 180_000 },
);

test(
  "a Back during the hydration in a browser without a navigation entry shows the page of the new URL",
  Effect.gen(function* () {
    // Before the fix, the history then reported the URL of the browser: React error 418.
    const { errors } = yield* backDuringHydration({
      from: "/en/privacy",
      to: "/en/about",
      held: routeChunk("about"),
      init: () => {
        Performance.prototype.getEntriesByType = () => [];
      },
    });
    expect(errors).toEqual([]);
  }),
  { timeout: 180_000 },
);

test(
  "a Back to the other locale during the hydration shows the page in that locale",
  Effect.gen(function* () {
    // Before the fix, the locale followed the URL of the browser, and React hydrated the English
    // HTML with Dutch text: React error 418.
    const { errors, lang } = yield* backDuringHydration({
      from: "/nl/privacy",
      to: "/en/about",
      held: isScript,
    });
    expect(errors).toEqual([]);
    expect(lang).toBe("nl");
  }),
  { timeout: 180_000 },
);

test(
  "a Back during the hydration of the home page shows the page of the new URL",
  Effect.gen(function* () {
    // Before the fix, the Back changed the key of the history state during the hydration. The
    // router then loaded the home route again. The loader of the client gave a promise for the
    // live sections, and React hydrated the server HTML with a Suspense boundary: React error 418.
    // Issue 230.
    const { errors } = yield* backDuringHydration({
      from: "/en/audits",
      to: "/en/",
      // The build names the chunk of the home route after its folder, `$locale`.
      held: routeChunk("_locale"),
      afterRouterStart: true,
    });
    expect(errors).toEqual([]);
  }),
  { timeout: 180_000 },
);

/**
 * Opens `path` with its About route chunk held, so the page waits for the hydration. Then it
 * runs `act` in that wait and releases the chunk. `act` can wait for the router in the page.
 */
const actDuringHydration = (path: string, act: (tab: Page) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors, hold } = yield* hydrationTab;
    const { release } = yield* hold(routeChunk("about"));
    yield* navigatePage(tab, `${websiteUrl}${path}`, { waitUntil: "commit" });
    yield* Effect.promise(() => tab.waitForFunction(() => Reflect.has(window, "__TSR_ROUTER__")));
    yield* act(tab);
    yield* release;
    return { tab, errors };
  });

/** Runs a step in a later task of the page: after the microtasks of the step before it. */
const laterTask = (tab: Page) => Effect.promise(() => tab.waitForTimeout(50));

test(
  "a router navigation during the hydration shows only the page of the new URL",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const expected = yield* headingOf(plain, `${websiteUrl}/en/contact`);
    const { tab, errors } = yield* actDuringHydration("/en/about", (page) =>
      navigate(page, "/en/contact"),
    );
    // Before the fix, the page showed the About heading and the Contact heading.
    yield* shows(tab, expected);
    expect(tab.url()).toBe(`${websiteUrl}/en/contact`);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "a router navigation during the hydration of a URL with an encoded space reaches its page",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const expected = yield* headingOf(plain, `${websiteUrl}/en/contact`);
    // The server can write the query as `?q=hello+world`. The same query must not count as a
    // traversal of the visitor.
    const { tab, errors } = yield* actDuringHydration("/en/about?q=hello%20world", (page) =>
      navigate(page, "/en/contact"),
    );
    yield* shows(tab, expected);
    expect(tab.url()).toBe(`${websiteUrl}/en/contact`);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "the last router navigation during the hydration wins, also a navigation to the loaded page",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const expected = yield* headingOf(plain, `${websiteUrl}/en/about`);
    const { tab, errors } = yield* actDuringHydration("/en/about", (page) =>
      Effect.gen(function* () {
        yield* navigate(page, "/en/contact");
        yield* laterTask(page);
        yield* navigate(page, "/en/about");
      }),
    );
    yield* shows(tab, expected);
    yield* Effect.promise(() => tab.waitForTimeout(500));
    expect(tab.url()).toBe(`${websiteUrl}/en/about`);
    expect(yield* headings(tab)).toEqual([expected]);
    // The first navigation made its own entry: the test fails when both navigations are lost.
    yield* Effect.promise(() => tab.evaluate(() => history.back()));
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}/en/contact`));
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "two router navigations during the hydration make two history entries",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const contact = yield* headingOf(plain, `${websiteUrl}/en/contact`);
    const privacy = yield* headingOf(plain, `${websiteUrl}/en/privacy`);
    const { tab, errors } = yield* actDuringHydration("/en/about", (page) =>
      Effect.gen(function* () {
        yield* navigate(page, "/en/contact");
        yield* laterTask(page);
        yield* navigate(page, "/en/privacy");
      }),
    );
    yield* shows(tab, privacy);
    expect(tab.url()).toBe(`${websiteUrl}/en/privacy`);
    yield* Effect.promise(() => tab.evaluate(() => history.back()));
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}/en/contact`));
    yield* shows(tab, contact);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "a Back to another fragment during the hydration wins over a router navigation",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors, hold } = yield* hydrationTab;
    const about = yield* headingOf(tab, `${websiteUrl}/en/about`);
    yield* navigate(tab, "/en/about#team");
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}/en/about#team`));
    yield* navigate(tab, "/en/about#faq");
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}/en/about#faq`));
    const { release } = yield* hold(routeChunk("about"));
    yield* Effect.promise(() => tab.reload({ waitUntil: "commit" }));
    yield* Effect.promise(() => tab.waitForFunction(() => Reflect.has(window, "__TSR_ROUTER__")));
    yield* navigate(tab, "/en/contact");
    yield* laterTask(tab);
    yield* Effect.promise(() => tab.evaluate(() => history.back()));
    yield* Effect.promise(() =>
      tab.waitForURL(`${websiteUrl}/en/about#team`, { waitUntil: "commit" }),
    );
    yield* release;
    yield* shows(tab, about);
    yield* Effect.promise(() => tab.waitForTimeout(500));
    expect(tab.url()).toBe(`${websiteUrl}/en/about#team`);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "a navigation during the hydration that redirects does not stop the navigations after it",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const blog = yield* headingOf(plain, `${websiteUrl}/en/blog`);
    const privacy = yield* headingOf(plain, `${websiteUrl}/en/privacy`);
    // The blog loader redirects the first page to `/en/blog`.
    const { tab, errors } = yield* actDuringHydration("/en/about", (page) =>
      navigate(page, "/en/blog?page=1"),
    );
    yield* shows(tab, blog);
    expect(tab.url()).toBe(`${websiteUrl}/en/blog`);
    yield* navigate(tab, "/en/privacy");
    yield* shows(tab, privacy);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "a held navigation starts from the location after the navigations before it",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors } = yield* actDuringHydration("/en/about", (page) =>
      Effect.gen(function* () {
        yield* navigate(page, "/en/contact");
        yield* laterTask(page);
        yield* navigate(page, { search: { ref: "test" } });
      }),
    );
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}/en/contact?ref=test`));
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);

test(
  "a router navigation during the hydration of a path with a double slash reaches its page",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab: plain } = yield* hydrationTab;
    const expected = yield* headingOf(plain, `${websiteUrl}/en/contact`);
    // The Worker renders `/en/about` for `/en//about` without a redirect: no traversal.
    const { tab, errors } = yield* actDuringHydration("/en//about", (page) =>
      navigate(page, "/en/contact"),
    );
    yield* shows(tab, expected);
    expect(tab.url()).toBe(`${websiteUrl}/en/contact`);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);
