/**
 * The server side of the monitoring pages: the private cookies, the reading
 * of a posted form, the calls of the internal monitoring endpoints of the
 * API Worker, and the response of a form post.
 *
 * Cookies (all `__Host-`, `Path=/`, `Secure`, `HttpOnly`, `SameSite=Lax`):
 * - `__Host-iar_monitoring_session`: the raw browser session token
 *   (`iar_session_...`). It never reaches the HTML, a URL or a log.
 * - `__Host-iar_monitoring_link`: the token of an e-mail link between its
 *   first request and its confirmation, for 30 minutes at most.
 * - `__Host-iar_monitoring_notice`: the copy key of the message after a form
 *   post, read once by the next page.
 *
 * Server code only: it decodes the answers with the schemas of
 * `@isagentready/monitoring-page/model`, so the browser bundle must not
 * import it.
 */
import {
  ActionAnswer,
  type ActionName,
  LegacyAnswer,
  LinkAnswer,
  type MonitoringView,
  type Notice,
  ViewAnswer,
} from "@isagentready/monitoring-page/model";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ApiFetcher } from "./internal-api.ts";
import { parseCookies } from "./site-audit-cookies.ts";
import { readLimited } from "./request-body.ts";
import { decodeAsciiToken, type LinkKind } from "../pages/monitoring/paths.ts";

export const SESSION_COOKIE = "__Host-iar_monitoring_session";
export const LINK_COOKIE = "__Host-iar_monitoring_link";
export const NOTICE_COOKIE = "__Host-iar_monitoring_notice";

/** The session lives 30 days at most; the API Worker ends it sooner. */
const SESSION_MAX_AGE_SECONDS = 30 * 86_400;
/** An access link lives 30 minutes, a channel link 24 hours; the cookie holds it 30 minutes. */
const LINK_MAX_AGE_SECONDS = 1_800;
const NOTICE_MAX_AGE_SECONDS = 60;

/** The largest form body of a monitoring post. The forms send short fields. */
const MAX_FORM_BYTES = 16_384;

/** The kinds of e-mail links. */

const tokenPattern = /^[A-Za-z0-9._~+/=-]{8,512}$/;
const noticePattern = /^(status|alert)\.([a-z_]{1,64})$/;

/** The session token of a request, or an empty string. */
export const sessionToken = (request: Request): string => {
  const value = parseCookies(request.headers.get("cookie")).get(SESSION_COOKIE) ?? "";
  return tokenPattern.test(value) ? value : "";
};

/** The link token of a kind in the link cookie, or `null`. */
export const linkToken = (request: Request, kind: LinkKind): string | null => {
  const value = parseCookies(request.headers.get("cookie")).get(LINK_COOKIE) ?? "";
  const [stored, ...rest] = value.split(".");
  if (stored !== kind) {
    return null;
  }
  const token = decodeAsciiToken(rest.join("."));
  return token !== null && tokenPattern.test(token) ? token : null;
};

/** The notice of the notice cookie, or `null`. */
export const noticeOf = (
  request: Request,
): { readonly kind: "status" | "alert"; readonly key: string } | null => {
  const match = noticePattern.exec(
    parseCookies(request.headers.get("cookie")).get(NOTICE_COOKIE) ?? "",
  );
  const kind = match?.[1];
  const key = match?.[2];
  return (kind === "status" || kind === "alert") && key !== undefined ? { kind, key } : null;
};

const cookie = (name: string, value: string, maxAge: number): string =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;

export const sessionCookie = (token: string): string =>
  cookie(SESSION_COOKIE, token, SESSION_MAX_AGE_SECONDS);
export const clearSessionCookie = (): string => cookie(SESSION_COOKIE, "", 0);
export const linkCookie = (kind: LinkKind, token: string): string =>
  cookie(LINK_COOKIE, `${kind}.${encodeURIComponent(token)}`, LINK_MAX_AGE_SECONDS);
export const clearLinkCookie = (): string => cookie(LINK_COOKIE, "", 0);
export const noticeCookie = (notice: {
  readonly kind: "status" | "alert";
  readonly key: string;
}): string => cookie(NOTICE_COOKIE, `${notice.kind}.${notice.key}`, NOTICE_MAX_AGE_SECONDS);
const clearNoticeCookie = (): string => cookie(NOTICE_COOKIE, "", 0);

/** True for a token that may be in a link. */
export const isLinkToken = (value: string | null): value is string =>
  value !== null && tokenPattern.test(value);

/** Reads an URL-encoded form up to `MAX_FORM_BYTES`. A larger body or another type gives `null`. */
export const readForm = async (request: Request): Promise<URLSearchParams | null> => {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    return null;
  }
  const bytes = await readLimited(request, MAX_FORM_BYTES);
  return bytes === null ? null : new URLSearchParams(new TextDecoder().decode(bytes));
};

const base = "https://api.internal/internal/web/monitoring";

