import { readLimited } from "./request-body.ts";
/**
 * The handlers of the site audit server routes. Port of
 * `SiteAuditController`. A route file only connects its path to one handler.
 *
 * A form post must come from the site itself: a browser sends `Origin` and
 * `Sec-Fetch-Site` with a post, and a post from another site gets `403`.
 * The cookies are `SameSite=Lax` too, so another site cannot post with the
 * token of a visitor. Phoenix used a CSRF token in the form for the same
 * purpose.
 */
import { m } from "@isagentready/i18n";
import type { Notice } from "../pages/site-audit.tsx";
import { siteBaseUrl, sites } from "../shell/site.ts";
import type { ApiFetcher } from "./internal-api.ts";
import {
  accessGrants,
  grantsCookie,
  isSameSitePost,
  ownerToken,
  parseCookies,
  tokenFor,
  withGrant,
} from "./site-audit-cookies.ts";
import { exportResponse, orderAction, redeemAccess, startCheckout } from "./site-audits.ts";

type Locale = "en" | "nl";

const localeOf = (value: string | undefined): Locale => (value === "nl" ? "nl" : "en");

/** The largest form body of a post. The audit forms send two short fields. */
const MAX_FORM_BYTES = 8_192;

const text = (status: number, body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...headers },
  });

/** `send_resp(conn, 404, gettext("Report not found"))`. */
const reportNotFound = (): Response => text(404, m.default_report_not_found_08a52d9c());

/** The API Worker gave no usable answer. The order and its link can exist, so this is no `404`. */
const temporaryFailure = (): Response =>
  text(503, m.default_something_went_wrong_on_our_end_e14302d9());

/** The answer to a call without a result: only a `404` of the API Worker says that nothing exists. */
const noResult = (status: number): Response =>
  status === 404 ? reportNotFound() : temporaryFailure();

const redirect = (location: string, status: 302 | 303 = 302): Response =>
  new Response(null, { status, headers: { location } });

const forbidden = (): Response => text(403, "Forbidden");

const clientIp = (request: Request): string | null => request.headers.get("cf-connecting-ip");

const cookiesOf = (request: Request): ReadonlyMap<string, string> =>
  parseCookies(request.headers.get("cookie"));

/** The fields of a small URL-encoded form, or `null` for a larger body. */
const formFields = async (request: Request): Promise<URLSearchParams | null> => {
  const body = await readLimited(request, MAX_FORM_BYTES).catch((): null => null);
  return body === null ? null : new URLSearchParams(new TextDecoder().decode(body));
};

/**
 * The answer to a refused call: the audit page with a notice for the limit, or the given answer.
 * The redirect takes the visitor off the result of the form post, so Back does not ask to send
 * the form again. It also takes the token of an access link out of the URL.
 */
const refused = (
  status: number,
  locale: Locale,
  limited: Notice,
  otherwise: () => Response,
): Response =>
  status === 429 ? redirect(`/${locale}/audits?notice=${limited}`, 303) : otherwise();

/** The fields of the checkout form, with the owner token of the browser. */
const checkoutInput = async (
  request: Request,
): Promise<{ readonly url: string; readonly plan: string; readonly token: string } | null> => {
  const token = ownerToken(cookiesOf(request));
  const fields = token === null ? null : await formFields(request);
  return token === null || fields === null
    ? null
    : { url: fields.get("audit[url]") ?? "", plan: fields.get("audit[plan]") ?? "", token };
};

/** `checkout/2`: a pending order and a redirect to the hosted Stripe checkout. */
export const checkout = async (
  api: ApiFetcher,
  request: Request,
  rawLocale: string,
): Promise<Response> => {
  const locale = localeOf(rawLocale);
  if (!isSameSitePost(request)) {
    return forbidden();
  }
  const failed = (): Response => redirect(`/${locale}/audits?notice=checkout_failed`);
  const input = await checkoutInput(request);
  if (input === null) {
    return failed();
  }
  const started = await startCheckout(api, { ...input, locale, clientIp: clientIp(request) });
  return started.ok
    ? redirect(started.data)
    : refused(started.status, locale, "checkout_limited", failed);
};

