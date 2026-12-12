/**
 * The scan target of a submitted URL. Port of `Scanning.validate_scan_url_format/1`
 * and of the URL rules of `Website.changeset/2`.
 *
 * A website is an origin: the scheme and the host, without the leading
 * `www.` labels, the port, the path, the query or the user info. The DNS part of `validate_scan_url/1` runs in
 * the scan runner, which refuses a private address before the scan.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import { canonicalSiteDomain } from "@isagentready/scanner/site-domain";
import { parseUri } from "@isagentready/scanner/uri";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { normalizeDomain } from "@isagentready/report/routes";
import { canonicalizeIdnaDomain, toAsciiHost } from "./asciiHost.ts";

type ScanTarget =
  | { readonly ok: true; readonly url: string; readonly domain: string }
  | { readonly ok: false; readonly message: string };

const MAX_URL_BYTES = 2048;

/** The refusal of an input longer than `MAX_URL_BYTES`. */
export const URL_TOO_LONG = "URL is too long (max 2048 characters)";

const encoder = new TextEncoder();

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

const sliceAtBoundary = (value: string, length: number): string =>
  length < value.length && Option.exists(Str.charCodeAt(length - 1)(value), isHighSurrogate)
    ? Str.slice(0, length + 1)(value)
    : Str.slice(0, length)(value);

const lastCodePoint = (value: string): string =>
  value.length >= 2 && Option.exists(Str.charCodeAt(value.length - 1)(value), isLowSurrogate)
    ? Str.slice(-2)(value)
    : Str.slice(-1)(value);

/**
 * Bounds a raw scan input to just over `MAX_URL_BYTES` so that an overlong
 * input stays refused by `scanTarget` after trimming while staying bounded.
 */
export const boundScanInput = (input: string): string => {
  const trimmed = Str.trim(input);
  const limit = MAX_URL_BYTES + 1;
  if (trimmed.length <= limit) {
    return trimmed;
  }
  const prefix = sliceAtBoundary(trimmed, limit);
  if (Str.trimEnd(prefix).length === prefix.length) {
    return prefix;
  }
  return `${sliceAtBoundary(trimmed, MAX_URL_BYTES)}${lastCodePoint(trimmed)}`;
};

const refuse = (message: string): ScanTarget => ({ ok: false, message });

const explicitNonHttpScheme = (url: string): boolean =>
  /^[a-z][a-z0-9+\-.]*:\/\//i.test(url) && !/^https?:\/\//i.test(url);

const ensureScheme = (url: string): string => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

