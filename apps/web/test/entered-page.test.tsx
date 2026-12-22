/** The page of an entered URL: the redirect of a site scan, and the card on the page of the scan. */
import type { ScanPage, ScanTargetCheck } from "@isagentready/scan-page/model";
import { buildScanPage } from "@isagentready/scan-page/build";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { currentScan, pageInput } from "../../../packages/scan-page/test/fixtures.ts";
import { checkUrl, enteredPageOf, enteredUrl } from "../src/pages/scan/entered-page.ts";
import { postResponse } from "../src/pages/scan/requests.ts";
import { ScanPageView } from "../src/pages/scan/scan-page.tsx";
import { createApiClient, type ApiClient, type ScanStart } from "../src/server/api-client.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const pageUrl = "https://example.com/docs/guide/";
const visitor = { ip: null };
const target: ScanTargetCheck = {
  ok: true,
  url: "https://example.com/",
  domain: "example.com",
  page: { url: pageUrl, path_text: "/docs/guide/" },
};
const started: ScanStart = {
  kind: "started",
  domain: "example.com",
  scanId: "33333333-3333-4333-8333-333333333333",
  created: true,
};

/** A client that starts a scan and checks a URL. Each other call reaches a binding that fails. */
const apiOf = (
  check: () => ReturnType<ApiClient["scanTarget"]>,
  start: ScanStart = started,
): ApiClient => ({
  ...createApiClient({ fetch: () => expect.unreachable("another call") }),
  startScan: async () => start,
  scanTarget: check,
});

const withPage = (): ReturnType<ApiClient["scanTarget"]> =>
  Promise.resolve({ ok: true, data: target });
const noCheck = (): never => expect.unreachable("no URL check");

const post = async (
  url: string,
  api: ApiClient,
  origin = "https://isagentready.com",
  from = origin,
): Promise<Response> => {
  const response = await postResponse(
    new Request(`${origin}/en/scan`, {
      method: "POST",
      headers: { origin: from },
      body: new URLSearchParams({ "scan[url]": url }),
    }),
    { locale: "en" },
    () => expect.unreachable("a rendered page"),
    api,
  );
  return response instanceof Response ? response : expect.unreachable("expected a response");
};

const locationOf = async (...input: Parameters<typeof post>): Promise<string | null> => {
  const response = await post(...input);
  expect(response.status).toBe(303);
  return response.headers.get("location");
};

