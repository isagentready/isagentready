/**
 * The server handlers and the decisions of the scan route, with a client of the API Worker that
 * answers from the test.
 */
import type { ReportRequestOutcome } from "@isagentready/scan-page/model";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  categorySummary,
  failureSuggestions,
  scanStartError,
  scanUrlError,
} from "../src/pages/scan/copy.ts";
import { routeHead } from "../src/pages/scan/head.ts";
import { nextPollDelay } from "../src/pages/scan/live-progress.ts";
import { pageCacheControl } from "../src/shell/security.ts";
import {
  scanExportResponse,
  postResponse,
  scanPostOf,
  statusOf,
  withStatus,
  type PostContext,
} from "../src/pages/scan/requests.ts";
import {
  headInputOf,
  pageQueryOf,
  pageScanData,
  pageScanQueryOf,
  routeData,
  scanRouteNav,
  postOfServerContext as postOfContext,
} from "../src/pages/scan/route-data.ts";
import {
  createApiClient,
  type ApiClient,
  type ApiError,
  type PageScanStart,
  type ScanStart,
} from "../src/server/api-client.ts";
import type { ScanPost } from "../src/pages/scan/scan-page.tsx";
import { decodeSegment } from "../src/server/scan-markdown.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const origin = "https://isagentready.com";

/** A client whose calls the test sets. Each unset call fails the test. */
const fakeApi = (overrides: Partial<ApiClient>): ApiClient => ({
  health: () => expect.unreachable("health"),
  scanPage: () => expect.unreachable("scanPage"),
  scanState: () => expect.unreachable("scanState"),
  scanTarget: () => expect.unreachable("scanTarget"),
  scanExport: () => expect.unreachable("scanExport"),
  sitemapDomains: () => expect.unreachable("sitemapDomains"),
  startScan: () => expect.unreachable("startScan"),
  pageScan: () => expect.unreachable("pageScan"),
  pageScanState: () => expect.unreachable("pageScanState"),
  pageScanExport: () => expect.unreachable("pageScanExport"),
  startPageScan: () => expect.unreachable("startPageScan"),
  requestReport: () => expect.unreachable("requestReport"),
  rankingsPage: () => expect.unreachable("rankingsPage"),
  homePage: () => expect.unreachable("homePage"),
  comparePage: () => expect.unreachable("comparePage"),
  benchmarkPage: () => expect.unreachable("benchmarkPage"),
  startScanStatus: () => expect.unreachable("startScanStatus"),
  ...overrides,
});

const form = (
  fields: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = { origin },
) =>
  new Request(`${origin}/en/scan`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields),
  });

const rendered = (context: PostContext): PostContext => context;

describe("the wait after a limit", () => {
  it("rounds the minutes up, so a visitor who waits that long can scan again", () => {
    const text = (retryAfterSeconds: number): string | null =>
      scanStartError({ kind: "rate-limited", retryAfterSeconds });
    expect(text(1)).toContain("1 minute");
    expect(text(60)).toBe(text(1));
    expect(text(119)).toContain("2 minutes");
  });
});

