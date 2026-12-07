import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../server/env.ts";
import { internalApi } from "../../../server/internal-api.ts";
import { access } from "../../../server/site-audit-routes.ts";

/** `GET /:locale/audits/access`: port of `SiteAuditController.access/2`. */
export const Route = createFileRoute("/$locale/audits/access")({
  server: {
    handlers: {
      GET: ({ request, params }) => access(internalApi(workerEnv()), request, params.locale),
    },
  },
});
