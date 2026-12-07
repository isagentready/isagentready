import type { LinkAnswer } from "@isagentready/monitoring-page/model";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { type LinkKind, linkPath, localeOf } from "../pages/monitoring/paths.ts";
import { internalApi } from "./internal-api.ts";
import { workerEnv } from "./env.ts";
import {
  confirmLink,
  exchangeLink,
  legacyPost,
  legacyStateStatus,
  linkResultStatus,
} from "./monitoring-routes.ts";

/** Exchanges a path token for the link cookie or redirects to the confirmation page. */
export const exchangePathLink = (kind: LinkKind, token: string, locale: string): Response =>
  exchangeLink(kind, token, localeOf(locale)) ??
  new Response(null, { status: 303, headers: { location: linkPath(kind, localeOf(locale)) } });

/** Exchanges a query token for the confirmation cookie and its clean URL. */
export const exchangeQueryLink = (
  request: Request,
  kind: LinkKind,
  locale: string,
): Response | null =>
  exchangeLink(kind, new URL(request.url).searchParams.get("token"), localeOf(locale));

/** Confirms the link and passes its result to the page for the same request. */
export const postConfirmation = async <A>(
  request: Request,
  kind: LinkKind,
  locale: string,
  next: (options: { context: { monitoringLink: LinkAnswer | "rate_limited" } }) => A | Promise<A>,
  pathToken: string | null = null,
): Promise<Response | A> => {
  const result = await confirmLink(
    internalApi(workerEnv()),
    request,
    kind,
    localeOf(locale),
    pathToken,
  );
  if (result.kind === "response") {
    return result.response;
  }
  setResponseStatus(linkResultStatus(result.answer));
  if (result.cookies.length > 0) {
    setResponseHeader("set-cookie", [...result.cookies]);
  }
  return next({ context: { monitoringLink: result.answer } });
};

/** Handles a legacy migration post and sets the HTTP status on the rendered page. */
export const postLegacyForm = async <A>(
  request: Request,
  locale: string,
  siteId: string,
  next: (options: {
    context: { monitoringLegacy: "accepted" | "invalid_email" | "missing" };
  }) => A | Promise<A>,
): Promise<Response | A> => {
  const result = await legacyPost(internalApi(workerEnv()), request, localeOf(locale), siteId);
  if (result.kind === "response") {
    return result.response;
  }
  setResponseStatus(legacyStateStatus(result.state));
  return next({ context: { monitoringLegacy: result.state } });
};
