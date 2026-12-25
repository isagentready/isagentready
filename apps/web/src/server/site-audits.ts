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
import type { ApiFetcher } from "./internal-api.ts";

/** The name of the owner cookie. */
export const OWNER_COOKIE = "__Host-iar_audit_owner";

/** The name of the access grant cookie. */
export const ACCESS_COOKIE = "__Host-iar_audit_access";

/** The most access grants that a browser keeps (`Enum.take(3)` and the new grant). */
const MAX_GRANTS = 4;

const tokenPattern = /^[A-Za-z0-9._-]{32,1024}$/;
const orderIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The cookies of a `Cookie` header. A repeated name keeps its first value. */
export const parseCookies = (header: string | null): ReadonlyMap<string, string> => {
  const cookies = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    const name = part.slice(0, index).trim();
    if (index > 0 && !cookies.has(name)) {
      cookies.set(name, part.slice(index + 1).trim());
    }
  }
  return cookies;
};

/** A valid owner token of the request, or `null`. */
export const ownerToken = (cookies: ReadonlyMap<string, string>): string | null => {
  const value = cookies.get(OWNER_COOKIE) ?? "";
  return tokenPattern.test(value) ? value : null;
};

/** A new owner token: 32 random bytes in base64url, as `SiteAuditSession` makes it. */
export const newOwnerToken = (): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** The access grants of the request, newest first. A pair that is not valid is dropped. */
export const accessGrants = (
  cookies: ReadonlyMap<string, string>,
): ReadonlyArray<readonly [string, string]> =>
  (cookies.get(ACCESS_COOKIE) ?? "")
    .split("!")
    .flatMap((pair): ReadonlyArray<readonly [string, string]> => {
      const [id = "", token = ""] = pair.split("~");
      return orderIdPattern.test(id) && tokenPattern.test(token) ? [[id, token]] : [];
    })
    .slice(0, MAX_GRANTS);

/** The grants with a new grant first. The oldest grant leaves after the fourth. */
export const withGrant = (
  grants: ReadonlyArray<readonly [string, string]>,
  id: string,
  token: string,
): ReadonlyArray<readonly [string, string]> =>
  [[id, token] as const, ...grants.filter(([known]) => known !== id)].slice(0, MAX_GRANTS);

/** `owner(conn, id)`: the access grant of the order, else the owner token. */
export const tokenFor = (cookies: ReadonlyMap<string, string>, id: string): string | null =>
  accessGrants(cookies).find(([known]) => known === id)?.[1] ?? ownerToken(cookies);

