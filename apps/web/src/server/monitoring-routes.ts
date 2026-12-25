/**
 * The form posts and the e-mail links of the monitoring pages. Port of the
 * events of `MonitoringLive` and of `MonitoringAccessController`,
 * `MonitoringEmailController`, `MonitoringOwnershipController` and
 * `MonitoringWorkspaceController`.
 *
 * - A post must come from a page of this site (`Origin`, `Sec-Fetch-Site`);
 *   the cookies are `SameSite=Lax`. Another site gets `403`.
 * - A post that changes state answers `303` to the page without the post
 *   (post, redirect, get). A form with errors renders the page with its
 *   values and errors.
 * - The first request of an e-mail link moves the token to a private cookie
 *   and answers `303` to the same path without the token. The page then asks
 *   for a confirmation; only the post of that page uses the link, so a link
 *   scanner that opens the URL does not use it.
 */
import { ActionName, type ActionAnswer } from "@isagentready/monitoring-page/model";
import * as Schema from "effect/Schema";
import { isSameSitePost } from "./site-audit-cookies.ts";
import type { ApiFetcher } from "./internal-api.ts";
import {
  clearLinkCookie,
  clearSessionCookie,
  isLinkToken,
  linkCookie,
  linkToken,
  noticeCookie,
  postAction,
  postLegacy,
  readForm,
  safeRedirect,
  sessionCookie,
  useLink,
} from "./monitoring.ts";

import { type Locale, type LinkKind, linkPath } from "../pages/monitoring/paths.ts";
import type { LinkOutcome } from "../pages/monitoring/route-data.ts";

export { localeOf } from "../pages/monitoring/paths.ts";

