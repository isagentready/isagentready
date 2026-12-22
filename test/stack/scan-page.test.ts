import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpBody from "effect/http/HttpBody";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { ReportV4 } from "../../packages/report/src/next/report-v4.ts";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { chromium, type Browser, type Page as BrowserPage } from "playwright";
import Stack from "../../alchemy.run.ts";
import { olderScan } from "../../packages/scan-page/test/fixtures.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";
import { navigate } from "./support/navigate.ts";
import { cancelScan, getScan, postScan, recordProgress } from "./support/scanClient.ts";
import type { ScanProgressState } from "../../packages/scan-progress/src/client.ts";

/**
 * The scan page of the web app in local workerd and Docker, from the scan form to the rendered
 * result. Each scan goes to a fixture site inside the scan runner container (`*.fixture.test`).
 * The pages go through the pipeline of the web app, so the forward of the API paths, the service
 * binding and the progress socket are part of each test.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    yield* Test.getWhenReady(`${websiteUrl}/health`);
    return { apiUrl, websiteUrl, gate };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

type Page = { readonly status: number; readonly location: string | null; readonly html: string };

/** Sends a request without following a redirect, as a form post of a browser needs to show. */
const send = (request: HttpClientRequest.HttpClientRequest): Effect.Effect<Page> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(request);
    return {
      status: response.status,
      location: response.headers["location"] ?? null,
      html: yield* response.text,
    };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    // `fetch` follows a redirect itself; the tests read the 303 of a form post.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