/** One call of an internal endpoint. `null` for a failed call or an answer that is not 200. */
const call = async (
  api: ApiFetcher,
  path: string,
  body: unknown,
  context: { readonly session: string; readonly ip: string | null },
): Promise<unknown> => {
  const response = await api
    .fetch(
      new Request(`${base}/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-monitoring-session-token": context.session,
          ...(context.ip === null ? {} : { "cf-connecting-ip": context.ip }),
        },
        body: JSON.stringify(body),
      }),
    )
    .catch((): null => null);
  if (response === null || response.status !== 200) {
    return response?.status === 429 ? "rate_limited" : null;
  }
  return response.json().catch((): unknown => null);
};

const decode =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (value: unknown): A | null =>
    Effect.runSync(
      Schema.decodeUnknownEffect(schema)(value).pipe(Effect.orElseSucceed((): A | null => null)),
    );

const contextOf = (request: Request) => ({
  session: sessionToken(request),
  ip: request.headers.get("cf-connecting-ip"),
});

/** The view of a monitoring page for the browser of the request. `null` when the API failed. */
const fetchView = async (
  api: ApiFetcher,
  request: Request,
  input: { readonly siteId: string | null; readonly newSite: boolean },
): Promise<ViewAnswer | null> =>
  decode(ViewAnswer)(await call(api, "view", input, contextOf(request)));

/** The data of a monitoring page. */
export interface MonitoringLoad {
  readonly view: MonitoringView | null;
  readonly notice: Notice | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const lookupSiteId = (id: string | null): string | null =>
  id === null || uuid.test(id) ? id : "00000000-0000-4000-8000-000000000000";

/** The view and the HTTP status of a page. The view keeps the site id of the path. */
const pageView = (
  answer: ViewAnswer | null,
  id: string | null,
): { readonly view: MonitoringView | null; readonly status: number } => {
  if (answer === null) {
    return { view: null, status: 503 };
  }
  const view = answer.view;
  return view._tag === "PrivateAccessRequired"
    ? { view: { ...view, siteId: id ?? view.siteId }, status: 404 }
    : { view, status: 200 };
};

/**
 * The data, the HTTP status and the `Set-Cookie` values of a GET of a monitoring page.
 *
 * A GET never clears the session cookie, also when the session of the request
 * has ended. Another answer can set a newer cookie after the browser sent this
 * request, and the server cannot see that cookie. The API Worker checks the
 * session before it gives access, so the old cookie gives no access.
 */
export const loadPage = async (
  api: ApiFetcher,
  request: Request,
  input: { readonly siteId: string | null; readonly newSite: boolean },
): Promise<{
  readonly load: MonitoringLoad;
  readonly status: number;
  readonly cookies: ReadonlyArray<string>;
}> => {
  const notice = noticeOf(request);
  const answer = await fetchView(api, request, {
    siteId: lookupSiteId(input.siteId),
    newSite: input.newSite,
  });
  const { view, status } = pageView(answer, input.siteId);
  return {
    load: { view, notice },
    status,
    cookies: notice === null ? [] : [clearNoticeCookie()],
  };
};

/** Runs a form post. `null` when the API failed; `rate_limited` for its limit. */
export const postAction = async (
  api: ApiFetcher,
  request: Request,
  input: {
    readonly action: ActionName;
    readonly locale: "en" | "nl";
    readonly siteId: string | null;
    readonly fields: Readonly<Record<string, string | ReadonlyArray<string>>>;
  },
): Promise<ActionAnswer | "rate_limited" | null> => {
  const answer = await call(api, "action", input, contextOf(request));
  return answer === "rate_limited" ? answer : decode(ActionAnswer)(answer);
};

/** Uses an e-mail link. `null` when the API failed. */
export const useLink = async (
  api: ApiFetcher,
  request: Request,
  input: { readonly kind: LinkKind; readonly token: string; readonly locale: "en" | "nl" },
): Promise<LinkAnswer | "rate_limited" | null> => {
  const answer = await call(api, "link", input, { ...contextOf(request), session: "" });
  return answer === "rate_limited" ? answer : decode(LinkAnswer)(answer);
};

/** Sends the legacy migration form. `null` when the API failed. */
export const postLegacy = async (
  api: ApiFetcher,
  request: Request,
  input: {
    readonly siteId: string;
    readonly managementToken: string;
    readonly email: string;
    readonly locale: "en" | "nl";
  },
): Promise<LegacyAnswer | "rate_limited" | null> => {
  const answer = await call(api, "legacy", input, { ...contextOf(request), session: "" });
  return answer === "rate_limited" ? answer : decode(LegacyAnswer)(answer);
};

/**
 * The path of a redirect of an answer, when it is a monitoring path of this
 * site. The outcome import panel of the settings is the one path with a query.
 */
export const safeRedirect = (path: string | null, locale: "en" | "nl"): string => {
  const fallback = `/${locale}/monitoring`;
  return path !== null &&
    /^\/(en|nl)\/monitoring(\/[0-9a-f-]{36}(\?tab=settings#outcome-imports)?)?$/.test(path)
    ? path
    : fallback;
};
