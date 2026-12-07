/**
 * The private headers of the monitoring pages, the same as the site audit
 * pages: every response below `/:locale/monitoring` is `private, no-store`,
 * not indexed, and sends no `Referer`, so a link token in a URL never
 * leaves in a header and no shared cache keeps a private page.
 */
import { auditHeaders } from "./site-audit-session.ts";

const monitoringPath = /^\/(en|nl)\/monitoring(?:\/|$)/;

const monitoringTokenPath =
  /^\/(en|nl)\/monitoring\/(?:(?:access|email\/verify|recovery)(?:\/[^/]+)?|[^/]+\/legacy-access)\/?$/;

/**
 * A page of a monitoring link token or management token: access, e-mail verification, recovery
 * and the legacy access of a site. Phoenix serves them from `MonitoringAccessController` and
 * `MonitoringEmailController` with a strict CSP
 * (`connect-src 'none'`, `form-action 'self'`) and without analytics.
 */
export const isMonitoringTokenPath = (pathname: string): boolean =>
  monitoringTokenPath.test(pathname);

/** A path below `/:locale/monitoring`. */
export const isMonitoringPath = (pathname: string): boolean => monitoringPath.test(pathname);

/**
 * The headers of every monitoring response: the private headers of the site
 * audit pages. They replace the headers of the browser pipeline.
 */
export const monitoringHeaders: ReadonlyArray<readonly [string, string]> = auditHeaders;
