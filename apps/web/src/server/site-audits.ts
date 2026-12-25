/**
 * The server part of the site audit pages: the private cookies of a
 * visitor and the client of the audit endpoints of the API Worker.
 *
 * Two cookies replace the Phoenix session keys of `SiteAuditSession`:
 * - the owner token (`site_audit_owner`): 32 random bytes, made by the
 *   pipeline on the first audit page of a browser;
 * - the access grants (`site_audit_access`): at most 4 pairs of an order id
 *   and its private access link, set by `/:locale/audits/access`.
 *
 * Both are `HttpOnly`, `Secure`, `SameSite=Lax` session cookies with the
 * `__Host-` prefix. A token never reaches the HTML, a URL or a log.
 */
import { Offer, OrderView } from "@isagentready/site-audit-page/model";
import * as Schema from "effect/Schema";
import type { ApiFetcher } from "./internal-api.ts";
import { orderIdPattern, parseCookies, tokenFor, tokenPattern } from "./site-audit-cookies.ts";

export type {
  ComparisonView,
  FindingView,
  Offer,
  OrderState,
  OrderView,
  Plan,
  ReportView,
} from "@isagentready/site-audit-page/model";

/** A hosted Stripe checkout URL, as `isTrustedCheckoutUrl` of the domain package accepts it. */
const isStripeCheckoutUrl = (url: string): boolean =>
  /^https:\/\/checkout\.stripe\.com(?::443)?\//.test(url);

const base = "https://api.internal/internal/web/site-audits";

/** The headers of a call: the token of the visitor and the client address for the limits. */
const headersOf = (token: string | null, clientIp: string | null): Record<string, string> => ({
  "content-type": "application/json",
  ...(token === null ? {} : { "x-site-audit-token": token }),
  ...(clientIp === null ? {} : { "cf-connecting-ip": clientIp }),
});

const call = async (
  api: ApiFetcher,
  method: "GET" | "POST",
  path: string,
  options: {
    readonly token?: string | null;
    readonly clientIp?: string | null;
    readonly body?: unknown;
  },
): Promise<Response | null> =>
  api
    .fetch(
      new Request(`${base}${path}`, {
        method,
        headers: headersOf(options.token ?? null, options.clientIp ?? null),
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }),
    )
    .catch((): null => null);

const readJson = async (response: Response | null): Promise<unknown> =>
  response === null ? undefined : response.json().catch((): unknown => undefined);

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const isString = (value: unknown): value is string => typeof value === "string";

const isOffer = Schema.is(Offer);

const isOrderView = Schema.is(OrderView);

/** The result of a call that a page shows. */
type Loaded<A> =
  | { readonly ok: true; readonly data: A }
  | { readonly ok: false; readonly status: number };

const loaded = async <A>(
  response: Response | null,
  guard: (value: unknown) => value is A,
): Promise<Loaded<A>> => {
  const body = await readJson(response);
  return response !== null && response.ok && guard(body)
    ? { ok: true, data: body }
    : { ok: false, status: response?.status ?? 503 };
};

/** The purchase options and whether checkout is on. */
export const loadOffer = async (api: ApiFetcher): Promise<Loaded<Offer>> =>
  loaded(await call(api, "GET", "/offer", {}), isOffer);

/** The view of an order for the token of the visitor. */
const loadOrder = async (
  api: ApiFetcher,
  id: string,
  token: string | null,
  reports: boolean,
): Promise<Loaded<OrderView>> =>
  token === null
    ? { ok: false, status: 404 }
    : loaded(
        await call(api, "GET", `/orders/${encodeURIComponent(id)}${reports ? "" : "/state"}`, {
          token,
        }),
        isOrderView,
      );

/** What the order page shows. */
export type OrderLoad =
  | { readonly kind: "view"; readonly view: OrderView }
  /** No such order, or no right to see it: both give the same answer. */
  | { readonly kind: "missing" }
  /** The API Worker gave no usable answer. The order can exist. */
  | { readonly kind: "unavailable" };

/** The order page for the token of the browser of the request. */
export const loadOrderPage = async (
  api: ApiFetcher,
  request: Request,
  input: { readonly id: string; readonly reports: boolean },
): Promise<OrderLoad> => {
  const token = tokenFor(parseCookies(request.headers.get("cookie")), input.id);
  const order = await loadOrder(api, input.id, token, input.reports);
  if (order.ok) {
    return { kind: "view", view: order.data };
  }
  return { kind: order.status === 404 ? "missing" : "unavailable" };
};

/** A checkout. The result is the hosted Stripe URL. */
export const startCheckout = async (
  api: ApiFetcher,
  input: {
    readonly url: string;
    readonly plan: string;
    readonly locale: string;
    readonly token: string;
    readonly clientIp: string | null;
  },
): Promise<Loaded<string>> => {
  const response = await call(api, "POST", "/checkout", {
    token: input.token,
    clientIp: input.clientIp,
    body: { url: input.url, plan: input.plan, locale: input.locale },
  });
  const body = await readJson(response);
  const url = field(body, "checkoutUrl");
  return response?.ok === true && isString(url) && isStripeCheckoutUrl(url)
    ? { ok: true, data: url }
    : { ok: false, status: response?.status ?? 503 };
};

/** The value of a run action: the access link, the hosted checkout of a resume, or nothing. */
const actionValue = (
  action: "recheck" | "retry" | "resume" | "access-link",
  body: unknown,
): string | null => {
  const value = field(body, action === "access-link" ? "token" : "checkoutUrl");
  if (!isString(value) || action === "recheck" || action === "retry") {
    return null;
  }
  return action === "access-link" || isStripeCheckoutUrl(value) ? value : null;
};

/** A run action or the resume of a checkout. `resume` gives the hosted Stripe URL. */
export const orderAction = async (
  api: ApiFetcher,
  id: string,
  token: string | null,
  action: "recheck" | "retry" | "resume" | "access-link",
): Promise<Loaded<string | null>> => {
  if (token === null) {
    return { ok: false, status: 404 };
  }
  const response = await call(api, "POST", `/orders/${encodeURIComponent(id)}/${action}`, {
    token,
  });
  const body = await readJson(response);
  return response?.ok === true
    ? { ok: true, data: actionValue(action, body) }
    : { ok: false, status: response?.status ?? 503 };
};

/**
 * Exchanges a private access link, one time, for the order id and the
 * access grant of the browser cookie. The link in the URL is not kept.
 */
export const redeemAccess = async (
  api: ApiFetcher,
  token: string,
  clientIp: string | null,
): Promise<Loaded<{ readonly orderId: string; readonly grant: string }>> => {
  const response = await call(api, "POST", "/access", { clientIp, body: { token } });
  const body = await readJson(response);
  const id = field(body, "orderId");
  const grant = field(body, "grant");
  return response?.ok === true &&
    isString(id) &&
    orderIdPattern.test(id) &&
    isString(grant) &&
    tokenPattern.test(grant)
    ? { ok: true, data: { orderId: id, grant } }
    : { ok: false, status: response?.status ?? 503 };
};

/** The response of an export, as the API Worker sends it. `null` when it gave none. */
export const exportResponse = (
  api: ApiFetcher,
  id: string,
  token: string,
  format: string,
): Promise<Response | null> =>
  call(api, "GET", `/orders/${encodeURIComponent(id)}/export/${encodeURIComponent(format)}`, {
    token,
  });
