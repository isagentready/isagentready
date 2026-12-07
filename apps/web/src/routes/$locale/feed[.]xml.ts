import { createFileRoute } from "@tanstack/react-router";
import { listPosts } from "../../blog/posts.ts";
import { atomFeed } from "../../server/feed.ts";
import { siteBaseUrl, siteForHost, sites } from "../../shell/site.ts";

/** `GET /:locale/feed.xml`: the Atom feed of the blog, as `FeedController.index/2`. */
export const Route = createFileRoute("/$locale/feed.xml")({
  server: {
    handlers: {
      GET: ({ request, params }) => {
        const main = siteBaseUrl(sites.isagentready);
        if (siteForHost(new URL(request.url).hostname).key === "webmcpaudit") {
          return new Response(null, {
            status: 301,
            headers: { location: `${main}/${params.locale}/feed.xml` },
          });
        }
        return new Response(
          atomFeed(
            main,
            params.locale,
            listPosts(params.locale),
            new Date().toISOString().slice(0, 10),
          ),
          {
            headers: {
              "content-type": "application/atom+xml; charset=utf-8",
              "cache-control": "public, max-age=3600, s-maxage=86400",
            },
          },
        );
      },
    },
  },
});
