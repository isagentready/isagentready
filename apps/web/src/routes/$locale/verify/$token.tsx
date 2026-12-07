import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { leadHead, VerifyLeadPage } from "../../../pages/leads/page.tsx";
import { postedVerifyOutcome } from "../../../pages/leads/route-data.ts";
import { postVerify } from "../../../server/leads-handlers.ts";

const VerifyPage = (): ReactElement => (
  <VerifyLeadPage
    locale={Route.useRouteContext().locale}
    token={Route.useParams().token}
    outcome={Route.useLoaderData()}
  />
);

/** Phoenix: `GET` and `POST /:locale/verify/:token` (`LeadController.verify_form`, `verify`). */
export const Route = createFileRoute("/$locale/verify/$token")({
  loader: postedVerifyOutcome,
  head: leadHead("verify"),
  component: VerifyPage,
  server: {
    handlers: {
      POST: ({ request, params, next }) => postVerify(request, params.token, next),
    },
  },
});
