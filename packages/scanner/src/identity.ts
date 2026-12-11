/**
 * The user agents of the outbound requests. The public scanner identity
 * page shows them. A change follows `docs/development/scanner-identity.md`.
 */

/** The user agent of each scan request. */
export const scannerUserAgent =
  "Mozilla/5.0 (compatible; IsAgentReady/1.0; +https://isagentready.com)";

/** The user agent of the direct requests of a site audit. */
export const auditUserAgent = "IsAgentReady/1.0 (+https://isagentready.com)";
