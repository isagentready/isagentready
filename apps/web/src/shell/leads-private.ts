/**
 * Sensitive headers for lead verification and unsubscribe routes.
 * A signed token sits in the URL path, so responses disable caching,
 * strip referrers, prevent indexing, and block outbound connections.
 */

const leadPath = /^\/(?:[a-z]{2}(?:-[a-z0-9]{2,8})?\/)?(?:verify|unsubscribe)(?:\/|$)/i;

/** True when `pathname` is a lead verify or unsubscribe route (including locale redirects). */
export const isLeadPath = (pathname: string): boolean =>
  leadPath.test(pathname.replace(/\/{2,}/g, "/"));

/** Headers for every lead verify or unsubscribe response. */
export const leadHeaders: ReadonlyArray<readonly [string, string]> = [
  ["cache-control", "no-store"],
  ["referrer-policy", "no-referrer"],
  ["x-robots-tag", "noindex"],
];

/** Strict Content-Security-Policy for lead confirmation and result pages. */
export const leadCsp = (nonce: string): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'none'",
    "form-action 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
