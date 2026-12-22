/** The server HTML and the head of each state of the page of a page scan. */
import { m } from "@isagentready/i18n";
import { paraglideMiddleware } from "@isagentready/i18n/server";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { hostileText } from "../../../packages/report/test/support/hostile-text.ts";
import { routeHead } from "../src/pages/scan/head.ts";
import { PageScanPageView } from "../src/pages/scan/page-scan/page-scan-view.tsx";
import { pageScanData } from "../src/pages/scan/route-data.ts";
import { ScanRouteView } from "../src/pages/scan/route-view.tsx";
import type { ScanPost } from "../src/pages/scan/scan-page.tsx";
import { progressSteps } from "../src/pages/scan/state-views.tsx";
import { initialProgress } from "../src/pages/scan/live-progress.ts";
import { pageScanView, scanId, stored } from "./fixtures/page-scans.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

type Locale = "en" | "nl";

const render = (
  page: PageScanView,
  {
    locale = "en",
    post = null,
    repeated = false,
  }: {
    readonly locale?: Locale;
    readonly post?: ScanPost | null;
    readonly repeated?: boolean;
  } = {},
): Promise<string> =>
  paraglideMiddleware(
    new Request(`https://isagentready.com/${locale}/scan/example.com`),
    () =>
      new Response(
        renderToString(
          <RouterContextProvider router={router}>
            <PageScanPageView page={page} locale={locale} post={post} repeated={repeated} />
          </RouterContextProvider>,
        ),
      ),
  ).then((response) => response.text());

/** The visible text, without the tags. */
const textOf = (html: string): string =>
  html
    .replaceAll(/<wbr\/?>|<!-- -->/g, "")
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/\s+/g, " ");

const count = (html: string, part: string): number => html.split(part).length - 1;

/** A page with a missing label and a skipped heading level, so the report has fixes. */
const html = `<!doctype html><html lang="en"><head><title>Start</title></head><body><main>
<h1>Start</h1><p>${"Text of the page. ".repeat(40)}</p><h3>Deep</h3><img src="/a.png">
<form action="/q"><input name="q"><button>Go</button></form></main></body></html>`;

const challengeHeaders = { "cf-mitigated": "challenge", server: "cloudflare" };

