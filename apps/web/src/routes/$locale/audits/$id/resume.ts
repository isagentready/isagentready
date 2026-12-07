import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../../server/env.ts";
import { internalApi } from "../../../../server/internal-api.ts";
import { orderPost } from "../../../../server/site-audit-routes.ts";

/** `POST /:locale/audits/:id/resume`: port of `SiteAuditController.resume/2`. */
export const Route = createFileRoute("/$locale/audits/$id/resume")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        orderPost(internalApi(workerEnv()), request, params.locale, params.id, "resume"),
    },
  },
});
