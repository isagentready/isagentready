import { createFileRoute } from "@tanstack/react-router";
import { sitemapIndexResponse } from "../server/sitemap-response.ts";

/** `GET /sitemap.xml`: the sitemap index, as `SitemapController.index/2`. */
export const Route = createFileRoute("/sitemap.xml")({
  server: { handlers: { GET: ({ request }) => sitemapIndexResponse(request) } },
});