describe("the form posts", () => {
  it("redirects a started scan and a scan in the cooldown to the page of the domain", async () => {
    for (const start of [
      { kind: "started", domain: "example.com", scanId: "id", created: true },
      { kind: "cooldown", domain: "example.com", scanId: "old" },
    ] satisfies ReadonlyArray<ScanStart>) {
      const response = await postResponse(
        form({ "scan[url]": "https://www.example.com/x" }),
        { locale: "nl" },
        rendered,
        // Page scans are off, so the URL check gives no page.
        fakeApi({
          startScan: async () => start,
          scanTarget: async () => ({
            ok: true,
            data: { ok: true, url: "https://example.com/", domain: "example.com" },
          }),
        }),
      );
      expect(response).toBeInstanceOf(Response);
      if (response instanceof Response) {
        expect(response.status).toBe(303);
        expect(response.headers.get("location")).toBe("/nl/scan/example.com");
      }
    }
  });

  it("redirects to the encoded path of a domain with a Unicode name", async () => {
    const domain = "例子.测试";
    const response = await postResponse(
      form({ "scan[url]": domain }),
      { locale: "en" },
      rendered,
      fakeApi({
        startScan: async () => ({ kind: "started", domain, scanId: "id", created: true }),
      }),
    );
    expect(response instanceof Response && response.headers.get("location")).toBe(
      `/en/scan/${encodeURIComponent(domain)}`,
    );
  });

  it("renders a refused URL and the scan limit with their status", async () => {
    const refused = await postResponse(
      form({ "scan[url]": "localhost" }),
      { locale: "en" },
      rendered,
      fakeApi({
        startScan: async () => ({
          kind: "invalid",
          message: "Cannot scan local or private addresses",
        }),
      }),
    );
    expect(refused).toEqual({
      scanPost: {
        kind: "form",
        value: "localhost",
        error: "Cannot scan local or private addresses",
      },
      scanPostStatus: 422,
    });
    const limited = await postResponse(
      form({ "scan[url]": "example.com" }),
      { locale: "en" },
      rendered,
      fakeApi({ startScan: async () => ({ kind: "rate-limited", retryAfterSeconds: 600 }) }),
    );
    expect(limited).toMatchObject({ scanPostStatus: 429 });
  });

  it("renders a rescan in the cooldown as a notice on the scan page", async () => {
    const outcome = await postResponse(
      form({ "scan[url]": "example.com", rescan: "1" }),
      { locale: "en", _splat: "example.com" },
      rendered,
      fakeApi({
        startScan: async () => ({ kind: "cooldown", domain: "example.com", scanId: "old" }),
      }),
    );
    expect(outcome).toEqual({
      scanPost: { kind: "rescan", notice: { kind: "recent" } },
      scanPostStatus: 200,
    });
  });

  it("refuses a post of another site before it starts a scan", async () => {
    const response = await postResponse(
      form({ "scan[url]": "example.com" }, { origin: "https://elsewhere.example" }),
      { locale: "en" },
      rendered,
      fakeApi({}),
    );
    expect(response).toBeInstanceOf(Response);
    expect(response instanceof Response ? response.status : 0).toBe(403);
    const crossSite = await postResponse(
      form({ "scan[url]": "example.com" }, { "sec-fetch-site": "cross-site" }),
      { locale: "en" },
      rendered,
      fakeApi({}),
    );
    expect(crossSite instanceof Response ? crossSite.status : 0).toBe(403);
  });

  it("renders the outcome of the report form in the page", async () => {
    const calls: Array<unknown> = [];
    const answer: ReportRequestOutcome = {
      status: "invalid",
      errors: [{ field: "email", code: "format" }],
    };
    const outcome = await postResponse(
      form({ intent: "report", scan_id: "scan", "lead[email]": "nope", "lead[company_name]": "" }),
      { locale: "en", _splat: "example.com" },
      rendered,
      fakeApi({
        requestReport: async (input) => {
          calls.push(input);
          return { ok: true, data: answer };
        },
      }),
    );
    expect(calls).toEqual([
      {
        scanId: "scan",
        domain: "example.com",
        email: "nope",
        companyName: "",
        locale: "en",
        site: "isagentready",
      },
    ]);
    expect(outcome).toMatchObject({
      scanPost: { kind: "lead", state: { kind: "form", email: "nope" } },
    });
  });

  it("maps each start to its page outcome and status", () => {
    expect(scanPostOf({ kind: "failed" }, "x", false)).toMatchObject({ kind: "form" });
    expect(scanPostOf({ kind: "failed" }, "x", true)).toEqual({
      kind: "rescan",
      notice: { kind: "error" },
    });
    expect(scanPostOf({ kind: "rate-limited", retryAfterSeconds: 120 }, "x", true)).toEqual({
      kind: "rescan",
      notice: { kind: "limit", retryAfterSeconds: 120 },
    });
    expect(statusOf({ kind: "failed" })).toBe(200);
  });

  it("gives a rendered page the status of its outcome", () => {
    const page = { response: new Response("page", { status: 200, headers: { "x-a": "1" } }) };
    const changed = withStatus(page, { scanPost: null, scanPostStatus: 422 });
    expect(changed).toBeInstanceOf(Response);
    expect(changed instanceof Response ? changed.status : 0).toBe(422);
    expect(withStatus(page, { scanPost: null, scanPostStatus: 200 })).toBe(page);
    const limited = withStatus(page, {
      scanPost: null,
      scanPostStatus: 429,
      scanPostRetryAfter: 119,
    });
    expect(limited instanceof Response ? limited.headers.get("retry-after") : null).toBe("119");
  });
});

