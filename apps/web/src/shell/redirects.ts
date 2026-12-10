/**
 * The URL rules that run before the router. Ports of `IsagentreadyWeb.Plugs.SiteResolver`
 * (host redirects), `LocaleRedirectController` (the root and the legacy paths) and
 * `IsagentreadyWeb.Plugs.SetLocale` (an unknown locale segment).
 */
import { preferredLocale } from "@isagentready/i18n";

export type Redirect = {
  readonly status: 301 | 302;
  readonly location: string;
  readonly vary?: string | undefined;
};

const supportedLocales = new Set(["en", "nl"]);
const localeShaped = /^[a-z]{2}(?:-[a-z0-9]{2,8})?$/i;
/**
 * `safe_legacy_path?/1`: Phoenix decodes the path, then rejects a backslash and each control
 * character, including CR and LF. The Worker checks the encoded path, so it also rejects the
 * percent-encoded forms.
 */
const unsafeLegacyPath = /\\|%5c|%[01][0-9a-f]|%7f/i;
// oxlint-disable-next-line no-control-regex -- The rule of `safe_legacy_path?` names these bytes.
const controlCharacter = /[\u0000-\u001f\u007f]/;

const isInternalHost = (host: string): boolean =>
  host === "localhost" ||
  host === "example.com" ||
  host.endsWith(".example.com") ||
  host.endsWith(".internal") ||
  host.endsWith(".fly.dev") ||
  host.endsWith(".workers.dev") ||
  /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
  host.startsWith("[");

/**
 * The host redirect of `SiteResolver`: `www.` goes to the bare host and `isagentready.nl` goes to
 * `isagentready.com`. The redirect keeps the path and the query.
 */
export const hostRedirect = (url: URL): Redirect | null => {
  const host = url.hostname.toLowerCase();
  if (isInternalHost(host)) {
    return null;
  }
  const target = host.startsWith("www.")
    ? host.slice(4)
    : host === "isagentready.nl"
      ? "isagentready.com"
      : null;
  return target === null
    ? null
    : { status: 301, location: `https://${target}${url.pathname}${url.search}` };
};

/** `GET /`: a 302 to the locale of `Accept-Language`. */
export const rootRedirect = (acceptLanguage: string | null): Redirect => ({
  status: 302,
  location: `/${preferredLocale(acceptLanguage)}/`,
  vary: "Accept-Language, Accept",
});

/**
 * Redirects a path without a supported locale prefix to `/en` when the target matches a route
 * under `/:locale`. A locale-shaped first segment becomes `en`; another segment gets the `/en`
 * prefix. Returns `null` when the target matches no route or the path is unsafe.
 */
export const localeRedirect = (
  pathname: string,
  matchesLocaleRoute: (rest: string) => boolean,
): Redirect | null => {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  const first = segments[0];
  if (
    first === undefined ||
    first === ".well-known" ||
    supportedLocales.has(first) ||
    pathname.startsWith("//")
  ) {
    return null;
  }
  const path = segments.join("/");
  if (unsafeLegacyPath.test(path) || controlCharacter.test(path)) {
    return null;
  }
  const isLocalePrefix = localeShaped.test(first);
  const target = isLocalePrefix ? `/${segments.slice(1).join("/")}` : `/${path}`;
  if (!matchesLocaleRoute(target)) {
    return null;
  }
  const location = isLocalePrefix ? pathname.replace(/^\/[^/]+/, "/en") : `/en${pathname}`;
  return location.startsWith("//") ? null : { status: 301, location };
};
