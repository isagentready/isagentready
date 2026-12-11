/**
 * Sitemap HTTP responses: `/sitemap.xml`, `/sitemaps/static.xml`, and `/sitemaps/scans-<n>.xml`,
 * wired through `sitemapProviders`, `internalApi`, and `api-client.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { sitemapFileResponse, sitemapIndexResponse } from "../src/server/sitemap-response.ts";

const apiState: {
  fetch: (request: Request) => Promise<Response>;
  secret: string;
} = {
  fetch: () => Promise.resolve(new Response("[]", { status: 200 })),
  secret: "test-internal-secret",
};

vi.mock("cloudflare:workers", () => ({
  get env() {
    return {
      API: { fetch: (request: Request) => apiState.fetch(request) },
      INTERNAL_API_SECRET: apiState.secret,
    };
  },
}));

const req = (path: string, ip = "198.51.100.12") =>
  new Request(`https://isagentready.com${path}`, {
    headers: { "cf-connecting-ip": ip },
  });

describe("sitemap responses", () => {
  beforeEach(() => {
    apiState.secret = "test-internal-secret";
    apiState.fetch = () => Promise.resolve(new Response("[]", { status: 200 }));
  });

  it("reads /internal/web/sitemap-domains with the internal secret and renders index, static, and scan chunks", async () => {
    const domains = Array.from({ length: 401 }, (_, index) => ({
      domain: `site-${index}.example`,
      completedAt: index === 0 ? "2026-11-30T10:00:00.000Z" : "2026-11-29T08:00:00.000Z",
    }));
    const seen: Array<{
      readonly url: string;
      readonly secret: string | null;
      readonly ip: string | null;
    }> = [];
    apiState.fetch = async (request) => {
      seen.push({
        url: request.url,
        secret: request.headers.get("x-internal-secret"),
        ip: request.headers.get("cf-connecting-ip"),
      });
      return new Response(JSON.stringify(domains), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const indexResponse = await sitemapIndexResponse(req("/sitemap.xml"));
    expect(indexResponse.status).toBe(200);
    expect(indexResponse.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const indexXml = await indexResponse.text();
    expect(indexXml).toContain("<loc>https://isagentready.com/sitemaps/static.xml</loc>");
    expect(indexXml).toContain(
      "<loc>https://isagentready.com/sitemaps/scans-1.xml</loc><lastmod>2026-11-30</lastmod>",
    );
    expect(indexXml).toContain(
      "<loc>https://isagentready.com/sitemaps/scans-2.xml</loc><lastmod>2026-11-30</lastmod>",
    );
    expect(indexXml).not.toContain("scans-3.xml");

    expect(seen).toEqual([
      {
        url: "https://api.internal/internal/web/sitemap-domains",
        secret: "test-internal-secret",
        ip: "198.51.100.12",
      },
    ]);

    const staticResponse = await sitemapFileResponse(req("/sitemaps/static.xml"), "static.xml");
    expect(staticResponse.status).toBe(200);
    const staticXml = await staticResponse.text();
    expect(staticXml).toContain(
      "<loc>https://isagentready.com/en/</loc>\n    <lastmod>2026-11-30</lastmod>",
    );
    expect(staticXml).toContain(
      "<loc>https://isagentready.com/en/rankings</loc>\n    <lastmod>2026-11-30</lastmod>",
    );

    const chunk1 = await sitemapFileResponse(req("/sitemaps/scans-1.xml"), "scans-1.xml");
    expect(chunk1.status).toBe(200);
    const chunk1Xml = await chunk1.text();
    expect(chunk1Xml).toContain("<loc>https://isagentready.com/en/scan/site-0.example</loc>");
    expect(chunk1Xml).toContain("<loc>https://isagentready.com/nl/scan/site-399.example</loc>");
    expect(chunk1Xml).not.toContain("site-400.example");

    const chunk2 = await sitemapFileResponse(req("/sitemaps/scans-2.xml"), "scans-2.xml");
    expect(chunk2.status).toBe(200);
    const chunk2Xml = await chunk2.text();
    expect(chunk2Xml).toContain("<loc>https://isagentready.com/en/scan/site-400.example</loc>");

    const missing = await sitemapFileResponse(req("/sitemaps/scans-3.xml"), "scans-3.xml");
    expect(missing.status).toBe(404);
  });

  it("returns 503 without caching when the internal API fails or returns invalid data", async () => {
    apiState.fetch = async () => new Response("error", { status: 503 });
    const unavailable = await sitemapIndexResponse(req("/sitemap.xml"));
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("no-store");

    apiState.fetch = async () =>
      new Response(JSON.stringify({ wrong: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const invalid = await sitemapFileResponse(req("/sitemaps/scans-1.xml"), "scans-1.xml");
    expect(invalid.status).toBe(503);
    expect(invalid.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 429 with retry-after when the internal API rate-limits the request", async () => {
    apiState.fetch = async () =>
      new Response("Too many requests", {
        status: 429,
        headers: { "retry-after": "120" },
      });
    const limited = await sitemapIndexResponse(req("/sitemap.xml"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("120");
    expect(limited.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 404 for invalid sitemap filenames without calling the internal API", async () => {
    const calls: Array<string> = [];
    apiState.fetch = async (request) => {
      calls.push(request.url);
      return new Response("error", { status: 503 });
    };

    for (const filename of ["index", "missing.xml", "scans-0.xml", "../etc.xml"]) {
      const response = await sitemapFileResponse(req(`/sitemaps/${filename}`), filename);
      expect(response.status, filename).toBe(404);
    }
    expect(calls).toEqual([]);
  });
});
