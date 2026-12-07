import { createFileRoute } from "@tanstack/react-router";
import { siteBaseUrl, siteForHost, sites } from "../shell/site.ts";

const redirectBody = (location: string): string =>
  `<html><body>You are being <a href="${location}">redirected</a>.</body></html>`;

/** `GET /feed.xml`: a 301 to the English feed, as `FeedController.redirect_to_default/2`. */
export const Route = createFileRoute("/feed.xml")({
  server: {
    handlers: {
      GET: ({ request }) =>
        siteForHost(new URL(request.url).hostname).key === "webmcpaudit"
          ? new Response(null, {
              status: 301,
              headers: { location: `${siteBaseUrl(sites.isagentready)}/en/feed.xml` },
            })
          : new Response(redirectBody("/en/feed.xml"), {
              status: 301,
              headers: { location: "/en/feed.xml", "content-type": "text/html; charset=utf-8" },
            }),
    },
  },
});