describe("the exports", () => {
  it("downloads the Markdown of a report and passes other requests to the page", async () => {
    const api = fakeApi({
      scanExport: async (query, format) => ({
        ok: true,
        data: {
          text: `${format} of ${query.domain} ${query.scanId ?? "latest"}`,
          path: "/en/scan/x",
        },
      }),
    });
    const response = await scanExportResponse(
      new Request(`${origin}/en/scan/example.com?export=markdown`),
      { locale: "en", _splat: "example.com" },
      () => "page",
      api,
    );
    expect(response).toBeInstanceOf(Response);
    if (response instanceof Response) {
      expect(response.headers.get("content-disposition")).toBe('attachment; filename="report.md"');
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await response.text()).toBe("markdown of example.com latest");
    }
    const promptResponse = await scanExportResponse(
      new Request(`${origin}/en/scan/example.com?export=prompt`),
      { locale: "en", _splat: "example.com" },
      () => "page",
      api,
    );
    expect(promptResponse).toBeInstanceOf(Response);
    if (promptResponse instanceof Response) {
      expect(promptResponse.headers.get("content-disposition")).toBe(
        'attachment; filename="prompt.txt"',
      );
      expect(promptResponse.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await promptResponse.text()).toBe("prompt of example.com latest");
    }
    expect(
      await scanExportResponse(
        new Request(`${origin}/en/scan/example.com`),
        { locale: "en", _splat: "example.com" },
        () => "page",
        api,
      ),
    ).toBe("page");
    expect(
      await scanExportResponse(
        new Request(`${origin}/en/scan?export=prompt`),
        { locale: "en" },
        () => "page",
        api,
      ),
    ).toBe("page");
  });
});