/** `recheck/2`, `retry/2` and `resume/2`. */
export const orderPost = async (
  api: ApiFetcher,
  request: Request,
  rawLocale: string,
  id: string,
  action: "recheck" | "retry" | "resume",
): Promise<Response> => {
  const locale = localeOf(rawLocale);
  if (!isSameSitePost(request)) {
    return forbidden();
  }
  const result = await orderAction(api, id, tokenFor(cookiesOf(request), id), action);
  return actionAnswer(result, action, `/${locale}/audits/${encodeURIComponent(id)}`);
};

/**
 * The redirect after a run action: the order, the hosted checkout, or a notice. Without access or
 * without an order, the order page gives the `404`, so the visitor leaves the result of the post.
 */
const actionAnswer = (
  result: Awaited<ReturnType<typeof orderAction>>,
  action: "recheck" | "retry" | "resume",
  orderPath: string,
): Response => {
  if (result.ok) {
    return redirect(result.data ?? orderPath);
  }
  switch (result.status) {
    case 404:
      return redirect(orderPath, 303);
    case 409:
      return redirect(
        `${orderPath}?notice=${action === "resume" ? "checkout_unavailable" : "run_refused"}`,
      );
    default:
      return redirect(`${orderPath}?notice=action_failed`);
  }
};

/** `access/2`: a valid private access link opens its order in this browser. */
export const access = async (
  api: ApiFetcher,
  request: Request,
  rawLocale: string,
): Promise<Response> => {
  const locale = localeOf(rawLocale);
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (token === "") {
    return reportNotFound();
  }
  const redeemed = await redeemAccess(api, token, clientIp(request));
  if (!redeemed.ok) {
    return refused(redeemed.status, locale, "access_limited", () => noResult(redeemed.status));
  }
  // The cookie keeps the grant of the exchange; the link token in the URL is spent.
  const { orderId, grant } = redeemed.data;
  const grants = withGrant(accessGrants(cookiesOf(request)), orderId, grant);
  const response = redirect(`/${locale}/audits/${orderId}`);
  response.headers.append("set-cookie", grantsCookie(grants));
  return response;
};

/** `access_link/2`: the private access link of the order as a text file. */
export const accessLink = async (
  api: ApiFetcher,
  request: Request,
  rawLocale: string,
  id: string,
): Promise<Response> => {
  const locale = localeOf(rawLocale);
  const result = await orderAction(api, id, tokenFor(cookiesOf(request), id), "access-link");
  if (!result.ok) {
    return noResult(result.status);
  }
  if (result.data === null) {
    return temporaryFailure();
  }
  const url = `${siteBaseUrl(sites.isagentready)}/${locale}/audits/access?token=${encodeURIComponent(result.data)}`;
  return text(200, `${m.default_keep_this_private_link_safe_anyone_0e8298dd()}\n\n${url}\n`, {
    "content-disposition": 'attachment; filename="site-audit-access.txt"',
  });
};

/** The headers of an export that the browser gets. */
const exportHeaders = ["content-type", "content-disposition", "x-content-type-options"];

/** The answer to a failed export. */
const exportFailure = (response: Response | null, format: string): Response => {
  if (response?.status !== 503 || format !== "pdf") {
    return noResult(response?.status ?? 503);
  }
  // A full render gate gives the wait time; a failed print gives none.
  const retryAfter = response.headers.get("retry-after");
  return text(
    503,
    m.default_pdf_export_is_currently_unavailable_use_e901abf1(),
    retryAfter === null ? {} : { "retry-after": retryAfter },
  );
};

/** The headers of an export that the browser keeps. */
const keptHeaders = (from: Headers): Headers =>
  new Headers(
    exportHeaders.flatMap((name): ReadonlyArray<[string, string]> => {
      const value = from.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );

/** `export/2`: a portable export of the latest completed report. */
export const exportFile = async (
  api: ApiFetcher,
  request: Request,
  id: string,
  format: string,
): Promise<Response> => {
  const token = tokenFor(cookiesOf(request), id);
  if (token === null) {
    return reportNotFound();
  }
  const response = await exportResponse(api, id, token, format);
  return response?.ok === true
    ? new Response(response.body, { status: 200, headers: keptHeaders(response.headers) })
    : exportFailure(response, format);
};
