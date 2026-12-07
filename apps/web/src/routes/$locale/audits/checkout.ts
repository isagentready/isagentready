import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../server/env.ts";
import { internalApi } from "../../../server/internal-api.ts";
import { checkout } from "../../../server/site-audit-routes.ts";

/** `POST /:locale/audits/checkout`: port of `SiteAuditController.checkout/2`. */
export const Route = createFileRoute("/$locale/audits/checkout")({
  server: {
    handlers: {
      POST: ({ request, params }) => checkout(internalApi(workerEnv()), request, params.locale),
    },
  },
});