describe("the page scan posts", () => {
  const pageUrl = "https://example.com/docs/guide?token=secret";
  const id = "0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90";
  const post = (
    start: PageScanStart,
    { splat, host = origin }: { readonly splat?: string; readonly host?: string } = {},
  ): Promise<Response | PostContext> => {
    const fields = {
      "scan[url]": pageUrl,
      "scan[target]": "page",
      ...(splat === undefined ? {} : { rescan: "1" }),
    };
    return postResponse(
      new Request(`${host}/en/scan`, {
        method: "POST",
        headers: { origin: host },
        body: new URLSearchParams(fields),
      }),
      { locale: "en", ...(splat === undefined ? {} : { _splat: splat }) },
      rendered,
      fakeApi({
        startPageScan: async (url) => {
          expect(url).toBe(pageUrl);
          return start;
        },
      }),
    );
  };

  it("redirects to the page of the scan, and never puts the scanned path in the URL", async () => {
    const started = await post({
      kind: "started",
      domain: "example.com",
      scanId: id,
      created: true,
    });
    const recent = await post({ kind: "cooldown", domain: "example.com", scanId: id });
    if (!(started instanceof Response) || !(recent instanceof Response)) {
      return expect.unreachable("expected redirects");
    }
    expect([started.status, recent.status]).toEqual([303, 303]);
    const path = `/en/scan/example.com/pages/${id}`;
    expect(started.headers.get("location")).toBe(path);
    expect(recent.headers.get("location")).toBe(`${path}?notice=recent`);
  });

  it("renders each refusal in the scan form of a page", async () => {
    const refusals: ReadonlyArray<readonly [PageScanStart, number, string]> = [
      [{ kind: "invalid", message: "Path is too long (max 1024 characters)" }, 422, "too long"],
      [{ kind: "rate-limited", retryAfterSeconds: 600 }, 429, "10 minutes"],
      [{ kind: "site-limit", retryAfterSeconds: 60 }, 429, "for this site this hour"],
      [{ kind: "failed" }, 503, "Something went wrong"],
    ];
    for (const [start, status, message] of refusals) {
      expect(await post(start), start.kind).toEqual({
        scanPost: {
          kind: "form",
          target: "page",
          value: pageUrl,
          error: expect.stringContaining(message),
        },
        scanPostStatus: status,
        ...("retryAfterSeconds" in start ? { scanPostRetryAfter: start.retryAfterSeconds } : {}),
      });
    }
  });

  it("renders the limits of a rescan as a notice on the page of the scan", async () => {
    const splat = `example.com/pages/${id}`;
    expect(await post({ kind: "site-limit", retryAfterSeconds: 60 }, { splat })).toEqual({
      scanPost: { kind: "rescan", notice: { kind: "site-limit", retryAfterSeconds: 60 } },
      scanPostStatus: 429,
      scanPostRetryAfter: 60,
    });
    expect(await post({ kind: "rate-limited", retryAfterSeconds: 60 }, { splat })).toEqual({
      scanPost: { kind: "rescan", notice: { kind: "limit", retryAfterSeconds: 60 } },
      scanPostStatus: 429,
      scanPostRetryAfter: 60,
    });
    expect(await post({ kind: "failed" }, { splat })).toEqual({
      scanPost: { kind: "rescan", notice: { kind: "error" } },
      scanPostStatus: 503,
    });
  });

  it("answers 404 without page scans in the API, and on the WebMCP Audit site", async () => {
    const missing = { scanPost: null, scanPostStatus: 404 };
    expect(await post({ kind: "not-found" })).toEqual(missing);
    // The fake client has no other call, so this host starts no scan at all.
    expect(
      await postResponse(
        new Request("https://webmcpaudit.com/en/scan", {
          method: "POST",
          headers: { origin: "https://webmcpaudit.com" },
          body: new URLSearchParams({ "scan[url]": pageUrl, "scan[target]": "page" }),
        }),
        { locale: "en" },
        rendered,
        fakeApi({}),
      ),
    ).toEqual(missing);
  });

  it("exports no site report for a page scan path on the WebMCP Audit site", async () => {
    // The fake client has no call, so the path reads no report at all.
    expect(
      await scanExportResponse(
        new Request(`https://webmcpaudit.com/en/scan/example.com/pages/${id}?export=markdown`),
        { locale: "en", _splat: `example.com/pages/${id}` },
        () => "next",
        fakeApi({}),
      ),
    ).toBe("next");
  });

  it("answers an export that the API cannot read now with its status, not with the page", async () => {
    const exportOf = (error: ApiError): Promise<Response | string> =>
      scanExportResponse(
        new Request(`${origin}/en/scan/example.com/pages/${id}?export=markdown`),
        { locale: "en", _splat: `example.com/pages/${id}` },
        () => "page",
        fakeApi({ pageScanExport: async () => ({ ok: false, error }) }),
      );
    const limited = await exportOf({ kind: "rate-limited", retryAfterSeconds: 90 });
    const down = await exportOf({ kind: "unavailable", status: 503 });
    if (!(limited instanceof Response) || !(down instanceof Response)) {
      return expect.unreachable("expected responses");
    }
    expect([limited.status, limited.headers.get("retry-after")]).toEqual([429, "90"]);
    expect([down.status, down.headers.get("content-disposition")]).toEqual([503, null]);
    // A page scan without a report shows its page.
    expect(await exportOf({ kind: "not-found" })).toBe("page");
  });

  it("starts no site scan from a post to the path of a page scan", async () => {
    for (const host of [origin, "https://webmcpaudit.com"]) {
      expect(
        await postResponse(
          new Request(`${host}/en/scan/example.com/pages/${id}`, {
            method: "POST",
            headers: { origin: host },
            body: new URLSearchParams({ "scan[url]": "example.com" }),
          }),
          { locale: "en", _splat: `example.com/pages/${id}` },
          rendered,
          fakeApi({ startPageScan: async () => ({ kind: "not-found" }) }),
        ),
        host,
      ).toEqual({ scanPost: null, scanPostStatus: 404 });
    }
  });

  it("downloads the exports of a page report", async () => {
    const response = await scanExportResponse(
      new Request(`${origin}/nl/scan/example.com/pages/${id}?export=prompt`),
      { locale: "nl", _splat: `example.com/pages/${id}` },
      () => "page",
      fakeApi({
        pageScanExport: async (query, format) => {
          expect([query, format]).toEqual([
            { domain: "example.com", scanId: id, locale: "nl" },
            "prompt",
          ]);
          return { ok: true, data: { text: "the prompt" } };
        },
      }),
    );
    if (!(response instanceof Response)) {
      return expect.unreachable("expected a download");
    }
    expect(await response.text()).toBe("the prompt");
    expect(response.headers.get("content-disposition")).toContain("attachment");
  });

  it("reads each answer of POST /internal/web/page-scans, with the URL only in the body", async () => {
    const calls: Request[] = [];
    const start = (status: number, body: unknown): Promise<PageScanStart> =>
      createApiClient({
        fetch: async (request) => {
          calls.push(request);
          return new Response(JSON.stringify(body), {
            status,
            headers: { "retry-after": "120" },
          });
        },
      }).startPageScan(pageUrl, { ip: null });
    const accepted = { id, domain: "example.com" };
    expect(await start(202, { ...accepted, state: "created" })).toMatchObject({
      kind: "started",
      scanId: id,
      created: true,
    });
    expect(await start(202, { ...accepted, state: "active" })).toMatchObject({ created: false });
    expect(await start(200, { ...accepted, state: "cooldown" })).toEqual({
      kind: "cooldown",
      domain: "example.com",
      scanId: id,
    });
    expect(await start(429, { reason: "page_scan_budget" })).toEqual({
      kind: "site-limit",
      retryAfterSeconds: 120,
    });
    expect(await start(429, { reason: "page_scan_budget", scope: "daily" })).toEqual({
      kind: "rate-limited",
      retryAfterSeconds: 120,
    });
    expect(await start(429, { reason: "scan_quota" })).toMatchObject({ kind: "rate-limited" });
    expect(await start(404, {})).toEqual({ kind: "not-found" });
    expect(await start(503, {})).toEqual({ kind: "failed" });
    expect(new Set(calls.map(({ url }) => new URL(url).pathname))).toEqual(
      new Set(["/internal/web/page-scans"]),
    );
    expect(calls.some(({ url }) => url.includes("secret"))).toBe(false);
    expect(await calls[0]?.text()).toBe(new URLSearchParams({ url: pageUrl }).toString());
  });
});

