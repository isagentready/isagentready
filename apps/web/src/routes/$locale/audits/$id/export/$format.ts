import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../../../server/env.ts";
import { internalApi } from "../../../../../server/internal-api.ts";
import { exportFile } from "../../../../../server/site-audit-routes.ts";

/** `GET /:locale/audits/:id/export/:format`: port of `SiteAuditController.export/2`. */
export const Route = createFileRoute("/$locale/audits/$id/export/$format")({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        exportFile(internalApi(workerEnv()), request, params.id, params.format),
    },
  },
});
