import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { confirmationHeadFor, LinkResult } from "../../../../../pages/monitoring/links.tsx";
import { postedLink } from "../../../../../pages/monitoring/route-data.ts";
import {
  exchangePathLink,
  postConfirmation,
} from "../../../../../server/monitoring-link-handlers.ts";

const VerifyTokenPage = (): ReactElement => (
  <LinkResult answer={Route.useLoaderData()} kind="email" locale={Route.useRouteContext().locale} />
);

/** Legacy path-token route for `MonitoringEmailController.verify_email/2`. */
export const Route = createFileRoute("/$locale/monitoring/email/verify/$token")({
  loader: postedLink,
  head: confirmationHeadFor("email"),
  server: {
    handlers: {
      GET: ({ params }) => exchangePathLink("email", params.token, params.locale),
      POST: ({ request, params, next }) =>
        postConfirmation(request, "email", params.locale, next, params.token),
    },
  },
  component: VerifyTokenPage,
});
