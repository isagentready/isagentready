/**
 * The request pipeline with fake dependencies: the router answers with a fixed page, and the API
 * Worker answers with a fixed JSON body.
 */
import { describe, expect, it } from "vite-plus/test";
import { handleRequest, type PipelineDependencies, type RouteInfo } from "../src/shell/pipeline.ts";

type Call = {
  readonly url: string;
  readonly accept: string | null;
  readonly nonce: string;
  readonly analytics: unknown;
};

const setup = (
  options: { readonly status?: number; readonly headers?: Record<string, string> } = {},
) => {
  const calls: Array<Call> = [];
  const apiCalls: Array<string> = [];
  const pageMethods = new Set(["GET", "HEAD"]);
  const routes: Readonly<Record<string, RouteInfo>> = {
    "/en/": { kind: "locale", methods: pageMethods },
    "/en/about": { kind: "locale", methods: pageMethods },
    "/en/rankings": { kind: "locale", methods: pageMethods },
    "/en/blog/some-post": { kind: "locale", methods: pageMethods },
    "/nl/rankings/finance": { kind: "locale", methods: pageMethods },
    "/en/scan": { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) },
    "/en/verify/tok_123": { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) },
    "/en/unsubscribe/tok_123": { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) },
    "/nl/unsubscribe/tok_123": { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) },
    "/unsubscribe/tok_123": { kind: "plain", methods: new Set(["GET", "HEAD", "POST"]) },
    "/sitemap.xml": { kind: "plain", methods: pageMethods },
  };
  const dependencies: PipelineDependencies = {
    env: { POSTHOG_PROJECT_TOKEN: "phc_test", POSTHOG_HOST: "https://eu.i.posthog.com" },
    start: async (request, context) => {
      calls.push({
        url: request.url,
        accept: request.headers.get("accept"),
        nonce: context.nonce,
        analytics: context.shell.analytics,
      });
      const missing = new URL(request.url).pathname.endsWith("/__no-such-page");
      return new Response("<html><body>page</body></html>", {
        status: missing ? 404 : (options.status ?? 200),
        headers: { "content-type": "text/html; charset=utf-8", ...options.headers },
      });
    },
    api: async (request) => {
      apiCalls.push(new URL(request.url).pathname);
      return Response.json({ api: true });
    },
    internal: {
      fetch: async (request) => {
        apiCalls.push(new URL(request.url).pathname);
        return Response.json({ internal: true });
      },
    },
    route: (pathname) => routes[pathname] ?? { kind: "none", methods: new Set() },
  };
  return { calls, apiCalls, dependencies };
};

const get = (url: string, headers: Record<string, string> = {}): Request =>
  new Request(url, { headers });

const withScanRoute = (dependencies: PipelineDependencies): PipelineDependencies => ({
  ...dependencies,
  route: (pathname) =>
    /^\/(en|nl)\/scan\//.test(pathname)
      ? { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) }
      : dependencies.route(pathname),
});

