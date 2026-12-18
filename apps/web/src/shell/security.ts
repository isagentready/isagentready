/**
 * The response headers of the browser pipeline of Phoenix: `put_secure_browser_headers`,
 * `IsagentreadyWeb.Plugs.ContentSecurityPolicy` and the default `cache-control` of Plug.
 * The Worker sets them in one place, `server.ts`.
 */
import type { AnalyticsConfig, BrowserCoverageConfig } from "./context.ts";

const NONCE_BYTES = 18;

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** A fresh random nonce for each response, as `ContentSecurityPolicy` creates it. */
export const createNonce = (): string =>
  base64Url(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));

/**
 * The Content-Security-Policy. `script-src` allows no `'unsafe-inline'`, so each inline script
 * carries the nonce. `connect-src` adds only the configured PostHog and Fallow Cloud origins.
 * The Worker has no LiveView socket, so the socket origins of Phoenix are absent.
 */
const connectOrigins = (
  analytics: AnalyticsConfig | null,
  browserCoverage: BrowserCoverageConfig | null,
): ReadonlyArray<string> => {
  const origins: Array<string> = ["'self'"];
  if (analytics !== null) {
    origins.push(analytics.host);
  }
  if (browserCoverage !== null) {
    const origin = new URL(browserCoverage.endpoint).origin;
    if (!origins.includes(origin)) {
      origins.push(origin);
    }
  }
  return origins;
};

const contentSecurityPolicy = (
  nonce: string,
  analytics: AnalyticsConfig | null,
  browserCoverage: BrowserCoverageConfig | null,
): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    `connect-src ${connectOrigins(analytics, browserCoverage).join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join("; ");

/** The headers of every response of the browser pipeline. */
export const browserHeaders = (
  nonce: string,
  analytics: AnalyticsConfig | null,
  browserCoverage: BrowserCoverageConfig | null = null,
): ReadonlyArray<readonly [string, string]> => [
  ["x-permitted-cross-domain-policies", "none"],
  ["x-content-type-options", "nosniff"],
  ["content-security-policy", contentSecurityPolicy(nonce, analytics, browserCoverage)],
  ["referrer-policy", "strict-origin-when-cross-origin"],
  ["strict-transport-security", "max-age=31536000; includeSubDomains"],
  // Chromium's JS Self-Profiling API (`@fallow-cli/beacon/self-profiler`) requires this header.
  ...(browserCoverage === null ? [] : ([["document-policy", "js-profiling"]] as const)),
];

/** Plug sets this `cache-control` on each response that has none. */
export const defaultCacheControl = "max-age=0, private, must-revalidate";

/** The `cache-control` of `IsagentreadyWeb.Plugs.CacheControl` for the locale pages. */
export const pageCacheControl = (pathname: string): string | null => {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  // Phoenix sends `private, max-age=3600` and LiveView loads the data again on connect. The scan
  // page of the web app hydrates the HTML that it gets, so a cached copy would show an old state.
  if (segments[1] === "scan") {
    return "private, no-cache";
  }
  // The rankings pages have no live update: the browser keeps a view for 5 minutes, not the
  // 30 minutes of Phoenix, whose LiveView loaded fresh rows after the cached HTML.
  // docs/architecture/rankings-pages.md, "Cache rules".
  return segments[1] === "rankings" && segments.length <= 3 ? "private, max-age=300" : null;
};
