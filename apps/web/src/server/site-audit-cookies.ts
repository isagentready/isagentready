/**
 * Private cookies and same-site post check for the site audit pages.
 *
 * Kept separate from `site-audits.ts` so shell/pipeline and scan request
 * modules can import cookie and CSRF helpers without pulling Effect Schema
 * into browser chunks.
 */

/** The name of the owner cookie. */
export const OWNER_COOKIE = "__Host-iar_audit_owner";

/** The name of the access grant cookie. */
export const ACCESS_COOKIE = "__Host-iar_audit_access";

/** The most access grants that a browser keeps (`Enum.take(3)` and the new grant). */
const MAX_GRANTS = 4;

export const tokenPattern = /^[A-Za-z0-9._-]{32,1024}$/;
export const orderIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