const fetchPage = (
  url: string,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<Page> =>
  send(HttpClientRequest.get(url).pipe(HttpClientRequest.setHeaders(headers)));

/** A form post of a page, as a browser without JavaScript sends it. */
const postForm = (
  websiteUrl: string,
  path: string,
  fields: Readonly<Record<string, string>>,
  origin: string = websiteUrl,
): Effect.Effect<Page> =>
  send(
    HttpClientRequest.post(`${websiteUrl}${path}`).pipe(
      HttpClientRequest.setHeader("origin", origin),
      HttpClientRequest.setBody(HttpBody.urlParams(new URLSearchParams(fields))),
    ),
  );

const textField = (body: Readonly<Record<string, unknown>>, key: string): string => {
  const value = body[key];
  return typeof value === "string" ? value : "";
};

/** The id of the running scan of a domain. The poll answer of a canceled scan has no id. */
const scanIdOf = (apiUrl: string, domain: string): Effect.Effect<string> =>
  Effect.flatMap(getScan(apiUrl, domain), (response) => {
    const id = textField(response.body, "id");
    // An empty id would subscribe to `/scans//progress` and spend the burst limit of the lane.
    return id === ""
      ? Effect.die(`no scan id for ${domain} (${response.status})`)
      : Effect.succeed(id);
  });

/** Waits for the end of one scan on its progress socket. */
const scanEndOf = (apiUrl: string, scanId: string): Effect.Effect<ScanProgressState> =>
  Effect.gen(function* () {
    const progress = yield* recordProgress(apiUrl, scanId);
    const last = yield* progress.finished;
    yield* progress.close;
    return last;
  });

/**
 * Waits for the end of the latest scan of a domain on its progress socket. A container start
 * can take minutes on a loaded machine, so the wait follows the scan state and has no time
 * limit of its own; the test timeout of the lane is the only bound.
 */
const scanEnd = (apiUrl: string, domain: string): Effect.Effect<ScanProgressState> =>
  Effect.flatMap(scanIdOf(apiUrl, domain), (scanId) => scanEndOf(apiUrl, scanId));

/** Waits on the progress socket until the latest scan of a domain reaches a phase. */
const scanPhase = (
  apiUrl: string,
  domain: string,
  phase: ScanProgressState["phase"],
): Effect.Effect<ScanProgressState> =>
  Effect.gen(function* () {
    const progress = yield* recordProgress(apiUrl, yield* scanIdOf(apiUrl, domain));
    const state = yield* progress.seen((candidate) => candidate.phase === phase);
    yield* progress.close;
    return state;
  });

/**
 * The time that a page in Chromium has to show a state after the scan reached it. The page
 * reacts to the socket, or to the polling fallback after 8 s; no container start is inside it.
 */
const PAGE_REACTION_MS = 60_000;

const launch: Effect.Effect<Browser, never, Scope.Scope> = Effect.acquireRelease(
  Effect.promise(() => chromium.launch()),
  (browser) => Effect.promise(() => browser.close()),
);

const openPage = (browser: Browser, url: string): Effect.Effect<BrowserPage> =>
  Effect.gen(function* () {
    const page = yield* Effect.promise(() => browser.newPage());
    yield* navigate(page, url);
    return page;
  });

/** Waits for a selector. `false` when it does not appear in time. */
const appears = (page: BrowserPage, selector: string, timeout: number): Effect.Effect<boolean> =>
  Effect.promise(() =>
    page.waitForSelector(selector, { timeout }).then(
      () => true,
      () => false,
    ),
  );

test(
  "a visitor without JavaScript starts a scan with the form and reads the result",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const posted = yield* postForm(websiteUrl, "/en/scan", { "scan[url]": "site-31.fixture.test" });
    expect(posted.status).toBe(303);
    expect(posted.location).toBe("/en/scan/site-31.fixture.test");
    const scanId = yield* scanIdOf(apiUrl, "site-31.fixture.test");
    // The progress socket of the web origin goes to the API Worker through the pipeline.
    const progress = yield* recordProgress(websiteUrl, scanId);
    const first = yield* fetchPage(`${websiteUrl}/en/scan/site-31.fixture.test`);
    expect(first.status).toBe(200);
    if (!Str.includes('id="completed-result"')(first.html)) {
      expect(first.html).toContain("Scanning");
      expect(first.html).toContain('http-equiv="refresh"');
      expect(first.html).toContain('content="noindex, follow"');
    }
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last.phase).toBe("completed");
    expect(Arr.some(progress.states, (state) => state.message === "Fetching page...")).toBe(true);
    // The scan is complete in D1, so the next page view shows the result.
    const result = yield* fetchPage(`${websiteUrl}/en/scan/site-31.fixture.test`);
    expect(result.html).toContain('id="completed-result"');
    const response = yield* fetchPage(
      `${websiteUrl}/api/v2/scans/site-31.fixture.test/report?locale=en`,
    );
    expect(response.status).toBe(200);
    const report = yield* Schema.decodeEffect(Schema.fromJsonString(ReportV4))(response.html);
    expect(result.html).toContain(`data-report-outcome="${report.outcome.status}"`);
    for (const category of report.categories)
      expect(result.html).toContain(`id="cat-${category.id}"`);
    for (const panel of report.panels) expect(result.html).toContain(`id="panel-${panel.id}"`);
    expect(result.html).toContain(
      '<link rel="canonical" href="https://isagentready.com/en/scan/site-31.fixture.test"',
    );
    if (report.outcome.status === "scored") {
      expect(result.html).toContain('"@type":"WebPage"');
      expect(result.html).toContain(`"ratingValue":${report.overall_score}`);
    } else {
      expect(result.html).toContain('content="noindex, follow"');
      expect(result.html).not.toContain('"ratingValue"');
    }
    const markdown = yield* fetchPage(`${websiteUrl}/en/scan/site-31.fixture.test`, {
      accept: "text/markdown",
    });
    expect(markdown.status).toBe(200);
    expect(markdown.html).toContain("site-31.fixture.test");
    // The badge of the result goes to the API Worker through the web origin.
    const badge = yield* fetchPage(`${websiteUrl}/badge/site-31.fixture.test.svg`);
    expect(badge.status).toBe(200);
    expect(badge.html).toContain("<svg");
  }),
);