const forbidden = (): Response =>
  new Response("Forbidden", {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

/** A `303` to a path, with cookies. */
export const seeOther = (location: string, cookies: ReadonlyArray<string>): Response => {
  const headers = new Headers({ location });
  for (const value of cookies) {
    headers.append("set-cookie", value);
  }
  return new Response(null, { status: 303, headers });
};

/** The fields of a form, without the action. A field that repeats keeps each value. */
const fieldsOf = (form: URLSearchParams): Record<string, string | Array<string>> => {
  const fields: Record<string, string | Array<string>> = {};
  for (const [name, value] of form) {
    if (name === "_action" || name.length > 64) {
      continue;
    }
    const known = fields[name];
    fields[name] =
      known === undefined ? value : [...(typeof known === "string" ? [known] : known), value];
  }
  return fields;
};

const isActionName = Schema.is(ActionName);

const sessionCookies = (answer: ActionAnswer): ReadonlyArray<string> => {
  switch (answer.session._tag) {
    case "Set":
      return [sessionCookie(answer.session.token)];
    case "Clear":
      return [clearSessionCookie()];
    default:
      return [];
  }
};

/** What a post gives: a response, or the answer of a form to render. */
type PostResult =
  | { readonly kind: "response"; readonly response: Response }
  | { readonly kind: "render"; readonly answer: ActionAnswer };

/**
 * Runs a form post of a monitoring page. `fixedAction` names the action of
 * a route that has one (`ownership/check`, `workspace`, `logout`).
 */
export const monitoringPost = async (
  api: ApiFetcher,
  request: Request,
  input: {
    readonly locale: Locale;
    readonly siteId: string | null;
    readonly fixedAction?: ActionName;
  },
): Promise<PostResult> => {
  const page =
    input.siteId === null
      ? `/${input.locale}/monitoring`
      : `/${input.locale}/monitoring/${input.siteId}`;
  if (!isSameSitePost(request)) {
    return { kind: "response", response: forbidden() };
  }
  const form = (await readForm(request)) ?? new URLSearchParams();
  const action = input.fixedAction ?? form.get("_action");
  if (!isActionName(action)) {
    return {
      kind: "response",
      response: seeOther(page, [noticeCookie({ kind: "alert", key: "failed" })]),
    };
  }
  const answer = await postAction(api, request, {
    action,
    locale: input.locale,
    siteId: input.siteId,
    fields: fieldsOf(form),
  });
  if (answer === null || answer === "rate_limited") {
    const key = answer === null ? "failed" : "rate_limited_request";
    return { kind: "response", response: seeOther(page, [noticeCookie({ kind: "alert", key })]) };
  }
  if (answer.redirect === null) {
    return { kind: "render", answer };
  }
  return {
    kind: "response",
    response: seeOther(safeRedirect(answer.redirect, input.locale), [
      ...sessionCookies(answer),
      ...(answer.notice === null ? [] : [noticeCookie(answer.notice)]),
    ]),
  };
};

/**
 * The first request of an e-mail link: the token goes to the link cookie,
 * and the answer is a `303` to the confirmation page without the token.
 * Without a valid token, `null`: the page renders.
 */
export const exchangeLink = (
  kind: LinkKind,
  token: string | null,
  locale: Locale,
): Response | null =>
  isLinkToken(token) ? seeOther(linkPath(kind, locale), [linkCookie(kind, token)]) : null;

/**
 * What a link confirmation gives: a response, or the answer to render with
 * the `Set-Cookie` values of the link cookie.
 */
type LinkResult =
  | { readonly kind: "response"; readonly response: Response }
  | {
      readonly kind: "render";
      readonly answer: LinkOutcome;
      readonly cookies: ReadonlyArray<string>;
    };

/** True when the link was not used, so it can work at the next try. */
const canTryAgain = (answer: LinkOutcome): boolean =>
  answer === "rate_limited" || answer === "unavailable";

/**
 * The link cookie after a rendered answer. A used, invalid or confirmed link
 * clears it. A link that can work at the next try stays: a token of the path
 * or of the form replaces the cookie, and a token of the cookie stays.
 */
const linkCookiesAfter = (
  answer: LinkOutcome,
  kind: LinkKind,
  token: string,
  cookieToken: string | null,
): ReadonlyArray<string> => {
  if (!canTryAgain(answer)) {
    return [clearLinkCookie()];
  }
  return token === cookieToken ? [] : [linkCookie(kind, token)];
};

/**
 * The post of a link confirmation. The token comes from the path, from the
 * form field that the script of the page fills from a URL fragment (a link
 * of the Phoenix e-mails), or from the link cookie, in this order. A fresh
 * fragment token wins over a link cookie of an older link.
 */
export const confirmLink = async (
  api: ApiFetcher,
  request: Request,
  kind: LinkKind,
  locale: Locale,
  pathToken: string | null = null,
): Promise<LinkResult> => {
  if (!isSameSitePost(request)) {
    return { kind: "response", response: forbidden() };
  }
  const form = await readForm(request);
  const posted = form?.get("access_token") ?? form?.get("confirmation_token") ?? null;
  const formToken = isLinkToken(posted) ? posted : null;
  const cookieToken = linkToken(request, kind);
  const token = (isLinkToken(pathToken) ? pathToken : null) ?? formToken ?? cookieToken;
  if (token === null) {
    return { kind: "render", answer: { _tag: "Invalid" }, cookies: [clearLinkCookie()] };
  }
  const answer = (await useLink(api, request, { kind, token, locale })) ?? "unavailable";
  if (typeof answer === "object" && answer._tag === "Opened") {
    return {
      kind: "response",
      response: seeOther(safeRedirect(answer.redirect, locale), [
        sessionCookie(answer.token),
        clearLinkCookie(),
      ]),
    };
  }
  return {
    kind: "render",
    answer,
    cookies: linkCookiesAfter(answer, kind, token, cookieToken),
  };
};

/** The answer of the legacy form to render. */
type LegacyResult =
  | { readonly kind: "response"; readonly response: Response }
  | { readonly kind: "render"; readonly state: "accepted" | "invalid_email" | "missing" };

/** Port of `MonitoringAccessController.legacy_create/2`. */
export const legacyPost = async (
  api: ApiFetcher,
  request: Request,
  locale: Locale,
  siteId: string,
): Promise<LegacyResult> => {
  if (!isSameSitePost(request)) {
    return { kind: "response", response: forbidden() };
  }
  const form = await readForm(request);
  const email = form?.get("email") ?? "";
  const managementToken = form?.get("management_token") ?? "";
  if (email === "" || managementToken === "") {
    return { kind: "render", state: "missing" };
  }
  const answer = await postLegacy(api, request, {
    siteId: siteId.slice(0, 64),
    managementToken: managementToken.slice(0, 512),
    email: email.slice(0, 1024),
    locale,
  });
  return {
    kind: "render",
    state:
      answer !== null && answer !== "rate_limited" && answer._tag === "InvalidEmail"
        ? "invalid_email"
        : "accepted",
  };
};

/** The HTTP status of a link confirmation render. */
export const linkResultStatus = (answer: LinkOutcome): number => {
  if (answer === "rate_limited") {
    return 429;
  }
  if (answer === "unavailable") {
    return 503;
  }
  return answer._tag === "Invalid" ? 404 : 200;
};

/** The HTTP status of a legacy migration post: 202 when accepted, 422 on field errors. */
export const legacyStateStatus = (state: "accepted" | "invalid_email" | "missing"): number =>
  state === "accepted" ? 202 : 422;
