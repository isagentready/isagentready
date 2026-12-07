import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { leadHead, UnsubscribeLeadPage } from "../../../pages/leads/page.tsx";
import { postedUnsubscribeOutcome } from "../../../pages/leads/route-data.ts";
import { postUnsubscribe } from "../../../server/leads-handlers.ts";

const UnsubscribePage = (): ReactElement => (
  <UnsubscribeLeadPage
    locale={Route.useRouteContext().locale}
    token={Route.useParams().token}
    outcome={Route.useLoaderData()}
  />
);

/**
 * Phoenix: `GET` and `POST /:locale/unsubscribe/:token`
 * (`LeadController.unsubscribe_form`, `unsubscribe`).
 */
export const Route = createFileRoute("/$locale/unsubscribe/$token")({
  loader: postedUnsubscribeOutcome,
  head: leadHead("unsubscribe"),
  component: UnsubscribePage,
  server: {
    handlers: {
      POST: ({ request, params, next }) => postUnsubscribe(request, params.token, next),
    },
  },
});
