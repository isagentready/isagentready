/**
 * The URL rules of the shell. The cases come from `locale_redirect_controller_test.exs`,
 * `set_locale_test.exs` and `site_resolver_test.exs`.
 */
import { createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { hostRedirect, localeRedirect, rootRedirect } from "../src/shell/redirects.ts";
import { matchRoute } from "../src/shell/route-match.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

/** The paths below `/:locale` in this test: the pages of the route table that the cases use. */
const localeRoutes = new Set(["/", "/rankings", "/about", "/blog/some-post"]);
const matches = (rest: string): boolean => localeRoutes.has(rest);

describe("rootRedirect", () => {
  it.each([
    ["nl", "/nl/"],
    ["en", "/en/"],
    [null, "/en/"],
    ["en;q=0.7, nl;q=0.9", "/nl/"],
    ["nl;q=0.5, en;q=0.8", "/en/"],
    ["fr, de;q=0.9", "/en/"],
    ["nl-NL,nl;q=0.9,en-US;q=0.8,en;q=0.7", "/nl/"],
    ["nl, en;q=0.5", "/nl/"],
  ])("Accept-Language %s gives %s", (acceptLanguage, location) => {
    expect(rootRedirect(acceptLanguage)).toEqual({
      status: 302,
      location,
      vary: "Accept-Language, Accept",
    });
  });
});

describe("localeRedirect", () => {
  it.each([
    ["/rankings", "/en/rankings"],
    ["/blog/some-post", "/en/blog/some-post"],
    ["/de/about", "/en/about"],
    ["/de", "/en"],
  ])("%s redirects with 301 to %s", (pathname, location) => {
    expect(localeRedirect(pathname, matches)).toEqual({ status: 301, location });
  });

  it.each([
    "/docs",
    "/pricing",
    "/missing-page",
    "/old-path/with/segments",
    "/unknown/about",
    "/de/nonexistent",
    "/en/nonexistent-page-xyz",
    "/nl/nonexistent-page-xyz",
    "/.well-known/unknown",
    "//evil.com",
    "//xmlrpc.php",
    "/old-path/..%5C..%5C..%5Cvar/log/apache2/access.log",
    "/old-path/foo%0d%0aSet-Cookie:%20evil",
    "/old-path/foo%7f",
  ])("%s ends in a 404", (pathname) => {
    expect(localeRedirect(pathname, matches)).toBeNull();
  });

  it.each([
    "/old-path/..%5C..%5C..%5Cvar/log/apache2/access.log",
    "/old-path/foo%0d%0aSet-Cookie:%20evil",
    "/old-path/foo%7f",
    "/blog/foo%0d%0aSet-Cookie:%20evil",
    "/de/foo%0d%0aSet-Cookie:%20evil",
  ])("rejects unsafe path %s even when a dynamic locale route matches", (pathname) => {
    expect(localeRedirect(pathname, () => true)).toBeNull();
  });
});

describe("hostRedirect", () => {
  it("redirects a www host to the bare host with the path and the query", () => {
    expect(hostRedirect(new URL("https://www.isagentready.com/en/about?x=1"))).toEqual({
      status: 301,
      location: "https://isagentready.com/en/about?x=1",
    });
  });

  it("redirects the legacy nl host to the com host", () => {
    expect(hostRedirect(new URL("https://isagentready.nl/en/"))?.location).toBe(
      "https://isagentready.com/en/",
    );
  });

  it.each(["http://localhost:1337/", "http://127.0.0.1/", "https://preview.workers.dev/"])(
    "keeps the internal host of %s",
    (url) => {
      expect(hostRedirect(new URL(url))).toBeNull();
    },
  );
});

describe("localeRedirect with real router matcher", () => {
  const router = createRouter({
    routeTree,
    trailingSlash: "preserve",
    context: { shell: defaultShellConfig },
  });
  const matchesRealRoute = (rest: string): boolean =>
    matchRoute(router, `/en${rest}`).kind === "locale";

  it.each([
    ["/rankings", "/en/rankings"],
    ["/tools", "/en/tools"],
    ["/blog/some-post", "/en/blog/some-post"],
    ["/de/about", "/en/about"],
    ["/de", "/en"],
    ["/de/", "/en/"],
    ["/scan/a/b", "/en/scan/a/b"],
    ["/de/scan/a/b", "/en/scan/a/b"],
  ])("%s redirects with 301 to %s", (pathname, location) => {
    expect(localeRedirect(pathname, matchesRealRoute)).toEqual({ status: 301, location });
  });

  it.each([
    "/docs",
    "/pricing",
    "/missing-page",
    "/about/extra",
    "/de/about/extra",
    "/tools/extra",
    "/de/tools/extra",
    "/blog/article/extra",
    "/de/blog/article/extra",
    "/rankings/finance/extra",
  ])("%s ends in a 404 without redirecting", (pathname) => {
    expect(localeRedirect(pathname, matchesRealRoute)).toBeNull();
  });
});
