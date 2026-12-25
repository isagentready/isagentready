import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { confirmationHeadFor, LinkResult } from "../../../../pages/monitoring/links.tsx";
import { postedLink } from "../../../../pages/monitoring/route-data.ts";
import { exchangePathLink, postConfirmation } from "../../../../server/monitoring-link-handlers.ts";

const RecoveryTokenPage = (): ReactElement => (
  <LinkResult
    answer={Route.useLoaderData()}
    kind="recovery"
    locale={Route.useRouteContext().locale}
  />
);

/** Legacy path-token route for `MonitoringEmailController.confirm_recovery/2`. */
export const Route = createFileRoute("/$locale/monitoring/recovery/$token")({
  loader: postedLink,
  head: confirmationHeadFor("recovery"),
  server: {
    handlers: {
      GET: ({ params }) => exchangePathLink("recovery", params.token, params.locale),
      POST: ({ request, params, next }) =>
        postConfirmation(request, "recovery", params.locale, next, params.token),
    },
  },
  component: RecoveryTokenPage,
});