describe("the route decisions", () => {
  it("gives a path without a domain the Scan Not Found page with a 404, unless it renders the scan form", () => {
    expect(routeData(null, null)).toEqual({
      pageScan: null,
      model: { kind: "missing", domain: null },
      post: null,
      failure: null,
      notFound: true,
    });
    expect(routeData(null, { kind: "form", value: "x", error: "e" })).toMatchObject({
      model: { kind: "missing", domain: null },
      notFound: false,
    });
    expect(
      routeData({ ok: true, data: { kind: "missing", domain: "none.example" } }, null),
    ).toMatchObject({ notFound: false });
    // An API failure is not a missing scan: the page shows the failure with its own status.
    expect(routeData({ ok: false, error: { kind: "unavailable", status: 0 } }, null)).toMatchObject(
      {
        failure: { kind: "unavailable" },
      },
    );
    expect(
      routeData({ ok: false, error: { kind: "rate-limited", retryAfterSeconds: 90 } }, null),
    ).toMatchObject({ failure: { kind: "rate-limited", retryAfterSeconds: 90 } });
    expect(
      pageQueryOf(
        "example.com/snapshots/0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90",
        "x",
        "nl",
        "isagentready",
      ),
    ).toEqual({
      domain: "example.com",
      scanId: "0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90",
      compareTo: "x",
      locale: "nl",
      site: "isagentready",
    });
    expect(pageQueryOf("", undefined, "en", "isagentready")).toBeNull();
  });

  it("gives a page scan of its own path, and one 404 for each page scan that it cannot show", () => {
    const splat = "example.com/pages/0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90";
    expect(pageQueryOf(splat, undefined, "en", "isagentready")).toBeNull();
    expect(pageScanQueryOf(splat, "nl", "isagentready")).toEqual({
      domain: "example.com",
      scanId: "0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90",
      locale: "nl",
    });
    expect(pageScanQueryOf(splat, "en", "webmcpaudit")).toBeNull();
    expect(pageScanQueryOf("example.com/pages/1", "en", "isagentready")).toBeNull();
    expect(pageScanQueryOf("example.com", "en", "isagentready")).toBeNull();
    // The flag of the API Worker is off, or the id is unknown.
    expect(pageScanData({ ok: false, error: { kind: "not-found" } }, null).notFound).toBe(true);
    expect(pageScanData({ ok: true, data: { kind: "missing" } }, null).notFound).toBe(true);
    expect(
      pageScanData({ ok: false, error: { kind: "unavailable", status: 503 } }, null),
    ).toMatchObject({ notFound: false, failure: { kind: "unavailable" } });
  });

  it("gives the navigation of a page scan no id and no status of a scan", () => {
    expect(scanRouteNav(null, true, "isagentready")).toEqual({});
    expect(scanRouteNav(null, false, "isagentready")).toEqual({ webMcp: "scan" });
  });

  it("reads the outcome of a post from the server context", () => {
    expect(postOfContext({ scanPost: { kind: "rescan", notice: { kind: "recent" } } })).toEqual({
      kind: "rescan",
      notice: { kind: "recent" },
    });
    expect(postOfContext({ scanPost: { kind: "other" } })).toBeNull();
    expect(postOfContext(undefined)).toBeNull();
  });

  it("reads the head input of the loader data", () => {
    const data = routeData({ ok: false, error: { kind: "unavailable", status: 0 } }, null);
    expect(headInputOf(data)).toMatchObject({
      pageScan: null,
      model: { kind: "missing", domain: null },
      failure: { kind: "unavailable" },
    });
    expect(headInputOf(undefined)).toEqual({});
    expect(headInputOf({})).toEqual({});
  });

  it("gives the head of each model", () => {
    expect(routeHead("isagentready", "en", {}).pageTitle).toBe("Scan not found");
    expect(
      routeHead("isagentready", "en", { model: { kind: "missing", domain: "none.example" } })
        .pageTitle,
    ).toBe("none.example - AI Readiness");
  });

  it("names the form of a refused start in the title", () => {
    const post = {
      kind: "form",
      value: "localhost",
      error: "Please enter a valid domain",
    } as const;
    const titleOf = (input: ScanPost): string =>
      routeHead("isagentready", "en", headInputOf(routeData(null, input))).pageTitle;
    expect(titleOf(post)).toBe("Scan a website");
    expect(titleOf({ ...post, target: "page" })).toBe("Scan a page");
  });
});

