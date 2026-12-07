import { createFileRoute } from "@tanstack/react-router";
import { internalApi } from "../../../server/internal-api.ts";
import { workerEnv } from "../../../server/env.ts";
import { localeOf, monitoringPost } from "../../../server/monitoring-routes.ts";

/** `POST /:locale/monitoring/workspace`: the action `save_to_workspace`, then a redirect. */
export const Route = createFileRoute("/$locale/monitoring/workspace")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const result = await monitoringPost(internalApi(workerEnv()), request, {
          locale: localeOf(params.locale),
          siteId: null,
          fixedAction: "save_to_workspace",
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
