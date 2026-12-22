/**
 * Port of `Isagentready.Origin`: one same-origin rule for the scanner and a
 * same-site rule for docs hosts of a scanned site.
 *
 * The comparison follows RFC 6454 for HTTP(S) URLs:
 *
 * - the scheme and the host compare case-insensitively,
 * - an absent port is the default port of the scheme (80 or 443),
 * - a URL with userinfo is never same-origin,
 * - relative, opaque and non-HTTP(S) URLs are never same-origin.
 */
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { byteSize, downcase } from "./elixir.ts";
import { trimTrailing, withoutBrackets } from "./text.ts";
import { isInetAddress, newUri, type Uri } from "./uri.ts";

/** The normalized `{scheme, host, port}` of an HTTP(S) URL. */
export interface OriginTuple {
  readonly scheme: "http" | "https";
  readonly host: string;
  readonly port: number;
}

const originOfUri = (uri: Uri): OriginTuple | undefined => {
  if (
    uri.scheme === undefined ||
    uri.host === undefined ||
    uri.host === "" ||
    uri.userinfo !== undefined
  ) {
    return undefined;
  }
  const scheme = downcase(uri.scheme);
  if (scheme !== "http" && scheme !== "https") {
    return undefined;
  }
  return { scheme, host: downcase(uri.host), port: uri.port ?? (scheme === "https" ? 443 : 80) };
};

/** `Origin.origin/1` for a string or a parsed URI. Any other value gives `undefined`. */
export const origin = (value: unknown): OriginTuple | undefined => {
  if (typeof value === "string") {
    const parsed = newUri(value);
    return parsed.ok ? originOfUri(parsed.uri) : undefined;
  }
  if (isUri(value)) {
    return originOfUri(value);
  }
  return undefined;
};

const isUri = (value: unknown): value is Uri =>
  typeof value === "object" &&
  value !== null &&
  "scheme" in value &&
  "host" in value &&
  "userinfo" in value;

/** `Origin.same_origin?/2`. */
export const sameOrigin = (left: unknown, right: unknown): boolean => {
  const leftOrigin = origin(left);
  const rightOrigin = origin(right);
  return (
    leftOrigin !== undefined &&
    rightOrigin !== undefined &&
    leftOrigin.scheme === rightOrigin.scheme &&
    leftOrigin.host === rightOrigin.host &&
    leftOrigin.port === rightOrigin.port
  );
};

// Hosts below these suffixes belong to different owners, so each host is its own site.
const sharedSuffixes: ReadonlySet<string> = new Set([
  "appspot.com",
  "azurewebsites.net",
  "blogspot.com",
  "cloudfront.net",
  "firebaseapp.com",
  "fly.dev",
  "github.io",
  "gitlab.io",
  "herokuapp.com",
  "myshopify.com",
  "netlify.app",
  "onrender.com",
  "pages.dev",
  "vercel.app",
  "web.app",
  "wordpress.com",
  "workers.dev",
]);

const siteLabelCount = (labels: ReadonlyArray<string>): number => {
  if (labels.length < 2) {
    return 1;
  }
  const second = labels[labels.length - 2] ?? "";
  const tld = labels[labels.length - 1] ?? "";
  return sharedSuffixes.has(`${second}.${tld}`) || (byteSize(tld) === 2 && byteSize(second) <= 3)
    ? 3
    : 2;
};

const isIpAddress = (host: string): boolean => isInetAddress(withoutBrackets(host));

const siteDomain = (host: string): string => {
  const trimmed = trimTrailing(host, ".");
  if (isIpAddress(trimmed)) {
    return trimmed;
  }
  const labels = Str.split(trimmed, ".");
  return Arr.join(labels.slice(-siteLabelCount(labels)), ".");
};

/**
 * `Origin.same_site?/2`: both HTTP(S) URLs belong to the same approximate
 * registrable domain. The scheme and the port can differ.
 */
export const sameSite = (left: unknown, right: unknown): boolean => {
  const leftOrigin = origin(left);
  const rightOrigin = origin(right);
  return (
    leftOrigin !== undefined &&
    rightOrigin !== undefined &&
    siteDomain(leftOrigin.host) === siteDomain(rightOrigin.host)
  );
};