describe("handleRequest", () => {
  /**
   * Phoenix (`SiteResolver` on `main`) sends `www.isagentready.nl` to `isagentready.nl` first, then
   * to `isagentready.com`. The Worker keeps both hops, and each hop keeps the path and the query.
   */
  it.each([
    ["https://isagentready.nl/en/about?x=1", ["https://isagentready.com/en/about?x=1"]],
    [
      "https://www.isagentready.nl/en/about?x=1",
      ["https://isagentready.nl/en/about?x=1", "https://isagentready.com/en/about?x=1"],
    ],
  ])("redirects %s to the com host", async (start, hops) => {
    const { calls, dependencies } = setup();
    const locations: Array<string> = [];
    let next: string | null = start;
    while (next !== null && !next.startsWith("https://isagentready.com/")) {
      const response = await handleRequest(get(next), dependencies);
      expect(response.status).toBe(301);
      next = response.headers.get("location");
      locations.push(next ?? "");
    }
    expect(locations).toEqual(hops);
    expect(calls).toEqual([]);
  });

  it("sets the browser headers with a fresh nonce on a page", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/en/about"), dependencies);
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(response.status).toBe(200);
    expect(csp).toContain(`script-src 'self' 'nonce-${calls[0]?.nonce ?? ""}'`);
    expect(csp).toContain("connect-src 'self' https://eu.i.posthog.com");
    expect(csp).not.toContain("unsafe-inline' 'nonce");
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-permitted-cross-domain-policies")).toBe("none");
    expect(response.headers.get("cache-control")).toBe("max-age=0, private, must-revalidate");
    expect(response.headers.get("link")).toContain(
      '<https://isagentready.com/llms.txt>; rel="describedby"; type="text/plain"',
    );
  });

  it("gives each response its own nonce", async () => {
    const { calls, dependencies } = setup();
    await handleRequest(get("https://isagentready.com/en/about"), dependencies);
    await handleRequest(get("https://isagentready.com/en/about"), dependencies);
    expect(calls[0]?.nonce).not.toBe(calls[1]?.nonce);
    expect(calls[0]?.nonce).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it("takes the Link base URL from the site, not from a forged host", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(get("https://evil.example/en/about"), dependencies);
    expect(response.headers.get("link")).toContain("<https://isagentready.com/");
    expect(response.headers.get("link")).not.toContain("evil.example");
  });

  it("sets the cache-control of the rankings pages", async () => {
    const { dependencies } = setup();
    for (const path of ["/en/rankings", "/nl/rankings/finance"]) {
      const response = await handleRequest(get(`https://isagentready.com${path}`), dependencies);
      expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    }
  });

  it("keeps an error or a 404 of the rankings out of the browser cache", async () => {
    for (const status of [404, 503]) {
      const { dependencies } = setup({ status });
      const response = await handleRequest(
        get("https://isagentready.com/en/rankings?page=999"),
        dependencies,
      );
      expect([status, response.headers.get("cache-control")]).toEqual([
        status,
        "max-age=0, private, must-revalidate",
      ]);
    }
  });

  it("answers the health check without the router", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/health"), dependencies);
    expect(await response.text()).toBe("ok");
    expect(calls).toHaveLength(0);
  });

  it("forwards the discovery paths and the API to the API Worker", async () => {
    const { apiCalls, dependencies } = setup();
    for (const path of [
      "/api/v1/rankings",
      "/.well-known/agent-card.json",
      "/mcp",
      "/openapi.json",
    ]) {
      await handleRequest(get(`https://isagentready.com${path}`), dependencies);
    }
    expect(apiCalls).toEqual([
      "/api/v1/rankings",
      "/.well-known/agent-card.json",
      "/mcp",
      "/openapi.json",
    ]);
  });

  it("returns the 500 fallback when the API proxy fails synchronously or asynchronously", async () => {
    const { dependencies } = setup();
    const syncFailure = await handleRequest(get("https://isagentready.com/api/v1/rankings"), {
      ...dependencies,
      api: () => {
        // Trigger a synchronous TypeError without a `throw` statement.
        void new URL("not a url");
        return Promise.resolve(new Response("unreachable"));
      },
    });
    expect(syncFailure.status).toBe(500);
    expect(syncFailure.headers.get("content-security-policy")).toBeTruthy();

    const asyncFailure = await handleRequest(get("https://isagentready.com/api/v1/rankings"), {
      ...dependencies,
      api: () => Promise.reject(new Error("async binding failure")),
    });
    expect(asyncFailure.status).toBe(500);
    expect(asyncFailure.headers.get("content-security-policy")).toBeTruthy();
  });

  it("redirects the root by Accept-Language with the body of Phoenix", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(
      get("https://isagentready.com/", { "accept-language": "nl" }),
      dependencies,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/nl/");
    expect(response.headers.get("vary")).toBe("Accept-Language, Accept");
    expect(await response.text()).toBe(
      '<html><body>You are being <a href="/nl/">redirected</a>.</body></html>',
    );
  });

  it("serves the Markdown of a site page", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(
      get("https://isagentready.com/en/about", { accept: "text/markdown" }),
      dependencies,
    );
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("vary")).toBe("Accept, Accept-Language");
    expect(await response.text()).toMatch(/^# About and methodology/);
    expect(calls).toHaveLength(0);
  });

  it("sends Vary: Accept on HTML responses for Markdown-negotiated site pages", async () => {
    const { dependencies } = setup();
    const siteDependencies: PipelineDependencies = {
      ...dependencies,
      route: (pathname) =>
        /^\/(en|nl)(\/(about|contact|privacy))?\/?$/.test(pathname)
          ? { kind: "locale", methods: new Set(["GET", "HEAD"]) }
          : dependencies.route(pathname),
    };
    for (const path of ["/en/", "/nl/", "/en/about", "/nl/about", "/en/contact", "/en/privacy"]) {
      const response = await handleRequest(
        get(`https://isagentready.com${path}`, { accept: "text/html" }),
        siteDependencies,
      );
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type"), path).toBe("text/html; charset=utf-8");
      expect(response.headers.get("vary"), path).toBe("Accept");
    }
    const rankings = await handleRequest(
      get("https://isagentready.com/en/rankings", { accept: "text/html" }),
      siteDependencies,
    );
    expect(rankings.status).toBe(200);
    expect(rankings.headers.get("vary")).toBeNull();
  });

  it("sends Vary: Accept on negotiated scan Markdown responses", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/markdown" }),
      {
        ...dependencies,
        api: async () =>
          Response.json({
            text: "# Report for example.com",
            path: "/en/scan/example.com",
          }),
        route: (pathname) =>
          pathname.startsWith("/en/scan/")
            ? { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) }
            : dependencies.route(pathname),
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("vary")).toBe("Accept");
    expect(response.headers.get("cache-control")).toBe("max-age=0, private, must-revalidate");
    expect(response.headers.get("link")).toMatch(
      /^<https:\/\/isagentready\.com\/en\/scan\/example\.com>; rel="canonical"; type="text\/markdown", /,
    );
    expect(await response.text()).toBe("# Report for example.com");
    expect(calls).toHaveLength(0);
  });

  it("sends Vary: Accept on HTML scan page responses", async () => {
    const { calls, dependencies } = setup();
    const scanDependencies = withScanRoute(dependencies);
    const html = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      scanDependencies,
    );
    expect(html.status).toBe(200);
    expect(html.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(html.headers.get("vary")).toBe("Accept");

    const snapshot = await handleRequest(
      get(
        "https://isagentready.com/nl/scan/example.com/snapshots/00000000-0000-4000-8000-000000000001",
        { accept: "text/html" },
      ),
      scanDependencies,
    );
    expect(snapshot.status).toBe(200);
    expect(snapshot.headers.get("vary")).toBe("Accept");

    const head = await handleRequest(
      new Request("https://isagentready.com/en/scan/example.com", {
        method: "HEAD",
        headers: { accept: "text/html" },
      }),
      scanDependencies,
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("vary")).toBe("Accept");
    expect(calls).toHaveLength(3);
  });

  it("merges Accept into an existing Vary header on HTML scan page responses", async () => {
    const withEncoding = setup({ headers: { vary: "Accept-Encoding" } });
    const merged = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      withScanRoute(withEncoding.dependencies),
    );
    expect(merged.headers.get("vary")).toBe("Accept-Encoding, Accept");

    const withAccept = setup({ headers: { vary: "accept, Accept-Encoding" } });
    const deduped = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      withScanRoute(withAccept.dependencies),
    );
    expect(deduped.headers.get("vary")).toBe("accept, Accept-Encoding");
  });

  it("omits Vary: Accept on scan export downloads and POST scan requests", async () => {
    const { dependencies } = setup();
    const scanDependencies = withScanRoute(dependencies);
    const exportDownload = await handleRequest(
      get("https://isagentready.com/en/scan/example.com?export=markdown", {
        accept: "text/html",
      }),
      scanDependencies,
    );
    expect(exportDownload.status).toBe(200);
    expect(exportDownload.headers.get("vary")).toBeNull();

    const post = await handleRequest(
      new Request("https://isagentready.com/en/scan/example.com", { method: "POST" }),
      scanDependencies,
    );
    expect(post.status).toBe(200);
    expect(post.headers.get("vary")).toBeNull();
  });

  it("bypasses scan Markdown negotiation for ?export=prompt and ?export=markdown", async () => {
    const { dependencies } = setup();
    const routerCalls: Array<string> = [];
    const scanApiCalls: Array<string> = [];
    const scanApi = async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      scanApiCalls.push(url.pathname);
      if (url.pathname === "/internal/web/scan-export") {
        const format = url.searchParams.get("format");
        return Response.json({
          text: format === "prompt" ? "Prompt text for example.com" : "# Report for example.com",
          path: "/en/scan/example.com",
        });
      }
      return Response.json({ api: true });
    };
    const scanDependencies: PipelineDependencies = {
      ...dependencies,
      api: scanApi,
      route: (pathname) =>
        pathname.startsWith("/en/scan/")
          ? { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) }
          : dependencies.route(pathname),
      start: async (request) => {
        routerCalls.push(request.url);
        const format = new URL(request.url).searchParams.get("export");
        if (format === "prompt") {
          return new Response("Prompt text for example.com", {
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "content-disposition": 'attachment; filename="prompt.txt"',
              "x-robots-tag": "noindex, nofollow",
            },
          });
        }
        if (format === "markdown") {
          return new Response("# Report for example.com", {
            headers: {
              "content-type": "text/markdown; charset=utf-8",
              "content-disposition": 'attachment; filename="report.md"',
              "x-robots-tag": "noindex, nofollow",
            },
          });
        }
        return new Response("<html><body>scan page</body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    };

    const promptResponse = await handleRequest(
      get("https://isagentready.com/en/scan/example.com?export=prompt", {
        accept: "text/markdown",
      }),
      scanDependencies,
    );
    expect(promptResponse.status).toBe(200);
    expect(promptResponse.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(promptResponse.headers.get("content-disposition")).toBe(
      'attachment; filename="prompt.txt"',
    );
    expect(promptResponse.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await promptResponse.text()).toBe("Prompt text for example.com");

    const markdownResponse = await handleRequest(
      get("https://isagentready.com/en/scan/example.com?export=markdown", {
        accept: "text/markdown",
      }),
      scanDependencies,
    );
    expect(markdownResponse.status).toBe(200);
    expect(markdownResponse.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(markdownResponse.headers.get("content-disposition")).toBe(
      'attachment; filename="report.md"',
    );
    expect(markdownResponse.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await markdownResponse.text()).toBe("# Report for example.com");

    expect(routerCalls).toEqual([
      "https://isagentready.com/en/scan/example.com?export=prompt",
      "https://isagentready.com/en/scan/example.com?export=markdown",
    ]);
    expect(scanApiCalls).toEqual([]);

    const negotiated = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", {
        accept: "text/markdown",
      }),
      scanDependencies,
    );
    expect(negotiated.status).toBe(200);
    expect(negotiated.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(negotiated.headers.get("content-disposition")).toBeNull();
    expect(negotiated.headers.get("x-robots-tag")).toBeNull();
    expect(await negotiated.text()).toBe("# Report for example.com");
    expect(routerCalls).toHaveLength(2);

    const unknownExport = await handleRequest(
      get("https://isagentready.com/en/scan/example.com?export=other", {
        accept: "text/markdown",
      }),
      scanDependencies,
    );
    expect(unknownExport.status).toBe(200);
    expect(unknownExport.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(unknownExport.headers.get("content-disposition")).toBeNull();
    expect(await unknownExport.text()).toBe("# Report for example.com");
    expect(routerCalls).toHaveLength(2);
  });

  it("gives the router an HTML Accept for JSON and Markdown clients", async () => {
    const { calls, dependencies } = setup();
    await handleRequest(
      get("https://isagentready.com/en/", { accept: "application/json" }),
      dependencies,
    );
    expect(calls[0]?.accept).toBe("text/html");
  });

  it("answers a 404 as problem details for a JSON client", async () => {
    const { dependencies } = setup({ status: 404 });
    const response = await handleRequest(
      get("https://isagentready.com/en/nope", { accept: "application/json" }),
      dependencies,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(await response.json()).toMatchObject({ error: "not_found", instance: "/en/nope" });
  });

  it("gives a router redirect the body of Phoenix", async () => {
    const { dependencies } = setup({ status: 302, headers: { location: "/en/blog" } });
    const response = await handleRequest(get("https://isagentready.com/en/about"), dependencies);
    expect(await response.text()).toContain('<a href="/en/blog">redirected</a>');
  });

  it("escapes a redirect target in the body", async () => {
    const { dependencies } = setup({ status: 302, headers: { location: '/en/"><script>' } });
    const response = await handleRequest(get("https://isagentready.com/en/about"), dependencies);
    expect(await response.text()).not.toContain("<script>");
  });

  it("serves a plain route without the browser headers", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/sitemap.xml"), dependencies);
    expect(response.headers.get("content-security-policy")).toBeNull();
  });

  it.each([
    ["/rankings", "/en/rankings"],
    ["/blog/some-post", "/en/blog/some-post"],
    ["/de/about", "/en/about"],
    ["/de", "/en"],
  ])("redirects legacy path %s to %s and keeps the security headers", async (path, location) => {
    const { dependencies } = setup();
    const response = await handleRequest(get(`https://isagentready.com${path}`), dependencies);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(location);
    expect(response.headers.get("strict-transport-security")).not.toBeNull();
  });

  it.each(["/docs", "/pricing", "/missing-page", "/de/nonexistent"])(
    "answers 404 directly for unknown path %s without redirecting",
    async (path) => {
      const { dependencies } = setup();
      const response = await handleRequest(get(`https://isagentready.com${path}`), dependencies);
      expect(response.status).toBe(404);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("strict-transport-security")).not.toBeNull();
    },
  );

  it.each(["POST", "PUT", "DELETE"])(
    "answers %s on a page without that method with a 404",
    async (method) => {
      const { dependencies } = setup();
      for (const path of ["/en/about", "/", "/foo", "/sitemap.xml", "/health"]) {
        const response = await handleRequest(
          new Request(`https://isagentready.com${path}`, { method }),
          dependencies,
        );
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    },
  );

  it("passes a post to a route with a post handler", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(
      new Request("https://isagentready.com/en/scan", { method: "POST" }),
      dependencies,
    );
    expect(response.status).toBe(200);
    expect(new URL(calls[0]?.url ?? "").pathname).toBe("/en/scan");
  });

  it("gives a 404 for a path that starts with two slashes", async () => {
    const { dependencies } = setup();
    for (const path of ["//evil.com", "///evil.com"]) {
      const response = await handleRequest(get(`https://isagentready.com${path}`), dependencies);
      expect(response.status, path).toBe(404);
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("serves a path with empty segments as the path without them", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/en//about"), dependencies);
    expect(response.status).toBe(200);
    expect(new URL(calls[0]?.url ?? "").pathname).toBe("/en/about");
  });

  it("answers the health check with a trailing slash", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/health/"), dependencies);
    expect(await response.text()).toBe("ok");
  });

  it("answers 406 when Accept names no HTML, Markdown or JSON", async () => {
    const { dependencies } = setup();
    for (const path of ["/", "/en/about", "/foo"]) {
      const response = await handleRequest(
        get(`https://isagentready.com${path}`, { accept: "image/png" }),
        dependencies,
      );
      expect(response.status, path).toBe(406);
      expect(response.headers.get("strict-transport-security")).not.toBeNull();
    }
  });

  it("gives a 404 for a server function call without a function id", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/_serverFn/"), dependencies);
    expect(response.status).toBe(404);
  });

  it("answers 500 with the security headers when the router fails", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(get("https://isagentready.com/en/about"), {
      ...dependencies,
      start: () => Promise.reject(new Error("router failed")),
    });
    expect(response.status).toBe(500);
    expect(response.headers.get("content-security-policy")).not.toBeNull();
  });
});