describe("a completed page scan", () => {
  it("shows the path, the results per step, the fixes and the site, without a number or a grade of the page", async () => {
    const page = pageScanView({ report: await stored({ html }) });
    const result = await render(page);
    const text = textOf(result);
    expect(result).toContain('data-report-outcome="scored"');
    expect(text).toMatch(/of \d+ checks pass/);
    for (const step of ["Find", "Read", "Act"]) expect(text).toContain(step);
    for (const id of page.report?.categories.map((category) => category.id) ?? []) {
      expect(result).toContain(`href="#cat-${id}"`);
      expect(result).toContain(`id="cat-${id}"`);
    }
    expect(result).toContain('data-site-card="scanned"');
    // The page score waits for a decision (O2): no score, no points and no share.
    expect(result).not.toContain("data-page-score");
    expect(text).not.toMatch(/est\. \+|\bpts\b/);
    // Each /100 belongs to the site.
    expect(count(result, "/100")).toBe(1);
    // A page scan has no badge, no PDF, no share menu and no comparison.
    expect(result).not.toMatch(/\/badge|lead\[email\]|\/compare|\/rankings\//);
  });

  it("shows the score with its band and no letter when the report has one", async () => {
    const result = await render(
      pageScanView({ report: await stored({ html }), score: "shown", withSite: false }),
    );
    expect(result).toContain("data-page-score");
    expect(result).not.toContain("data-pass-count");
    expect(textOf(result)).toMatch(/Good|Fair|Poor/);
    expect(textOf(result)).not.toContain("Grade");
  });

  it("rescans the page with a form that needs no JavaScript", async () => {
    const result = await render(pageScanView({ report: await stored({ html }) }));
    const form = result.slice(result.indexOf("<form"), result.indexOf("</form>"));
    expect(form).toContain('method="post"');
    expect(form).toContain(`action="/en/scan/example.com/pages/${scanId}"`);
    expect(form).toContain('name="scan[target]" value="page"');
    expect(form).toContain('value="https://example.com/docs/start"');
  });

  it("says where the redirects ended, and names another host", async () => {
    const report = await stored({ html });
    const to = (final_url: string) =>
      render(pageScanView({ report: { ...report, scan: { ...report.scan, final_url } } }));
    expect(await to("https://example.com/docs/start")).not.toContain("data-page-redirect");
    expect(textOf(await to("https://example.com/docs/new"))).toContain(
      "Redirected to https://example.com/docs/new",
    );
    expect(textOf(await to("https://docs.example.net/start"))).toContain(
      "The result is for a page on another host: docs.example.net.",
    );
  });

  it("links the exports and the earlier scans of the page", async () => {
    const result = await render(pageScanView({ report: await stored({ html }) }));
    const path = `/en/scan/example.com/pages/${scanId}`;
    expect(result).toContain(`href="${path}?export=markdown"`);
    expect(result).toContain(`href="${path}?export=prompt"`);
    expect(result).toContain(`href="/api/v2/page-scans/${scanId}?locale=en"`);
    expect(result).toContain(
      'href="/en/scan/example.com/pages/44444444-4444-4444-8444-444444444444"',
    );
  });

  it("shows the notice of a recent result only while the result is recent", async () => {
    const report = await stored({ html });
    const recent = 'data-rescan-notice="recent"';
    expect(await render(pageScanView({ report, recent: true }), { repeated: true })).toContain(
      recent,
    );
    expect(await render(pageScanView({ report }), { repeated: true })).not.toContain(recent);
    expect(await render(pageScanView({ report, recent: true }))).not.toContain(recent);
  });

  it("shows the limits of a rescan above the result", async () => {
    const page = pageScanView({ report: await stored({ html }) });
    const limited = await render(page, {
      post: { kind: "rescan", notice: { kind: "site-limit", retryAfterSeconds: 120 } },
    });
    expect(textOf(limited)).toContain(
      "Too many page scans for this site this hour. Try again in 2 minutes.",
    );
    expect(limited).toContain('id="completed-result"');
  });
});

describe("a page without a result", () => {
  it("tells the owner of a blocked page what to allow", async () => {
    const report = await stored({ status: 403, headers: challengeHeaders, html: "Just a moment" });
    const result = await render(pageScanView({ report }));
    expect(result).toContain('data-report-outcome="not_measurable"');
    expect(textOf(result)).toContain("Let agents in, then rescan");
    expect(textOf(result)).toContain("No result");
    expect(textOf(result)).not.toContain("no grade");
    expect(result).toContain("?export=prompt");
    expect(result).not.toContain('id="report-issues"');
  });

  it("asks for another URL when the page does not exist, without an allowlist and a prompt", async () => {
    const report = await stored({ status: 404, html: "<h1>Not found</h1>" });
    const text = textOf(await render(pageScanView({ report })));
    expect(text).toContain("This page returned HTTP 404. Check the URL.");
    expect(text).toContain("Check the URL, then rescan");
    expect(text).not.toContain("Let agents in");
    expect(text).not.toContain("Fix it with a coding assistant");
    expect(text).toContain("Download the report");
  });

  it("keeps the checkpoints of an incomplete scan", async () => {
    const complete = await stored({ html });
    const report = {
      ...complete,
      scan: {
        ...complete.scan,
        outcome: { status: "incomplete", reason: "checker_failed" } as const,
        page_score: null,
      },
    };
    const result = await render(pageScanView({ report }));
    expect(result).toContain('data-report-outcome="incomplete"');
    expect(result).toContain('id="cat-readable_content"');
  });

  it("offers a new scan when the stored result is not readable", async () => {
    const result = await render(pageScanView({}));
    expect(textOf(result)).toContain("We cannot read this result");
    expect(result).toContain('name="scan[target]" value="page"');
    // Inside the cooldown a start gives this same result.
    const recent = await render(pageScanView({ recent: true }));
    expect(textOf(recent)).toContain("one hour after that scan");
    expect(textOf(recent)).toMatch(/Scanned 10 Jan 2027 at 10:00 UTC/);
    expect(recent).not.toContain("<form");
  });

  it("counts no check of a category that does not apply", async () => {
    const page = pageScanView({ report: await stored() });
    const report = page.report ?? expect.unreachable("expected a report");
    const interaction = report.categories.find(({ id }) => id === "interaction");
    expect(interaction?.state).toBe("not_applicable");
    expect(interaction?.checkpoints.some(({ status }) => status === "pass")).toBe(true);
    const assessed = report.journey.reduce((sum, step) => sum + step.assessed, 0);
    const passed = report.journey.reduce((sum, step) => sum + step.passed, 0);
    const text = textOf(await render(page));
    expect(text).toContain(` ${passed} of ${assessed} checks pass`);
    expect(text).toMatch(/Act Interaction Not applicable/);
  });

  it("starts the first site scan as a new scan, so a refusal shows in the scan form", async () => {
    const result = await render(pageScanView({ report: await stored(), withSite: false }));
    const card = result.slice(result.indexOf('data-site-card="none"'));
    const form = card.slice(card.indexOf("<form"), card.indexOf("</form>"));
    expect(textOf(card)).toContain("No site scan yet");
    expect(form).toContain('action="/en/scan"');
    expect(form).toContain('value="example.com"');
    expect(form).not.toContain('name="rescan"');
  });

  it("tells a failed scan from a stopped scan, and names the page and not the site", async () => {
    const failed = await render(pageScanView({ status: "failed", error: "Connection timed out" }));
    expect(failed).toContain('data-scan-failed="failed"');
    expect(textOf(failed)).toContain("We could not reach this page");
    expect(textOf(failed)).toContain("Check the URL of the page");
    expect(textOf(failed)).toContain("https://example.com/docs/start");
    const canceled = await render(pageScanView({ status: "canceled" }));
    expect(canceled).toContain('data-scan-failed="canceled"');
    expect(textOf(canceled)).toContain("The scan of this page stopped");
    expect(canceled).toMatch(/<h1[^>]*>Scan canceled</);
  });
});

describe("a page scan that runs", () => {
  it("shows the page and its three steps, without a share of a score", async () => {
    for (const status of ["pending", "running"] as const) {
      const text = textOf(await render(pageScanView({ status })));
      expect(text).toContain("Scanning this page");
      expect(text).toContain("https://example.com/docs/start");
      expect(text).not.toContain("%");
      expect(text).not.toContain("Agent interfaces");
    }
    expect(progressSteps(initialProgress("running", 0), "page")).toHaveLength(3);
  });
});

describe("the text of the visitor", () => {
  const path = `/${hostileText.markup}${hostileText.bidi}`;

  it("stays text in each state", async () => {
    const report = await stored({ html });
    const pages = [
      pageScanView({ report, path }),
      pageScanView({ path }),
      pageScanView({ path, status: "failed", error: hostileText.markup }),
      pageScanView({ path, status: "running" }),
    ];
    for (const page of pages) {
      const result = await render(page);
      expect(result).not.toMatch(/<img src=x|<script/i);
      expect(textOf(result)).not.toContain("\u202e");
    }
  });

  it("is not in the head of any state", async () => {
    const secret = "/reset/secret-token";
    const pages = [
      pageScanView({ report: await stored({ html }), path: secret }),
      ...(["pending", "running", "failed", "canceled"] as const).map((status) =>
        pageScanView({ status, path: secret }),
      ),
    ];
    for (const pageScan of pages) {
      const head = routeHead("isagentready", "en", { pageScan });
      expect(JSON.stringify(head)).not.toContain("secret-token");
      expect(head.pageTitle).toContain("example.com");
      expect(head.seo.robots).toContain("noindex");
      expect(head.seo.ogImage).toBeUndefined();
    }
  });

  it("is in no link of this site", async () => {
    const result = await render(
      pageScanView({ report: await stored({ html }), path: "/reset/secret-token" }),
    );
    const own = [...result.matchAll(/(?:href|action|src)="(\/[^"]*)"/g)].map(([, url]) => url);
    expect(own.length).toBeGreaterThan(5);
    expect(own.filter((url) => url?.includes("secret-token"))).toEqual([]);
  });
});

it("renders each state in Dutch", async () => {
  const report = await stored({ html });
  const missing = await stored({ status: 404, html: "x" });
  const locale = "nl";
  const states: ReadonlyArray<readonly [PageScanView, string]> = [
    [pageScanView({ report, locale }), "controles geslaagd"],
    [pageScanView({ report: missing, locale }), "Controleer de URL en scan opnieuw"],
    [pageScanView({}), "We kunnen dit resultaat niet lezen"],
    [pageScanView({ status: "failed" }), "We konden deze pagina niet bereiken"],
    [pageScanView({ status: "canceled" }), "De scan van deze pagina is gestopt"],
    [pageScanView({ status: "running" }), "We scannen deze pagina"],
  ];
  for (const [page, expected] of states) {
    const text = textOf(await render(page, { locale }));
    expect(text).toContain(expected);
    expect(text).toContain("Paginascan");
    expect(text).not.toContain("Page scan");
  }
  expect(m.web_page_scan_12181581({}, { locale: "nl" })).toBe("Paginascan");
});

it("replaces the result with the form when a rescan has a refused URL", async () => {
  const page = pageScanView({ report: await stored({ html }) });
  const routeHtml = (post: ScanPost | null): string =>
    renderToString(
      <RouterContextProvider router={router}>
        <ScanRouteView
          entered={null}
          data={pageScanData({ ok: true, data: page }, post)}
          locale="en"
          site="isagentready"
          repeated={false}
        />
      </RouterContextProvider>,
    );
  expect(routeHtml(null)).toContain('id="completed-result"');
  const refused = routeHtml({
    kind: "form",
    target: "page",
    value: "https://example.com/docs/start",
    error: "URL has an invalid path",
  });
  expect(refused).not.toContain('id="completed-result"');
  expect(textOf(refused)).toContain("Scan a page");
  expect(refused).toContain('form="scan-form" name="scan[target]" value="page"');
});
