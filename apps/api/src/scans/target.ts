/**
 * The scan target of a submitted URL. Port of `Scanning.validate_scan_url_format/1`
 * and of the URL rules of `Website.changeset/2`.
 *
 * A website is an origin: the scheme and the host, without the leading
 * `www.` labels, the port, the path, the query or the user info. `canonicalHost`
 * gives the one canonical host that the private check and the website domain
 * use. The DNS part of `validate_scan_url/1` runs in the scan runner, which
 * refuses a private address before the scan.
 */
import { parseUri } from "@isagentready/scanner/uri";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { publicDomainOf } from "@isagentready/report/domain";
import { pagePath } from "@isagentready/report/page/path";
import { canonicalHost } from "./asciiHost.ts";

type ScanTarget =
  | { readonly ok: true; readonly url: string; readonly domain: string }
  | { readonly ok: false; readonly message: string };

const MAX_URL_BYTES = 2048;

const IDNA_LABEL_SEPARATOR = /[。\uFF0E\uFF61]/gu;

const TRAILING_LABEL_SEPARATOR = /[.。\uFF0E\uFF61]$/u;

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

const authorityOf = (urlWithScheme: string): string =>
  Str.split(Str.replace(urlWithScheme, /^https?:\/\//i, ""), /[/?#]/)[0] ?? "";

/**
 * The host text of the authority, with its IPv6 brackets and each bracket
 * character. `parseUri` removes the brackets, so it gives `::1` for `[::1]`,
 * `2606` for `[2606:4700::1` and `example.com` for `example.com]`.
 */
const authorityHost = (authority: string): string => {
  const userinfo = Option.getOrElse(
    Option.map(Str.match(/^[^\n]*@/)(authority), (match) => match[0]),
    () => "",
  );
  const rest = Str.slice(authority, userinfo.length);
  if (!Str.startsWith(rest, "[")) {
    return Str.split(rest, ":")[0] ?? "";
  }
  return Option.match(Str.indexOf("]")(rest), {
    onNone: () => rest,
    onSome: (closeBracket) => Str.slice(rest, 0, closeBracket + 1),
  });
};

const validAuthorityPort = (urlWithScheme: string): boolean => {
  const authority = authorityOf(urlWithScheme);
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

/** The website origin and domain of a public host. */
const websiteOf = (scheme: string, domain: string): ScanTarget => {
  const origin = `${Str.toLowerCase(scheme)}://${domain}/`;
  return encoder.encode(origin).length > MAX_URL_BYTES
    ? refuse("Please enter a valid domain")
    : { ok: true, url: origin, domain };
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
  const canonical = canonicalHost(authorityHost(authorityOf(withScheme)));
  if (canonical._tag === "Private") {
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
  return canonical._tag === "Public"
    ? websiteOf(uri.scheme ?? "https", canonical.domain)
    : refuse("Please enter a valid domain");
};

type PageTarget =
  | {
      readonly ok: true;
      readonly url: string;
      readonly domain: string;
      readonly path: string;
      readonly targetUrl: string;
    }
  | { readonly ok: false; readonly message: string };

/**
 * Checks a submitted URL and returns its website target, its normalized path
 * and the URL of the page. Each rule of `scanTarget` applies first, with its
 * texts. The query and the fragment are removed: a query can hold a token.
 *
 * The page URL is the website origin joined to the path as text. Do not resolve
 * the path as a reference against the origin: a path can start with `//`.
 */
export const pageTarget = (input: string): PageTarget => {
  const site = scanTarget(input);
  if (!site.ok) {
    return site;
  }
  const page = pagePath(parseUri(ensureScheme(Str.trim(input))).path ?? "");
  if (!page.ok) {
    return page;
  }
  // The ASCII form of a host has at most 253 characters, and each character gives at most
  // one code point of 4 bytes. The page URL then has at most 8 + 1012 + 1024 = 2044 bytes,
  // under `MAX_URL_BYTES`, so a second run of this function on it gives the same target.
  return { ...site, path: page.path, targetUrl: `${Str.slice(site.url, 0, -1)}${page.path}` };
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
 * leading `www.` labels), canonicalized with the same rule as `scanTarget`. Each
 * IDNA label separator counts as a dot.
 */
export const publicDomain = (input: string): string | undefined => {
  const domain = publicDomainOf(input);
  // `publicDomainOf` removed one trailing dot. A second one stays, as on a route of Phoenix.
  if (domain === undefined || TRAILING_LABEL_SEPARATOR.test(domain)) {
    return domain;
  }
  const canonical = canonicalHost(Str.replaceAll(IDNA_LABEL_SEPARATOR, ".")(domain));
  return canonical._tag === "Public" ? canonical.domain : domain;
};