describe("Vary: Accept on negotiated responses", () => {
  const varyTokens = (response: Response): ReadonlyArray<string> =>
    (response.headers.get("vary") ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter((token) => token !== "");

  it("sends Vary: Accept on HTML, Markdown and JSON 404 responses from every 404 path", async () => {
    const { dependencies } = setup({ status: 404 });
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["text/html", "text/html; charset=utf-8", "html"],
      ["text/markdown", "text/markdown; charset=utf-8", "markdown"],
      ["application/json", "application/problem+json; charset=utf-8", "json"],
    ];
    const requests: ReadonlyArray<readonly [string, string, string]> = [
      ["unmatched path", "GET", "/en/nope"],
      ["unknown root path", "GET", "/missing-page"],
      ["locale route returning 404", "GET", "/en/rankings?page=999"],
      ["disallowed method on page", "POST", "/en/about"],
      ["disallowed method on root", "POST", "/"],
      ["disallowed method on plain route", "POST", "/sitemap.xml"],
      ["disallowed method on health", "POST", "/health"],
      ["double-slash path", "GET", "//evil.com"],
      ["empty server function id", "GET", "/_serverFn/"],
    ];

    for (const [label, method, path] of requests) {
      for (const [accept, contentType, format] of cases) {
        const response = await handleRequest(
          new Request(`https://isagentready.com${path}`, { method, headers: { accept } }),
          dependencies,
        );
        expect(response.status, `${label} (${format})`).toBe(404);
        expect(response.headers.get("content-type"), `${label} (${format})`).toBe(contentType);
        expect(response.headers.get("vary"), `${label} (${format})`).toBe("Accept");
      }
    }
  });

  it("merges Accept into an existing Vary header on HTML 404 responses", async () => {
    const withEncoding = setup({ status: 404, headers: { vary: "Accept-Encoding" } });
    const merged = await handleRequest(
      get("https://isagentready.com/en/rankings?page=999", { accept: "text/html" }),
      withEncoding.dependencies,
    );
    expect(merged.status).toBe(404);
    expect(merged.headers.get("vary")).toBe("Accept-Encoding, Accept");

    const withAccept = setup({ status: 404, headers: { vary: "accept, Accept-Encoding" } });
    const deduped = await handleRequest(
      get("https://isagentready.com/en/nope", { accept: "text/html" }),
      withAccept.dependencies,
    );
    expect(deduped.status).toBe(404);
    expect(deduped.headers.get("vary")).toBe("accept, Accept-Encoding");
  });

  it("sends Vary: Accept on 406 Not Acceptable responses", async () => {
    const { dependencies } = setup();
    const scanDependencies = withScanRoute(dependencies);
    for (const path of ["/", "/en/about", "/en/rankings", "/en/scan/example.com", "/foo"]) {
      const response = await handleRequest(
        get(`https://isagentready.com${path}`, { accept: "image/png" }),
        scanDependencies,
      );
      expect(response.status, path).toBe(406);
      expect(response.headers.get("vary"), path).toBe("Accept");
    }
  });

  it("sends Vary: Accept across every status and representation on root and site pages", async () => {
    const { dependencies } = setup();

    const rootMarkdown = await handleRequest(
      get("https://isagentready.com/", { accept: "text/markdown" }),
      dependencies,
    );
    expect(rootMarkdown.status).toBe(200);
    expect(varyTokens(rootMarkdown)).toContain("accept");

    const rootRedirect = await handleRequest(
      get("https://isagentready.com/", { accept: "text/html" }),
      dependencies,
    );
    expect(rootRedirect.status).toBe(302);
    expect(varyTokens(rootRedirect)).toContain("accept");

    const siteRedirect = await handleRequest(
      get("https://isagentready.com/en/about", { accept: "text/html" }),
      setup({ status: 302, headers: { location: "/en/contact" } }).dependencies,
    );
    expect(siteRedirect.status).toBe(302);
    expect(siteRedirect.headers.get("vary")).toBe("Accept");

    const siteError = await handleRequest(
      get("https://isagentready.com/en/about", { accept: "text/html" }),
      setup({ status: 503 }).dependencies,
    );
    expect(siteError.status).toBe(503);
    expect(siteError.headers.get("vary")).toBe("Accept");

    const siteCrash = await handleRequest(
      get("https://isagentready.com/en/about", { accept: "text/html" }),
      { ...dependencies, start: () => Promise.reject(new Error("router failed")) },
    );
    expect(siteCrash.status).toBe(500);
    expect(siteCrash.headers.get("vary")).toBe("Accept");
  });

  it("sends Vary: Accept across every status and representation on scan report pages", async () => {
    const base = setup().dependencies;
    const noReportApi = async (): Promise<Response> => new Response("not found", { status: 404 });

    const fallbackHtml = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/markdown" }),
      withScanRoute({ ...base, api: noReportApi }),
    );
    expect(fallbackHtml.status).toBe(200);
    expect(fallbackHtml.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(fallbackHtml.headers.get("vary")).toBe("Accept");

    const scanRedirect = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      withScanRoute(
        setup({ status: 302, headers: { location: "/en/scan/other.example" } }).dependencies,
      ),
    );
    expect(scanRedirect.status).toBe(302);
    expect(scanRedirect.headers.get("vary")).toBe("Accept");

    for (const [accept, contentType] of [
      ["text/html", "text/html; charset=utf-8"],
      ["text/markdown", "text/markdown; charset=utf-8"],
      ["application/json", "application/problem+json; charset=utf-8"],
    ] as const) {
      const scanNotFound = await handleRequest(
        get("https://isagentready.com/en/scan/example.com", { accept }),
        withScanRoute({ ...setup({ status: 404 }).dependencies, api: noReportApi }),
      );
      expect(scanNotFound.status, accept).toBe(404);
      expect(scanNotFound.headers.get("content-type"), accept).toBe(contentType);
      expect(scanNotFound.headers.get("vary"), accept).toBe("Accept");
    }

    const scanError = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      withScanRoute(setup({ status: 503 }).dependencies),
    );
    expect(scanError.status).toBe(503);
    expect(scanError.headers.get("vary")).toBe("Accept");

    const scanCrash = await handleRequest(
      get("https://isagentready.com/en/scan/example.com", { accept: "text/html" }),
      withScanRoute({ ...base, start: () => Promise.reject(new Error("router failed")) }),
    );
    expect(scanCrash.status).toBe(500);
    expect(scanCrash.headers.get("vary")).toBe("Accept");
  });

  it("omits Vary: Accept on non-negotiated non-404 responses", async () => {
    const { dependencies } = setup();
    const error503 = await handleRequest(
      get("https://isagentready.com/en/rankings?page=1", { accept: "text/html" }),
      setup({ status: 503 }).dependencies,
    );
    expect(error503.status).toBe(503);
    expect(error503.headers.get("vary")).toBeNull();

    const rankingsCrash = await handleRequest(
      get("https://isagentready.com/en/rankings", { accept: "text/html" }),
      { ...dependencies, start: () => Promise.reject(new Error("router failed")) },
    );
    expect(rankingsCrash.status).toBe(500);
    expect(rankingsCrash.headers.get("vary")).toBeNull();

    const legacy = await handleRequest(
      get("https://isagentready.com/rankings", { accept: "text/html" }),
      dependencies,
    );
    expect(legacy.status).toBe(301);
    expect(legacy.headers.get("vary")).toBeNull();

    const plain = await handleRequest(
      get("https://isagentready.com/sitemap.xml", { accept: "text/html" }),
      dependencies,
    );
    expect(plain.status).toBe(200);
    expect(plain.headers.get("vary")).toBeNull();
  });
});

