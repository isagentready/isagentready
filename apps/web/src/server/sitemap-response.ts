/** The responses of the sitemap routes. The data comes from the shell and the providers. */
import { listPosts } from "../blog/posts.ts";
import { siteForHost } from "../shell/site.ts";
import { sitemapProviders } from "../slots/sitemap-providers.ts";
import { currentCheckpointIds } from "./methodology.ts";
import {
  scanSitemap,
  scanSitemapPage,
  sitemapIndex,
  staticSitemap,
  type SitemapInput,
} from "./sitemap.ts";

// `send_resp(conn, 404, "Not found")` sets no content type. A byte body gets none either.
const notFound = (): Response =>
  new Response(new TextEncoder().encode("Not found"), { status: 404 });

const xml = (body: string): Response =>
  new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=600, s-maxage=3600",
    },
  });

const input = async (request: Request): Promise<SitemapInput | Response> => {
  const site = siteForHost(new URL(request.url).hostname);
  const visitor = { ip: request.headers.get("cf-connecting-ip") };
  const [scannedDomainsResult, industrySlugs, toolPaths] = await Promise.all([
    sitemapProviders.scannedDomains(visitor),
    sitemapProviders.industrySlugs(),
    sitemapProviders.toolPaths(),
  ]);
  if (!scannedDomainsResult.ok) {
    return scannedDomainsResult.error.kind === "rate-limited"
      ? new Response(new TextEncoder().encode("Too many requests"), {
          status: 429,
          headers: {
            "retry-after": String(scannedDomainsResult.error.retryAfterSeconds),
            "cache-control": "no-store",
          },
        })
      : new Response(new TextEncoder().encode("Service unavailable"), {
          status: 503,
          headers: { "cache-control": "no-store" },
        });
  }
  return {
    site,
    scannedDomains: scannedDomainsResult.data,
    posts: site.showBlog ? listPosts("en") : [],
    industrySlugs,
    toolPaths,
    checkpointIds: currentCheckpointIds(),
  };
};

/** `GET /sitemap.xml`: the sitemap index. */
export const sitemapIndexResponse = async (request: Request): Promise<Response> => {
  const data = await input(request);
  if (data instanceof Response) {
    return data;
  }
  return xml(sitemapIndex(data));
};

/** `GET /sitemaps/:filename`: `static.xml` or a `scans-<n>.xml` page. */
export const sitemapFileResponse = async (request: Request, file: string): Promise<Response> => {
  if (file !== "static.xml" && scanSitemapPage(file) === null) {
    return notFound();
  }
  const data = await input(request);
  if (data instanceof Response) {
    return data;
  }
  if (file === "static.xml") {
    return xml(staticSitemap(data));
  }
  const page = scanSitemap(data, file);
  return page === null ? notFound() : xml(page);
};