test(
  "a visitor with JavaScript sees the live progress and the result without a reload",
  Effect.scoped(
    Effect.gen(function* () {
      const { apiUrl, websiteUrl } = yield* context;
      const browser = yield* launch;
      const page = yield* openPage(browser, `${websiteUrl}/en/`);
      yield* Effect.promise(() => page.waitForLoadState("networkidle"));
      yield* Effect.promise(() => page.evaluate(() => Reflect.set(window, "sameDocument", true)));
      yield* Effect.promise(() => page.fill('input[name="scan[url]"]', "site-32.fixture.test"));
      yield* Effect.promise(() => page.press('input[name="scan[url]"]', "Enter"));
      yield* Effect.promise(() => page.waitForURL("**/en/scan/site-32.fixture.test"));
      expect((yield* scanEnd(apiUrl, "site-32.fixture.test")).phase).toBe("completed");
      expect(yield* appears(page, "#completed-result", PAGE_REACTION_MS)).toBe(true);
      const sameDocument = yield* Effect.promise(() =>
        page.evaluate(() => Reflect.get(window, "sameDocument") === true),
      );
      const focused = yield* Effect.promise(() =>
        page.evaluate(() => document.activeElement?.id ?? null),
      );
      expect({ sameDocument, focused }).toEqual({ sameDocument: true, focused: "result-heading" });
      const [reportResponse] = yield* Effect.promise(() =>
        Promise.all([
          page.waitForResponse(
            (response) =>
              Str.includes("/api/v2/scans/site-32.fixture.test/report?locale=en")(response.url()) &&
              response.request().isNavigationRequest(),
          ),
          page.click('a[href="/api/v2/scans/site-32.fixture.test/report?locale=en"]'),
        ]),
      );
      expect(reportResponse.status()).toBe(200);
      const clickedReport = yield* Schema.decodeEffect(Schema.fromJsonString(ReportV4))(
        yield* Effect.promise(() => reportResponse.text()),
      );
      expect(clickedReport.domain).toBe("site-32.fixture.test");
    }),
  ),
);

test(
  "a scan that waits for a container shows the starting state, and a second visitor sees it too",
  Effect.scoped(
    Effect.gen(function* () {
      const { apiUrl, websiteUrl, gate } = yield* context;
      yield* gate.close;
      const posted = yield* postForm(websiteUrl, "/en/scan", { "scan[url]": "gate.fixture.test" });
      expect(posted.status).toBe(303);
      const browser = yield* launch;
      const visitors = yield* Effect.all([
        openPage(browser, `${websiteUrl}/en/scan/gate.fixture.test`),
        openPage(browser, `${websiteUrl}/en/scan/gate.fixture.test`),
      ]);
      // The closed gate keeps the container from being ready, so the scan stays in `starting`.
      yield* scanPhase(apiUrl, "gate.fixture.test", "starting");
      const waiting = yield* Effect.forEach(visitors, (page) =>
        appears(page, '[data-scan-wait="starting"]', PAGE_REACTION_MS),
      );
      expect(waiting).toEqual([true, true]);
      yield* gate.open;
      expect((yield* scanEnd(apiUrl, "gate.fixture.test")).phase).toBe("completed");
      const done = yield* Effect.forEach(visitors, (page) =>
        appears(page, "#completed-result", PAGE_REACTION_MS),
      );
      expect(done).toEqual([true, true]);
    }).pipe(Effect.ensuring(Effect.flatMap(context, ({ gate }) => gate.open))),
  ),
);

