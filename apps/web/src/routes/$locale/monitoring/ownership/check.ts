import { createFileRoute } from "@tanstack/react-router";
import { internalApi } from "../../../../server/internal-api.ts";
import { workerEnv } from "../../../../server/env.ts";
import { localeOf, monitoringPost } from "../../../../server/monitoring-routes.ts";

/** `POST /:locale/monitoring/ownership/check`: the action `check_proof`, then a redirect. */
export const Route = createFileRoute("/$locale/monitoring/ownership/check")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const result = await monitoringPost(internalApi(workerEnv()), request, {
          locale: localeOf(params.locale),
          siteId: null,
          fixedAction: "check_proof",
        });
        return result.kind === "response"
          ? result.response
          : new Response(null, {
              status: 303,
              headers: { location: `/${localeOf(params.locale)}/monitoring` },
            });
      },
    },
  },
});