describe("the scan start of the API client", () => {
  const client = (response: Response | null, paths: string[] = []): ApiClient =>
    createApiClient({
      fetch: async (request) => {
        paths.push(new URL(request.url).pathname);
        return response === null ? Promise.reject(new TypeError("down")) : response;
      },
    });

  it("reads each answer of POST /internal/web/scans", async () => {
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers });
    const paths: string[] = [];
    expect(
      await client(
        json(202, { id: "s", domain: "a.example", initiation: "active" }),
        paths,
      ).startScan("a.example", { ip: null }),
    ).toEqual({ kind: "started", domain: "a.example", scanId: "s", created: false });
    expect(paths).toEqual(["/internal/web/scans"]);
    // The API omits the cancel token of a created scan when the token registration fails (#409).
    expect(
      await client(json(202, { id: "s", domain: "a.example", initiation: "created" })).startScan(
        "a.example",
        { ip: null },
      ),
    ).toEqual({ kind: "started", domain: "a.example", scanId: "s", created: true });
    // The initiation decides, not the cancel token.
    expect(
      await client(
        json(202, { id: "s", domain: "a.example", initiation: "active", cancel_token: "t" }),
      ).startScan("a.example", { ip: null }),
    ).toEqual({ kind: "started", domain: "a.example", scanId: "s", created: false });
    // An answer without a known initiation counts as active. Each 202 of the route has one.
    expect(
      await client(json(202, { id: "s", domain: "a.example" })).startScan("a.example", {
        ip: null,
      }),
    ).toEqual({ kind: "started", domain: "a.example", scanId: "s", created: false });
    expect(await client(json(200, { domain: "a.example" })).startScan("x", { ip: null })).toEqual({
      kind: "cooldown",
      domain: "a.example",
      scanId: null,
    });
    expect(
      await client(json(200, { id: "old", domain: "a.example" })).startScan("x", { ip: null }),
    ).toEqual({ kind: "cooldown", domain: "a.example", scanId: "old" });
    expect(
      await client(json(429, {}, { "retry-after": "90" })).startScan("x", { ip: null }),
    ).toEqual({ kind: "rate-limited", retryAfterSeconds: 90 });
    expect(
      await client(json(422, { detail: "Please enter a URL" })).startScan("", { ip: null }),
    ).toEqual({
      kind: "invalid",
      message: "Please enter a URL",
    });
    expect(await client(json(500, {})).startScan("x", { ip: null })).toEqual({ kind: "failed" });
    expect(await client(null).startScan("x", { ip: null })).toEqual({ kind: "failed" });
  });
});

