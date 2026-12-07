import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { linkText } from "../../../../pages/monitoring/copy.ts";
import { LegacyAccess } from "../../../../pages/monitoring/links.tsx";
import { postedLegacy } from "../../../../pages/monitoring/route-data.ts";
import { postLegacyForm } from "../../../../server/monitoring-link-handlers.ts";
import { pageHead } from "../../../../shell/head.ts";

/** A port of `MonitoringAccessController.legacy_show/2` and `legacy_create/2`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const { siteId } = Route.useParams();
  const state = Route.useLoaderData();
  return (
    <LegacyAccess
      locale={context.locale}
      action={`/${context.locale}/monitoring/${encodeURIComponent(siteId)}/legacy-access`}
      state={state ?? "form"}
    />
  );
};

export const Route = createFileRoute("/$locale/monitoring/$siteId/legacy-access")({
  loader: (options) => postedLegacy(options),
  head: ({ match }) =>
    pageHead(match, {
      pageTitle: linkText.legacyHeading(match.context.locale),
      seo: { robots: "noindex, nofollow" },
    }),
  server: {
    handlers: {
      POST: ({ request, params, next }) =>
        postLegacyForm(request, params.locale, params.siteId, next),
    },
  },
  component: Page,
});
