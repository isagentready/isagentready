/**
 * Port of `IsagentreadyWeb.Plugs.SiteAuditSession` and of the brand
 * redirect of `SiteAuditLive.mount/3` and `SiteAuditController.checkout/2`.
 *
 * Every response below `/:locale/audits` is private: `Cache-Control:
 * private, no-store`, `X-Robots-Tag: noindex, nofollow` and
 * `Referrer-Policy: no-referrer`, so an access link in the URL never
 * leaves in a `Referer` header. A browser without an owner token gets one.
 */
import {
  auditCookie,
  newOwnerToken,
  OWNER_COOKIE,
  ownerToken,
  parseCookies,
} from "../server/site-audits.ts";
import { siteBaseUrl, sites, type Site } from "./site.ts";

const auditPath = /^\/(en|nl)\/audits(?:\/|$)/;

/** A path below `/:locale/audits`. */
export const isAuditPath = (pathname: string): boolean => auditPath.test(pathname);

/** The response header of a server function that answers private audit data. The pipeline removes it. */
export const PRIVATE_MARK = "x-iar-private";

/** The headers of every audit response. They replace the headers of the browser pipeline. */
export const auditHeaders: ReadonlyArray<readonly [string, string]> = [
  ["cache-control", "private, no-store"],
  ["x-robots-tag", "noindex, nofollow"],
  ["referrer-policy", "no-referrer"],
];

/**
 * The WebMCP brand sells no audit: its acquisition page and its checkout
 * redirect to the acquisition page of IsAgentReady before any payment.
 */
export const brandRedirect = (site: Site, pathname: string): string | null => {
  const match = /^\/(en|nl)\/audits(\/checkout)?\/?$/.exec(pathname);
  return site.key === "webmcpaudit" && match !== null
    ? `${siteBaseUrl(sites.isagentready)}/${match[1] ?? "en"}/audits`
    : null;
};

/**
 * The request with an owner token, and the `Set-Cookie` value when the
 * token is new. The page of the same request sees the new token.
 */
export const withOwnerToken = (
  request: Request,
): { readonly request: Request; readonly setCookie: string | null } => {
  const cookie = request.headers.get("cookie");
  if (ownerToken(parseCookies(cookie)) !== null) {
    return { request, setCookie: null };
  }
  const token = newOwnerToken();
  const headers = new Headers(request.headers);
  headers.set(
    "cookie",
    [cookie, `${OWNER_COOKIE}=${token}`].filter((part) => part !== null && part !== "").join("; "),
  );
  return {
    request: new Request(request, { headers }),
    setCookie: auditCookie(OWNER_COOKIE, token),
  };
};
