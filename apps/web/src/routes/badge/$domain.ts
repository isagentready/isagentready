import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../server/env.ts";

/**
 * Phoenix: `GET /badge/:domain`. The API Worker renders the badge SVG (`badgeRoute`). The web
 * app passes the request through the service binding, as for `/favicon/:domain`, so the cache
 * headers of the API reach the browser.
 */
export const Route = createFileRoute("/badge/$domain")({
  server: {
    handlers: {
      GET: ({ request }) => workerEnv().API.fetch(request),
    },
  },
});
