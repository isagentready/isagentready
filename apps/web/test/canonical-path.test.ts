/**
 * On the server, the router redirects a request to the canonical form of its location when the
 * two differ (`load-server` of TanStack Router). The request path comes from `getNormalizedURL`,
 * which parses it with the URL parser of the platform: Ada in workerd and in Node. Ada writes `^`
 * in a path as `%5E`. The router wrote the canonical path with a raw `^`, so each path with `^`
 * redirected to itself without end. `patches/@tanstack__router-core@1.171.39.patch` keeps `^`
 * escaped, as the router already does for `"`, `<`, `>`, `` ` ``, `{` and `}`.
 */
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { getNormalizedURL } from "@tanstack/react-router/ssr/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { routerUrlOptions } from "../src/shell/router-url-options.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

/** The public href of a request, and of its canonical location, as the server builds them. */
const hrefs = (path: string): { readonly request: string; readonly canonical: string } => {
  const { url } = getNormalizedURL(`https://isagentready.com${path}`);
  const router = createRouter({
    routeTree,
    ...routerUrlOptions,
    context: { shell: defaultShellConfig },
    history: createMemoryHistory({ initialEntries: [`${url.pathname}${url.search}`] }),
  });
  router.updateLatestLocation();
  const location = router.latestLocation;
  const canonical = router.buildLocation({
    to: location.pathname,
    search: true,
    params: true,
    hash: true,
    state: true,
  });
  return { request: location.publicHref, canonical: canonical.publicHref };
};

describe("the canonical location of a request", () => {
  it.each([
    "/en/scan/a^b.example",
    "/en/scan/a%5Eb.example",
    "/en/blog/a^b",
    "/en/compare/a^b.example/b.example",
    "/en/scan/a%22b.example",
    "/en/scan/example.com",
    "/nl/scan/b%C3%BCcher.example",
    "/en/about?tag=a&tag=b",
    "/en/rankings?sort=score_asc&page=2",
  ])("%s is the request location itself, so the server sends no redirect", (path) => {
    const { request, canonical } = hrefs(path);
    expect(canonical).toBe(request);
  });
});