test(
  "a scan behind another scan shows its place in the scanner queue",
  Effect.scoped(
    Effect.gen(function* () {
      const { apiUrl, websiteUrl } = yield* context;
      // The lane gives the scanner queue one slot, and the slow site holds it to the deadline.
      yield* postForm(websiteUrl, "/en/scan", { "scan[url]": "slow.fixture.test" });
      const posted = yield* postForm(websiteUrl, "/en/scan", {
        "scan[url]": "site-35.fixture.test",
      });
      expect(posted.status).toBe(303);
      const browser = yield* launch;
      // The admission order holds the slot for the slow scan, also while its container starts.
      const queued = yield* scanPhase(apiUrl, "site-35.fixture.test", "queued");
      expect(queued.queue_position).toBe(1);
      const page = yield* openPage(browser, `${websiteUrl}/en/scan/site-35.fixture.test`);
      expect(yield* appears(page, '[data-scan-wait="queued"]', PAGE_REACTION_MS)).toBe(true);
      const text = yield* Effect.promise(() => page.locator("[data-scan-wait]").innerText());
      expect(text).toContain("You're next in line");
      expect((yield* scanEnd(apiUrl, "site-35.fixture.test")).phase).toBe("completed");
      expect(yield* appears(page, "#completed-result", PAGE_REACTION_MS)).toBe(true);
    }),
  ),
);

test(
  "a failed scan shows the stored failure and the suggestions of its kind",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const cases = [
      ["missing.fixture.test", "Check if the domain is spelled correctly"],
      ["slow.fixture.test", "Try again in a few minutes"],
    ] as const;
    for (const [domain, suggestion] of cases) {
      // The API answer has the id: a scan of a missing site can fail before a poll.
      const created = yield* postScan(apiUrl, domain);
      expect((yield* scanEndOf(apiUrl, textField(created.body, "id"))).phase).toBe("failed");
      const page = yield* fetchPage(`${websiteUrl}/en/scan/${domain}`);
      expect(page.html).toContain("Scan failed");
      expect(page.html).toContain(suggestion);
      expect(page.html).toContain('content="noindex, follow"');
    }
  }),
);

test(
  "a canceled scan shows the cancel",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const created = yield* postScan(apiUrl, "https://site-33.fixture.test");
    const scanId = textField(created.body, "id");
    yield* cancelScan(apiUrl, scanId, textField(created.body, "cancel_token"));
    expect((yield* scanEndOf(apiUrl, scanId)).phase).toBe("canceled");
    const page = yield* fetchPage(`${websiteUrl}/en/scan/site-33.fixture.test`);
    expect(page.html).toContain("Scan failed");
    expect(page.html).toContain("Scan canceled");
  }),
);

test(
  "a refused URL renders the form with its error, and a post of another site is refused",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const posted = yield* postForm(websiteUrl, "/en/scan", { "scan[url]": "localhost" });
    expect(posted.status).toBe(422);
    expect(posted.html).toContain("Cannot scan local or private addresses");
    const foreign = yield* postForm(
      websiteUrl,
      "/en/scan",
      { "scan[url]": "site-34.fixture.test" },
      "https://elsewhere.example",
    );
    expect(foreign.status).toBe(403);
  }),
);

test(
  "a stored scan under an older methodology version renders under that version",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    const { categories, ...scan } = olderScan();
    // A direct call to `/internal/*` of the API Worker sends the secret of the lane.
    const headers = yield* internalHeaders;
    const seeded = yield* send(
      HttpClientRequest.post(`${apiUrl}/internal/test/scans`).pipe(
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.setBody(
          HttpBody.jsonUnsafe({
            domain: "older.fixture.test",
            methodology_version: "2026-08-24",
            overall_score: 70,
            document: { scan, categories },
          }),
        ),
      ),
    );
    expect(seeded.status).toBe(200);
    const id = Str.slice(7, 43)(seeded.html);
    const latest = yield* fetchPage(`${websiteUrl}/en/scan/older.fixture.test`);
    expect(latest.html).toContain("Methodology 2026-08-24");
    const snapshot = yield* fetchPage(`${websiteUrl}/nl/scan/older.fixture.test/snapshots/${id}`);
    expect(snapshot.status).toBe(200);
    expect(snapshot.html).toContain("Methodologie 2026-08-24");
    expect(snapshot.html).toContain(`/nl/scan/older.fixture.test/snapshots/${id}`);
  }),
);
