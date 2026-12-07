import { createFileRoute } from "@tanstack/react-router";
import { createApiClient } from "../../server/api-client.ts";
import { workerEnv } from "../../server/env.ts";

/**
 * `GET /health/detailed`. Phoenix checks the database. The web app has no database, so it checks
 * the API Worker, which owns the data: 200 `{"status":"ok"}` or 503 `{"status":"degraded"}`.
 */
export const Route = createFileRoute("/health/detailed")({
  server: {
    handlers: {
      GET: async () => {
        const health = await createApiClient(workerEnv().API).health();
        return Response.json(
          { status: health.ok ? "ok" : "degraded" },
          {
            status: health.ok ? 200 : 503,
            headers: { "cache-control": "max-age=0, private, must-revalidate" },
          },
        );
      },
    },
  },
});