describe("a posted URL with a path", () => {
  it("starts the site scan and keeps the page in the redirect", async () => {
    const expected = `/en/scan/example.com?page=${encodeURIComponent(pageUrl)}`;
    expect(await locationOf("example.com/docs/guide/?q=1", apiOf(withPage))).toBe(expected);
    const recent = { kind: "cooldown", domain: "example.com", scanId: null } as const;
    expect(await locationOf(pageUrl, apiOf(withPage, recent))).toBe(expected);
  });

  it("redirects to the scan alone without a page of the same domain", async () => {
    const plain = "/en/scan/example.com";
    const { page: _page, ...site } = target;
    for (const check of [
      () => Promise.resolve({ ok: true as const, data: site }),
      () => Promise.resolve({ ok: true as const, data: { ...target, domain: "other.example" } }),
      () =>
        Promise.resolve({ ok: false as const, error: { kind: "unavailable" as const, status: 0 } }),
    ]) {
      expect(await locationOf(pageUrl, apiOf(check))).toBe(plain);
    }
    for (const url of [
      "example.com",
      "https://example.com/",
      "example.com?a=/b",
      "example.com/#/a",
    ]) {
      expect(await locationOf(url, apiOf(noCheck)), url).toBe(plain);
    }
  });

  it("keeps an accepted scan when the check of the page fails", async () => {
    const failed = (): ReturnType<ApiClient["scanTarget"]> =>
      Promise.reject(new Error("the binding failed"));
    expect(await locationOf(pageUrl, apiOf(failed))).toBe("/en/scan/example.com");
  });

  it("finds the page of a domain with an ASCII or a Unicode name", async () => {
    const page = { url: "https://bücher.example/news", path_text: "/news" };
    const check = (): ReturnType<ApiClient["scanTarget"]> =>
      Promise.resolve({ ok: true, data: { ...target, domain: "bücher.example", page } });
    for (const domain of [
      "bücher.example",
      "xn--bcher-kva.example",
      "www.bücher.example",
      "BÜCHER.example.",
    ]) {
      const query = { url: page.url, domain };
      expect(await enteredPageOf(apiOf(check), query, visitor, "isagentready")).toEqual(page);
    }
    const other = { url: page.url, domain: "example.com" };
    expect(await enteredPageOf(apiOf(check), other, visitor, "isagentready")).toBeNull();
  });

  it("keeps a URL that is too long too long, so the API refuses it", () => {
    // The API accepts 2048 bytes. Cut there, this URL is a URL of the page /ab.
    const long = `https://example.com/${"./".repeat(1_013)}abother`;
    expect(enteredUrl(long)).toBe(long);
    expect(enteredUrl("a".repeat(9_000)).length).toBeGreaterThan(2_048);
    // The API trims the URL, so white space at the cut must not make it short again.
    const spaces = `https://example.com/guide${" ".repeat(9_000)}x`;
    expect(enteredUrl(spaces).trim().length).toBeGreaterThan(2_048);
    expect(enteredUrl(spaces).length).toBeLessThan(5_000);
    expect(enteredUrl(`  example.com${" ".repeat(9_000)}`)).toBe("example.com");
    expect(enteredUrl(undefined)).toBe("");
  });

  it("has no page on the WebMCP Audit site", async () => {
    const origin = "https://webmcpaudit.com";
    expect(await locationOf(pageUrl, apiOf(noCheck), origin)).toBe("/en/scan/example.com");
    const query = { url: pageUrl, domain: "example.com" };
    expect(await enteredPageOf(apiOf(noCheck), query, visitor, "webmcpaudit")).toBeNull();
    const check = await checkUrl(apiOf(withPage), pageUrl, visitor, "webmcpaudit");
    expect(check).toEqual({
      ok: true,
      data: { ok: true, url: "https://example.com/", domain: "example.com" },
    });
  });

  it("refuses a post from another origin and starts nothing", async () => {
    const api = { ...apiOf(noCheck), startScan: noCheck };
    const response = await post(pageUrl, api, "https://isagentready.com", "https://evil.example");
    expect(response.status).toBe(403);
  });
});

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

const scanPage = (): ScanPage => {
  const model = buildScanPage(dependencies, pageInput(currentScan()));
  return model.kind === "scan" ? model : expect.unreachable("expected a scan page");
};

const render = (page: ScanPage, path: string | null, locale: "en" | "nl" = "en"): string =>
  renderToString(
    <RouterContextProvider router={router}>
      <ScanPageView
        model={page}
        locale={locale}
        site="isagentready"
        post={null}
        entered={path === null ? null : { url: pageUrl, path_text: path }}
      />
    </RouterContextProvider>,
  );

const cardOf = (html: string): string =>
  /<section data-entered-page="".*?<\/section>/su.exec(html)?.[0] ?? "";

describe("the card of an entered page", () => {
  it("offers a scan of the page above the result, with a form that needs no JavaScript", () => {
    const html = render(scanPage(), "/docs/guide/");
    const card = cardOf(html);
    expect(card).toContain("This is the result for the whole site.");
    expect(card).toContain("Scan only /docs/guide/");
    expect(card).toContain('action="/en/scan" method="post"');
    expect(card).toContain(`name="scan[url]" value="${pageUrl}"`);
    expect(card).toContain('name="scan[target]" value="page"');
    expect(card).not.toContain('name="rescan"');
    expect(html.indexOf(card)).toBeLessThan(html.indexOf('id="result-summary"'));
  });

  it("names the scan, not a result, before the scan has one", () => {
    const page = scanPage();
    for (const status of ["pending", "running", "failed", "canceled"] as const) {
      const html = render({ ...page, result: null, scan: { ...page.scan, status } }, "/docs/");
      expect(cardOf(html), status).toContain("This scan covers the whole site.");
    }
    const unreadable = render({ ...page, result: null }, "/docs/");
    expect(cardOf(unreadable)).toContain("This scan covers the whole site.");
  });

  it("does not show without a page and on a stored scan", () => {
    expect(render(scanPage(), null)).not.toContain("data-entered-page");
    expect(render({ ...scanPage(), snapshot: true }, "/docs/")).not.toContain("data-entered-page");
  });

  it("keeps the path as text", () => {
    const card = cardOf(render(scanPage(), "/<img src=x onerror=alert(1)>"));
    expect(card).toContain("/&lt;img src=x onerror=alert(1)&gt;");
  });
});
