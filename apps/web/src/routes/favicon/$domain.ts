import { createFileRoute } from "@tanstack/react-router";

/**
 * Phoenix: `GET /favicon/:domain`. The API Worker serves the favicon proxy (`faviconRoute.ts`);
 * this route forwards the request through the service binding, with its path, query and headers.
 * The rankings page loads one favicon per row.
 */
export const Route = createFileRoute("/favicon/$domain")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { workerEnv } = await import("../../server/env.ts");
        return workerEnv().API.fetch(new Request(request));
      },
    },
  },
});
