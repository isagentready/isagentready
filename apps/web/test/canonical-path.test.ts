/**
 * On the server, the router redirects a request to the canonical form of its location when the
 * two differ (`load-server` of TanStack Router). workerd parses the request URL with Ada, which
 * writes `^` in a path as `%5E`. When the router wrote the canonical path with a raw `^`, a path
 * with `^` redirected to itself without end. Node parses a URL with Ada too.
 */
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { platformUrlRewrite } from "../src/shell/url-rewrite.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

/** The public href of a request path, and of its canonical location, as `load-server` builds them. */
const hrefs = (
  path: string,
  rewrite: typeof platformUrlRewrite | undefined,
): { readonly request: string; readonly canonical: string } => {
  // The request URL as workerd parses it.
  const url = new URL(path, "https://isagentready.com");
  const router = createRouter({
    routeTree,
    trailingSlash: "preserve",
    context: { shell: defaultShellConfig },
    history: createMemoryHistory({ initialEntries: [`${url.pathname}${url.search}`] }),
    ...(rewrite === undefined ? {} : { rewrite }),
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

const paths = [
  "/en/scan/a^b.example",
  "/en/scan/a%5Eb.example",
  "/en/blog/a^b",
  "/en/compare/a^b.example/b.example",
  "/en/scan/example.com",
  "/nl/scan/b%C3%BCcher.example",
];

describe("the canonical location", () => {
  it.each(paths)("of %s is the request location itself with the rewrite of the site", (path) => {
    const { request, canonical } = hrefs(path, platformUrlRewrite);
    expect(canonical).toBe(request);
  });

  it("of a path with `^` differs from the request location without a rewrite", () => {
    const { request, canonical } = hrefs("/en/scan/a^b.example", undefined);
    expect(request).toBe("/en/scan/a%5Eb.example");
    expect(canonical).toBe("/en/scan/a^b.example");
  });
});
