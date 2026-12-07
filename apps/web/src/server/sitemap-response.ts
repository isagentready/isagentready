/** The responses of the sitemap routes. The data comes from the shell and the providers. */
import { listPosts } from "../blog/posts.ts";
import { siteForHost } from "../shell/site.ts";
import { sitemapProviders } from "../slots/sitemap-providers.ts";
import { currentCheckpointIds } from "./methodology.ts";
import { scanSitemap, sitemapIndex, staticSitemap, type SitemapInput } from "./sitemap.ts";

const xml = (body: string): Response =>
  new Response(body, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=600, s-maxage=3600",
    },
  });

const input = async (request: Request): Promise<SitemapInput> => {
  const site = siteForHost(new URL(request.url).hostname);
  const [scannedDomains, industrySlugs, toolPaths] = await Promise.all([
    sitemapProviders.scannedDomains(),
    sitemapProviders.industrySlugs(),
    sitemapProviders.toolPaths(),
  ]);
  return {
    site,
    scannedDomains,
    posts: site.showBlog ? listPosts("en") : [],
    industrySlugs,
    toolPaths,
    checkpointIds: currentCheckpointIds(),
  };
};

/** `index` gives `/sitemap.xml`. Each other name is a file of `/sitemaps`. */
export const sitemapResponse = async (request: Request, file: string): Promise<Response> => {
  const data = await input(request);
  if (file === "index") {
    return xml(sitemapIndex(data));
  }
  if (file === "static.xml") {
    return xml(staticSitemap(data));
  }
  const page = scanSitemap(data, file);
  return page === null
    ? // `send_resp(conn, 404, "Not found")` sets no content type. A byte body gets none either.
      new Response(new TextEncoder().encode("Not found"), { status: 404 })
    : xml(page);
};