const validAuthorityPort = (urlWithScheme: string): boolean => {
  const withoutScheme = Str.replace(urlWithScheme, /^https?:\/\//i, "");
  const authority = Str.split(withoutScheme, /[/?#]/)[0];
  const hostPort = Str.startsWith(authority, "@") ? Str.slice(authority, 1) : authority;
  if (Str.startsWith(hostPort, "[")) {
    return Option.match(Str.indexOf("]")(hostPort), {
      onNone: () => false,
      onSome: (closeBracket) => {
        const suffix = Str.slice(hostPort, closeBracket + 1);
        return suffix === "" || /^:[0-9]*$/.test(suffix);
      },
    });
  }
  return Option.match(Str.indexOf(":")(hostPort), {
    onNone: () => true,
    onSome: (colonIndex) => /^[0-9]*$/.test(Str.slice(hostPort, colonIndex + 1)),
  });
};

const numericHost = (host: string): boolean => /^[\d.:]+$/.test(host);

const nonAsciiLabelSeparator = /[。\uFF0E\uFF61]/u;

/** `validate_url/1` gives `:private_ip` for an IP literal outside the public ranges. */
const privateLiteral = (host: string): boolean => {
  const bare = Str.startsWith(host, "[") ? Str.slice(host, 1, -1) : host;
  const address = parseAddress(bare);
  return address !== undefined && !globallyRoutable(address);
};

const isLocalOrPrivate = (domain: string): boolean =>
  domain === "localhost" || (numericHost(domain) && privateLiteral(domain));

const canonicalizeDomain = (rawDomain: string): Option.Option<string> =>
  nonAsciiLabelSeparator.test(rawDomain)
    ? Option.none()
    : toAsciiHost(rawDomain).pipe(
        Option.flatMap((asciiHost) => canonicalizeIdnaDomain(rawDomain, asciiHost)),
        Option.map(canonicalSiteDomain),
      );

/** The website origin and domain of a checked scheme and host. */
const websiteOf = (scheme: string, host: string): ScanTarget => {
  const rawDomain = canonicalSiteDomain(host);
  // A host such as `www.127.0.0.1` or `127.0.0.1.` becomes an IP literal without its `www.` labels or trailing dot.
  if (isLocalOrPrivate(rawDomain)) {
    return refuse("Cannot scan local or private addresses");
  }
  const canonical = canonicalizeDomain(rawDomain);
  if (Option.isNone(canonical)) {
    return refuse("Please enter a valid domain");
  }
  const domain = canonical.value;
  if (isLocalOrPrivate(domain)) {
    return refuse("Cannot scan local or private addresses");
  }
  const origin = `${Str.toLowerCase(scheme)}://${domain}/`;
  if (
    (domain !== rawDomain && Option.isNone(toAsciiHost(domain))) ||
    encoder.encode(origin).length > MAX_URL_BYTES
  ) {
    return refuse("Please enter a valid domain");
  }
  return { ok: true, url: origin, domain };
};

/** Checks a submitted URL and returns the website origin and domain. */
export const scanTarget = (input: string): ScanTarget => {
  const url = Str.trim(input);
  if (url === "") {
    return refuse("Please enter a URL");
  }
  if (encoder.encode(url).length > MAX_URL_BYTES) {
    return refuse(URL_TOO_LONG);
  }
  if (explicitNonHttpScheme(url)) {
    return refuse("URL must use http:// or https://");
  }
  const withScheme = ensureScheme(url);
  const uri = parseUri(withScheme);
  const host = uri.host;
  if (host === undefined || host === "") {
    return refuse("Please enter a valid domain");
  }
  if (host === "localhost" || (numericHost(host) && privateLiteral(host))) {
    return refuse("Cannot scan local or private addresses");
  }
  // `validate_url/1` of the fetcher: `:url_has_credentials` and `:invalid_port`.
  if (uri.userinfo !== undefined) {
    return refuse("URL must not contain credentials");
  }
  if (
    !validAuthorityPort(withScheme) ||
    (uri.port !== undefined && (uri.port < 1 || uri.port > 65_535))
  ) {
    return refuse("Please enter a valid domain");
  }
  return websiteOf(uri.scheme ?? "https", host);
};

export type CompareTarget =
  | { readonly ok: true; readonly url: string; readonly domain: string; readonly value: string }
  | { readonly ok: false; readonly message: string; readonly value: string };

/**
 * Normalizes a compare form input into a single-line, NUL-free, bounded value.
 *
 * HTML parsing replaces NUL with U+FFFD (3 UTF-8 bytes), and `<input type="text">`
 * strips CR and LF before submit. Replacing NUL, CR and LF with spaces (1 UTF-8 byte
 * each) before trimming and bounding keeps the value unchanged across HTML rendering
 * and form submit, preserves byte length for overlong inputs, and keeps control
 * characters from joining adjacent tokens.
 */
export const normalizeCompareInput = (input: string): string =>
  boundScanInput(Str.replaceAll(/[\0\r\n]/g, " ")(input));

/** Validates a compare input from its normalized single-line form value. */
export const compareTarget = (input: string): CompareTarget => {
  const value = normalizeCompareInput(input);
  const target = scanTarget(value);
  return target.ok ? { ...target, value } : { ...target, value };
};

/**
 * The domain of a public scan route: `PublicScanRoutes.normalize_domain/1`
 * of `packages/report` (an optional scheme, the host in lower case, without
 * leading `www.` labels), canonicalized with the same IDNA rule as `scanTarget`.
 */
export const publicDomain = (input: string): string | undefined =>
  Result.getOrUndefined(
    Result.map(normalizeDomain(input), (domain) =>
      Option.getOrElse(canonicalizeDomain(domain), () => domain),
    ),
  );