/** A `Set-Cookie` value of a private session cookie. */
export const auditCookie = (name: string, value: string): string =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax`;

/** The `Set-Cookie` value of the access grants. */
export const grantsCookie = (grants: ReadonlyArray<readonly [string, string]>): string =>
  auditCookie(ACCESS_COOKIE, grants.map(([id, token]) => `${id}~${token}`).join("!"));

/**
 * `true` when a post comes from a page of this site, or from a client without a browser.
 * A page with `Referrer-Policy: no-referrer` makes the browser send `Origin: null` on its
 * own posts; such a post counts only with `Sec-Fetch-Site: same-origin`.
 */
export const isSameSitePost = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin === "null") {
    return fetchSite === "same-origin";
  }
  const sameOrigin = origin === null || origin === new URL(request.url).origin;
  return sameOrigin && (fetchSite === null || fetchSite === "same-origin" || fetchSite === "none");
};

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
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const isNullOr =
  <A>(guard: (value: unknown) => value is A) =>
  (value: unknown): value is A | null =>
    value === null || guard(value);
const isArrayOf =
  <A>(guard: (value: unknown) => value is A) =>
  (value: unknown): value is ReadonlyArray<A> =>
    Array.isArray(value) && value.every(guard);
const hasFields = (value: unknown, checks: Readonly<Record<string, (field: unknown) => boolean>>) =>
  typeof value === "object" &&
  value !== null &&
  Object.entries(checks).every(([key, check]) => check(field(value, key)));

/** A purchase option. */
export type Plan = {
  readonly id: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly maxPages: number;
};

export type Offer = { readonly available: boolean; readonly plans: ReadonlyArray<Plan> };

const isPlan = (value: unknown): value is Plan =>
  hasFields(value, { id: isString, amountCents: isNumber, currency: isString, maxPages: isNumber });

const isOffer = (value: unknown): value is Offer =>
  hasFields(value, { available: isBoolean, plans: isArrayOf(isPlan) });

export type OrderState =
  | "pending"
  | "expired"
  | "refunded"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "preparing";

const orderStates: ReadonlyArray<string> = [
  "pending",
  "expired",
  "refunded",
  "queued",
  "running",
  "completed",
  "failed",
  "preparing",
];

const isOrderState = (value: unknown): value is OrderState =>
  isString(value) && orderStates.includes(value);

type Reference = { readonly title: string; readonly url: string };
type Affected = { readonly url: string; readonly detail: string | null };

export type FindingView = {
  readonly id: string;
  readonly title: string | null;
  readonly recommendation: string | null;
  readonly why: string | null;
  readonly codeExample: string | null;
  readonly references: ReadonlyArray<Reference>;
  readonly affected: ReadonlyArray<Affected>;
  readonly affectedTotal: number;
};

type PageView = {
  readonly url: string;
  readonly status: "completed" | "blocked" | "failed";
  readonly score: number | null;
  readonly error: string | null;
};

export type ReportView = {
  readonly overallScore: number | null;
  readonly scanned: number;
  readonly unavailable: number;
  readonly limit: number;
  readonly truncated: boolean;
  readonly methodologyVersion: string;
  readonly coreFindings: ReadonlyArray<FindingView>;
  readonly optionalFindings: ReadonlyArray<FindingView>;
  readonly pages: ReadonlyArray<PageView>;
  readonly pagesTotal: number;
};

export type ComparisonView = {
  readonly comparable: boolean;
  readonly coverageChanged: boolean;
  readonly resolved: number;
  readonly new: number;
  readonly regressed: number;
};

/** The actions and notes that the order page shows. */
type OrderFlags = {
  readonly canResume: boolean;
  readonly canStartNew: boolean;
  readonly retryAvailable: boolean;
  readonly retryExhausted: boolean;
  readonly incomplete: boolean;
  /** `true` while the page looks at the state again. */
  readonly live: boolean;
};

/** The view of an order that the API Worker sends (`apps/api/src/siteAudits/view.ts`). */
export type OrderView = OrderFlags & {
  readonly id: string;
  readonly url: string;
  readonly state: OrderState;
  readonly maxPages: number;
  readonly progress: { readonly checked: number; readonly unavailable: number } | null;
  /** The place of a queued run in the audit queue (1 is next), or `null`. */
  readonly queuePlace: number | null;
  readonly recheckUntil: number | null;
  readonly report: ReportView | null;
  readonly comparison: ComparisonView | null;
};

const isReference = (value: unknown): value is Reference =>
  hasFields(value, { title: isString, url: isString });

const isAffected = (value: unknown): value is Affected =>
  hasFields(value, { url: isString, detail: isNullOr(isString) });

const isFinding = (value: unknown): value is FindingView =>
  hasFields(value, {
    id: isString,
    title: isNullOr(isString),
    recommendation: isNullOr(isString),
    why: isNullOr(isString),
    codeExample: isNullOr(isString),
    references: isArrayOf(isReference),
    affected: isArrayOf(isAffected),
    affectedTotal: isNumber,
  });

const isPageStatus = (value: unknown): value is PageView["status"] =>
  value === "completed" || value === "blocked" || value === "failed";

const isPage = (value: unknown): value is PageView =>
  hasFields(value, {
    url: isString,
    status: isPageStatus,
    score: isNullOr(isNumber),
    error: isNullOr(isString),
  });

const isReport = (value: unknown): value is ReportView =>
  hasFields(value, {
    overallScore: isNullOr(isNumber),
    scanned: isNumber,
    unavailable: isNumber,
    limit: isNumber,
    truncated: isBoolean,
    methodologyVersion: isString,
    coreFindings: isArrayOf(isFinding),
    optionalFindings: isArrayOf(isFinding),
    pages: isArrayOf(isPage),
    pagesTotal: isNumber,
  });

const isComparison = (value: unknown): value is ComparisonView =>
  hasFields(value, {
    comparable: isBoolean,
    coverageChanged: isBoolean,
    resolved: isNumber,
    new: isNumber,
    regressed: isNumber,
  });

const isProgress = (value: unknown): value is OrderView["progress"] =>
  value === null || hasFields(value, { checked: isNumber, unavailable: isNumber });

const isOrderView = (value: unknown): value is OrderView =>
  hasFields(value, {
    id: isString,
    url: isString,
    state: isOrderState,
    maxPages: isNumber,
    progress: isProgress,
    queuePlace: isNullOr(isNumber),
    canResume: isBoolean,
    canStartNew: isBoolean,
    retryAvailable: isBoolean,
    retryExhausted: isBoolean,
    recheckUntil: isNullOr(isNumber),
    report: isNullOr(isReport),
    incomplete: isBoolean,
    comparison: isNullOr(isComparison),
    live: isBoolean,
  });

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
