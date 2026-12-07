import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../../server/env.ts";
import { internalApi } from "../../../../server/internal-api.ts";
import { accessLink } from "../../../../server/site-audit-routes.ts";

/** `GET /:locale/audits/:id/access-link`: port of `SiteAuditController.access_link/2`. */
export const Route = createFileRoute("/$locale/audits/$id/access-link")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        accessLink(internalApi(workerEnv()), request, params.locale, params.id),
    },
  },
});