describe("the texts of the page", () => {
  it("picks the messages of ScanLive", () => {
    const figures = {
      display_score: 50,
      failed: 0,
      partial: 0,
      passed: 3,
      skipped: 1,
      bonus_opportunities: 0,
      has_failures: false,
      checkpoint_ids: [],
    };
    expect(categorySummary(figures)).toBe("All applicable checkpoints passed");
    expect(categorySummary({ ...figures, failed: 2, partial: 1 })).toBe("2 failed, 1 partial");
    expect(categorySummary({ ...figures, failed: 1 })).toBe("1 failed checkpoint");
    expect(failureSuggestions(null, "site")).toHaveLength(3);
    expect(scanUrlError("unknown text")).toBe("Please enter a valid domain");
    expect(scanStartError({ kind: "started", domain: "a", scanId: "b", created: true })).toBeNull();
    expect(scanStartError({ kind: "failed" })).toBe("Something went wrong. Please try again.");
  });
});

describe("the polling fallback and the cache of the page", () => {
  it("polls less often for a long scan and waits after a refused or failed poll", () => {
    expect(nextPollDelay({ ok: true }, 1, 5_000)).toBe(5_000);
    expect(nextPollDelay({ ok: true }, 30, 5_000)).toBe(15_000);
    expect(
      nextPollDelay(
        { ok: false, error: { kind: "rate-limited", retryAfterSeconds: 120 } },
        3,
        5_000,
      ),
    ).toBe(60_000);
    expect(nextPollDelay({ ok: false, error: { kind: "unavailable" } }, 3, 5_000)).toBe(10_000);
    expect(nextPollDelay(null, 3, 40_000)).toBe(60_000);
  });

  it("lets the browser keep no stale copy of a scan page", () => {
    expect(pageCacheControl("/en/scan/example.com")).toBe("private, no-cache");
    // Another page keeps its own rule (the rankings unit owns it).
    expect(pageCacheControl("/en/rankings")).not.toBe("private, no-cache");
  });
});

describe("the path of a Markdown request", () => {
  it("decodes a percent-encoded domain without an error for broken escapes", () => {
    expect(decodeSegment("b%C3%BCcher.example")).toBe("bücher.example");
    expect(decodeSegment("%C3%28.example")).toBe("\uFFFD(.example");
    expect(decodeSegment("plain.example")).toBe("plain.example");
    expect(decodeSegment("😀%20x")).toBe("😀 x");
  });
});
