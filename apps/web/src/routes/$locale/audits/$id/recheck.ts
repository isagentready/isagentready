import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../../server/env.ts";
import { internalApi } from "../../../../server/internal-api.ts";
import { orderPost } from "../../../../server/site-audit-routes.ts";

/** `POST /:locale/audits/:id/recheck`: port of `SiteAuditController.recheck/2`. */
export const Route = createFileRoute("/$locale/audits/$id/recheck")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        orderPost(internalApi(workerEnv()), request, params.locale, params.id, "recheck"),
    },
  },
});
