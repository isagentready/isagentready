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

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { websiteUrl };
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

/** A Chromium tab that records each hydration error and each uncaught error of the page. */
const hydrationTab = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (opened) => Effect.promise(() => opened.close()),
  );
  const tab = yield* Effect.promise(() => browser.newPage());
  const errors: Array<string> = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  tab.on("console", (message) => {
    if (message.type() === "error" && /418|hydrat/iu.test(message.text())) {
      errors.push(message.text());
    }
  });
  /** Holds each request that the predicate selects until the returned effect opens the gate. */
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
  return { tab, errors, hold };
});

/** The text of each `<h1>` of the page. */
const headings = (tab: Page) => Effect.promise(() => tab.locator("h1").allInnerTexts());

/** The heading of a page after a plain load and the hydration. */
const headingOf = (tab: Page, url: string) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => tab.goto(url, { waitUntil: "networkidle" }));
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
const navigate = (tab: Page, href: string) =>
  Effect.promise(() =>
    tab.evaluate((target) => {
      // TanStack Router puts the browser router on `window`.
      const router: unknown = Reflect.get(window, "__TSR_ROUTER__");
      const go: unknown =
        typeof router === "object" && router !== null ? Reflect.get(router, "navigate") : undefined;
      if (typeof go !== "function") {
        return false;
      }
      void Reflect.apply(go, router, [{ href: target }]);
      return true;
    }, href),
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
}) =>
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors, hold } = yield* hydrationTab;
    const expected = yield* headingOf(tab, `${websiteUrl}${options.from}`);
    const init = options.init;
    if (init !== undefined) {
      yield* Effect.promise(() => tab.addInitScript(init));
    }
    yield* Effect.promise(() =>
      tab.goto(`${websiteUrl}${options.from}`, { waitUntil: "networkidle" }),
    );
    yield* navigate(tab, options.to);
    yield* Effect.promise(() => tab.waitForURL(`${websiteUrl}${options.to}`));
    yield* Effect.promise(() => tab.waitForLoadState("networkidle"));
    const { release } = yield* hold(options.held);
    if (options.longWait === true) {
      yield* Effect.promise(() => tab.clock.install());
    }
    yield* Effect.promise(() => tab.reload({ waitUntil: "commit" }));
    yield* Effect.promise(() => tab.locator("h1").first().waitFor({ state: "attached" }));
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
  "a Back during a hydration of more than 30 seconds shows the page of the new URL",
  Effect.gen(function* () {
    // Before the fix, a timer ended the hydration after 30 seconds: React error 418.
    const { errors } = yield* backDuringHydration({
      from: "/en/privacy",
      to: "/en/about",
      held: routeChunk("about"),
      longWait: true,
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
  "a router navigation during the hydration shows only the page of the new URL",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const { tab, errors, hold } = yield* hydrationTab;
    const expected = yield* headingOf(tab, `${websiteUrl}/en/contact`);
    const { release } = yield* hold(routeChunk("about"));
    yield* Effect.promise(() => tab.goto(`${websiteUrl}/en/about`, { waitUntil: "commit" }));
    yield* Effect.promise(() => tab.waitForFunction(() => Reflect.has(window, "__TSR_ROUTER__")));
    yield* navigate(tab, "/en/contact");
    yield* release;
    // Before the fix, the page showed the About heading and the Contact heading.
    yield* shows(tab, expected);
    expect(tab.url()).toBe(`${websiteUrl}/en/contact`);
    expect(errors).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);