describe("the body of a server function call", () => {
  const call = (body: BodyInit, headers: Record<string, string> = {}): Request =>
    new Request("https://isagentready.com/_serverFn/abc", {
      method: "POST",
      body,
      headers: { "content-type": "application/json", ...headers },
    });

  it("refuses a body over 1 MiB before the router reads it", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(call("x".repeat(1_048_577)), dependencies);
    expect(response.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it("refuses a body that declares more than 1 MiB without reading it", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(call("{}", { "content-length": "2000000" }), dependencies);
    expect(response.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it("refuses a large body on an encoded server function path and on a page", async () => {
    const { calls, dependencies } = setup();
    for (const path of ["/%5FserverFn/abc", "//_serverFn/abc", "/en/about"]) {
      const response = await handleRequest(
        new Request(`https://isagentready.com${path}`, {
          method: "POST",
          body: "x".repeat(1_048_577),
          headers: { "content-type": "application/x-www-form-urlencoded" },
        }),
        dependencies,
      );
      expect(response.status).toBe(413);
    }
    expect(calls).toEqual([]);
  });

  it("passes a body within the limit to the router", async () => {
    const { calls, dependencies } = setup();
    const response = await handleRequest(call('{"data":1}'), dependencies);
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it("sends the strict CSP of Phoenix on the monitoring token pages", async () => {
    // `MonitoringAccessController`, `MonitoringEmailController` and the recovery page of Phoenix
    // send `connect-src 'none'` and `form-action 'self'`, and load no analytics.
    for (const path of [
      "/en/monitoring/access",
      "/nl/monitoring/email/verify",
      "/en/monitoring/email/verify/tok_123",
      "/en/monitoring/recovery",
      "/nl/monitoring/recovery/tok_123",
      "/en/monitoring/00000000-0000-4000-8000-000000000001/legacy-access",
    ]) {
      const { dependencies } = setup();
      const response = await handleRequest(get(`https://isagentready.com${path}`), dependencies);
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp, path).toContain("connect-src 'none'");
      expect(csp, path).toContain("form-action 'self'");
      expect(csp, path).not.toContain("posthog");
    }
    const { dependencies } = setup();
    const dashboard = await handleRequest(
      get("https://isagentready.com/en/monitoring"),
      dependencies,
    );
    expect(dashboard.headers.get("content-security-policy")).not.toContain("connect-src 'none'");
  });

  it("keeps a page scan out of a referrer and out of a search index", async () => {
    const id = "0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90";
    const headersOf = async (path: string) => {
      const { headers } = await handleRequest(
        get(`https://isagentready.com${path}`),
        withScanRoute(setup().dependencies),
      );
      return [headers.get("referrer-policy"), headers.get("x-robots-tag")];
    };
    for (const path of [
      `/en/scan/example.com/pages/${id}`,
      `/nl/scan/example.com/pages/${id}?export=markdown`,
      // The router decodes the path, so these URLs show the same report.
      `/en/scan/example.com/%70ages/${id}`,
      `/en/scan/example.com%2Fpages%2F${id}`,
    ]) {
      expect(await headersOf(path), path).toEqual(["no-referrer", "noindex"]);
    }
    for (const path of ["/en/scan/example.com", `/en/scan/example.com/snapshots/${id}`]) {
      expect(await headersOf(path), path).toEqual(["strict-origin-when-cross-origin", null]);
    }
    // The query holds the URL of a page that the visitor entered.
    const entered = new URLSearchParams({ page: "https://example.com/docs/token-7f3a" });
    for (const path of ["/en/scan/example.com", "/nl/%73can/example.com"]) {
      expect(await headersOf(`${path}?${entered}`), path).toEqual(["same-origin", "noindex"]);
    }
    expect(await headersOf(`/en/blog?page=2`)).toEqual(["strict-origin-when-cross-origin", null]);
  });

  it("applies private monitoring headers on host redirects, 413 and 500 responses", async () => {
    const { dependencies } = setup();
    const redirect = await handleRequest(
      get("https://www.isagentready.com/en/monitoring/access?token=secret_token_123456"),
      dependencies,
    );
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get("cache-control")).toBe("private, no-store");
    expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
    expect(redirect.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    const large = await handleRequest(
      new Request("https://isagentready.com/en/monitoring/access", {
        method: "POST",
        body: "x".repeat(1_048_577),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      dependencies,
    );
    expect(large.status).toBe(413);
    expect(large.headers.get("cache-control")).toBe("private, no-store");
    expect(large.headers.get("referrer-policy")).toBe("no-referrer");

    const failed = await handleRequest(get("https://isagentready.com/en/monitoring"), {
      ...dependencies,
      start: () => Promise.reject(new Error("router failed")),
    });
    expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toBe("private, no-store");
    expect(failed.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("applies sensitive lead headers, strict CSP and disables analytics on lead token paths", async () => {
    const { calls, dependencies } = setup();
    const page = await handleRequest(
      get("https://isagentready.com/en/verify/tok_123"),
      dependencies,
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("x-robots-tag")).toBe("noindex");
    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toContain("posthog");
    expect(calls[0]?.analytics).toBeNull();

    const oneClick = await handleRequest(
      new Request("https://isagentready.com/unsubscribe/tok_123", { method: "POST" }),
      dependencies,
    );
    expect(oneClick.status).toBe(200);
    expect(oneClick.headers.get("cache-control")).toBe("no-store");
    expect(oneClick.headers.get("referrer-policy")).toBe("no-referrer");
    expect(oneClick.headers.get("x-robots-tag")).toBe("noindex");
    expect(oneClick.headers.get("content-security-policy")).toBeNull();

    const hostRedir = await handleRequest(
      get("https://www.isagentready.com/nl/unsubscribe/tok_123"),
      dependencies,
    );
    expect(hostRedir.status).toBe(301);
    expect(hostRedir.headers.get("cache-control")).toBe("no-store");
    expect(hostRedir.headers.get("referrer-policy")).toBe("no-referrer");
    expect(hostRedir.headers.get("x-robots-tag")).toBe("noindex");

    for (const variantUrl of [
      "https://www.isagentready.com/en//verify/tok_123",
      "https://isagentready.com/EN/verify/tok_123",
      "https://isagentready.com/de/unsubscribe/tok_123",
    ]) {
      const variant = await handleRequest(get(variantUrl), dependencies);
      expect(variant.status, variantUrl).toBe(301);
      expect(variant.headers.get("cache-control"), variantUrl).toBe("no-store");
      expect(variant.headers.get("referrer-policy"), variantUrl).toBe("no-referrer");
      expect(variant.headers.get("x-robots-tag"), variantUrl).toBe("noindex");
    }

    const large = await handleRequest(
      new Request("https://isagentready.com/en/verify/tok_123", {
        method: "POST",
        body: "x".repeat(1_048_577),
      }),
      dependencies,
    );
    expect(large.status).toBe(413);
    expect(large.headers.get("cache-control")).toBe("no-store");
    expect(large.headers.get("referrer-policy")).toBe("no-referrer");

    const failed = await handleRequest(get("https://isagentready.com/nl/unsubscribe/tok_123"), {
      ...dependencies,
      start: () => Promise.reject(new Error("router failed")),
    });
    expect(failed.status).toBe(500);
    expect(failed.headers.get("cache-control")).toBe("no-store");
    expect(failed.headers.get("referrer-policy")).toBe("no-referrer");
    expect(failed.headers.get("x-robots-tag")).toBe("noindex");
    expect(failed.headers.get("content-security-policy")).toContain("connect-src 'none'");
  });

  const auditSetup = (): PipelineDependencies => {
    const { dependencies } = setup();
    return {
      ...dependencies,
      route: (pathname) =>
        /^\/(en|nl)\/audits(?:\/|$)/.test(pathname)
          ? { kind: "locale", methods: new Set(["GET", "HEAD", "POST"]) }
          : dependencies.route(pathname),
    };
  };

  it("applies private audit headers on host redirects", async () => {
    const auditDependencies = auditSetup();
    for (const redirectUrl of [
      "https://www.isagentready.com/en/audits/access?token=secret_token_123456",
      "https://www.isagentready.com/en//audits/access?token=secret_token_123456",
      "https://www.isagentready.com//en/audits/access?token=secret_token_123456",
    ]) {
      const redirect = await handleRequest(get(redirectUrl), auditDependencies);
      expect(redirect.status, redirectUrl).toBe(301);
      expect(redirect.headers.get("cache-control"), redirectUrl).toBe("private, no-store");
      expect(redirect.headers.get("referrer-policy"), redirectUrl).toBe("no-referrer");
      expect(redirect.headers.get("x-robots-tag"), redirectUrl).toBe("noindex, nofollow");
    }
  });

  it("applies private audit headers on 413 responses", async () => {
    const auditDependencies = auditSetup();
    const large = await handleRequest(
      new Request("https://isagentready.com/en/audits/checkout", {
        method: "POST",
        body: "x".repeat(1_048_577),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      auditDependencies,
    );
    expect(large.status).toBe(413);
    expect(large.headers.get("cache-control")).toBe("private, no-store");
    expect(large.headers.get("referrer-policy")).toBe("no-referrer");
    expect(large.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("applies private audit headers on 500 error fallback responses", async () => {
    const auditDependencies = auditSetup();
    for (const path of ["/en/audits/x", "/nl/audits/x"]) {
      const failed = await handleRequest(get(`https://isagentready.com${path}`), {
        ...auditDependencies,
        start: () => Promise.reject(new Error("router failed")),
      });
      expect(failed.status, path).toBe(500);
      expect(failed.headers.get("cache-control"), path).toBe("private, no-store");
      expect(failed.headers.get("referrer-policy"), path).toBe("no-referrer");
      expect(failed.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      expect(failed.headers.get("content-security-policy"), path).not.toBeNull();
    }
  });
});
