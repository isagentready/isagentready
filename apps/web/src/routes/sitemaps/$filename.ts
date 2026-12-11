import { createFileRoute } from "@tanstack/react-router";
import { sitemapFileResponse } from "../../server/sitemap-response.ts";

/** `GET /sitemaps/:filename`: the static sitemap or a page of scans, as `SitemapController.show/2`. */
export const Route = createFileRoute("/sitemaps/$filename")({
  server: {
    handlers: { GET: ({ request, params }) => sitemapFileResponse(request, params.filename) },
  },
});
