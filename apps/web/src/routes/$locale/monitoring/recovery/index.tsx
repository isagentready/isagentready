import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { linkPath } from "../../../../pages/monitoring/paths.ts";
import {
  confirmationHeadFor,
  LinkConfirmation,
  LinkResult,
} from "../../../../pages/monitoring/links.tsx";
import { loadLinkReady } from "../../../../pages/monitoring/link-ready.ts";
import { postedLink } from "../../../../pages/monitoring/route-data.ts";
import {
  postConfirmation,
  exchangeQueryLink,
} from "../../../../server/monitoring-link-handlers.ts";

/**
 * A port of `MonitoringEmailController.recovery_form/2 and confirm_recovery/2`. The first request of a link with `?token=` moves
 * the token to a private cookie and answers `303` without the token. The
 * page then asks for a confirmation; only its post uses the link.
 */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const { posted, ready } = Route.useLoaderData();
  return posted === null ? (
    <LinkConfirmation
      kind="recovery"
      locale={context.locale}
      action={linkPath("recovery", context.locale)}
      ready={ready}
    />
  ) : (
    <LinkResult answer={posted} kind="recovery" locale={context.locale} />
  );
};

export const Route = createFileRoute("/$locale/monitoring/recovery/")({
  loader: async (options) => {
    const posted = postedLink(options);
    return { posted, ready: posted === null && (await loadLinkReady({ data: "recovery" })) };
  },
  head: confirmationHeadFor("recovery"),
  server: {
    handlers: {
      GET: ({ request, params, next }) =>
        exchangeQueryLink(request, "recovery", params.locale) ?? next(),
      POST: ({ request, params, next }) =>
        postConfirmation(request, "recovery", params.locale, next),
    },
  },
  component: Page,
});
