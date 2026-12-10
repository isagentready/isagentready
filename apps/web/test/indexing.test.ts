/**
 * Search engine indexing per stage: only production allows it. A preview stage on a
 * `workers.dev` host must not reach a search index.
 */
import { describe, expect, it } from "vite-plus/test";
import { indexingAssets, searchIndexing } from "@isagentready/api/indexing";
import { handleStageRequest, type PipelineDependencies } from "../src/shell/pipeline.ts";

const dependencies = (stage: string | undefined): PipelineDependencies => ({
  env: stage === undefined ? {} : { ISAGENTREADY_ENV: stage },
  start: async (request) =>
    new Response("<html><body>page</body></html>", {
      status: new URL(request.url).pathname.endsWith("/__no-such-page") ? 404 : 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    }),
  api: async () => Response.json({ api: true }),
  internal: { fetch: async () => Response.json({ internal: true }) },
  route: (pathname) =>
    pathname === "/en/about"
      ? { kind: "locale", methods: new Set(["GET", "HEAD"]) }
      : { kind: "none", methods: new Set() },
});

const fetchPath = (stage: string | undefined, path: string): Promise<Response> =>
  handleStageRequest(new Request(`https://isagentready.com${path}`), dependencies(stage));

describe("searchIndexing", () => {
  it("allows indexing only for the production stage", () => {
    expect(searchIndexing("production")).toBe("allow");
    for (const stage of ["preview", "development", "", undefined, "Production"]) {
      expect(searchIndexing(stage)).toBe("block");
    }
  });
});

describe("indexingAssets", () => {
  it("keeps the asset layer of production as it is", () => {
    expect(indexingAssets("allow")).toBeUndefined();
  });

  it("marks each static file and sends robots.txt to the Worker on another stage", () => {
    expect(indexingAssets("block")).toEqual({
      headers: "/*\n  X-Robots-Tag: noindex, nofollow\n",
      runWorkerFirst: ["/robots.txt"],
    });
  });
});

describe("the pipeline on a stage that blocks indexing", () => {
  it("sends X-Robots-Tag on a page, an API path, a redirect and a 404", async () => {
    for (const path of ["/en/about", "/api/v1/scan/example.com", "/", "/no-such-page"]) {
      const response = await fetchPath("preview", path);
      expect(response.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
    }
  });

  it("serves a robots.txt that disallows every path", async () => {
    const response = await fetchPath("preview", "/robots.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("User-agent: *\nDisallow: /\n");
  });

  it("blocks indexing when the Worker has no stage binding", async () => {
    const response = await fetchPath(undefined, "/en/about");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

describe("the pipeline on production", () => {
  it("sends no X-Robots-Tag", async () => {
    for (const path of ["/en/about", "/api/v1/scan/example.com", "/", "/no-such-page"]) {
      const response = await fetchPath("production", path);
      expect(response.headers.get("x-robots-tag"), path).toBeNull();
    }
  });

  it("leaves /robots.txt to the static file of the asset layer", async () => {
    // The asset layer serves `public/robots.txt` before the Worker runs. The Worker treats a
    // request that reaches it as any other path, and never sends the blocking file.
    const response = await fetchPath("production", "/robots.txt");
    expect(response.status).not.toBe(200);
    expect(await response.text()).not.toContain("Disallow: /\n");
  });
});
