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
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { normalizeDomain } from "@isagentready/report/routes";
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

type PagePath =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly message: string };

/** One byte of a path: a character that the path holds as it is, or a byte of an escape. */
interface PathByte {
  readonly byte: number;
  readonly escaped: boolean;
}

const MAX_PATH_BYTES = 1024;

const INVALID_PATH = "URL has an invalid path";

const PATH_TOO_LONG = "Path is too long (max 1024 characters)";

/** The characters of RFC 3986 `pchar` and `/`, without `%`. A path holds them as they are. */
const PATH_CHARACTER = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/]$/;

/** RFC 3986 `unreserved`: an escape of one of these characters is decoded. */
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

const HEX_PAIR = /^[0-9A-Fa-f]{2}$/;

/** C0 controls, DEL and C1 controls. */
const isControl = (code: number): boolean => code <= 0x1f || (code >= 0x7f && code <= 0x9f);

/** `codePointAt` gives the code unit itself for a surrogate without its pair. */
const isSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;

const escapedBytes = (value: string): ReadonlyArray<PathByte> =>
  Array.from(encoder.encode(value), (byte) => ({ byte, escaped: true }));

/** The bytes of a raw path, or `undefined` for a character or an escape that a path cannot hold. */
const pathBytes = (raw: string): ReadonlyArray<PathByte> | undefined => {
  const bytes: Array<PathByte> = [];
  let index = 0;
  while (index < raw.length) {
    const code = Option.getOrElse(Str.codePointAt(index)(raw), () => 0);
    const char = String.fromCodePoint(code);
    if (code === 0x25) {
      const hex = Str.slice(raw, index + 1, index + 3);
      if (!HEX_PAIR.test(hex)) {
        return undefined;
      }
      bytes.push({ byte: Number.parseInt(hex, 16), escaped: true });
      index += 3;
    } else if (isControl(code) || isSurrogate(code) || code === 0x5c) {
      return undefined;
    } else {
      bytes.push(
        ...(PATH_CHARACTER.test(char) ? [{ byte: code, escaped: false }] : escapedBytes(char)),
      );
      index += char.length;
    }
  }
  return bytes;
};

// Replacement mode: each byte that is not part of well-formed UTF-8 becomes U+FFFD.
const utf8Decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * Well-formed UTF-8 (no overlong form, no surrogate, nothing above U+10FFFF):
 * the bytes come back unchanged after a decode and an encode.
 */
const isUtf8 = (bytes: ReadonlyArray<PathByte>): boolean => {
  const values = Uint8Array.from(bytes, ({ byte }) => byte);
  const again = encoder.encode(utf8Decoder.decode(values));
  return again.length === values.length && again.every((byte, index) => byte === values[index]);
};

const pathText = ({ byte, escaped }: PathByte): string => {
  const char = String.fromCharCode(byte);
  return escaped && !UNRESERVED.test(char)
    ? `%${Str.padStart(2, "0")(Str.toUpperCase(byte.toString(16)))}`
    : char;
};

/**
 * `remove_dot_segments` of RFC 3986 section 5.2.4 for a path that starts with
 * `/`. An empty segment stays, so a repeated slash stays.
 */
const removeDotSegments = (path: string): string => {
  const segments = Arr.drop(Str.split(path, "/"), 1);
  const output: Array<string> = [];
  Arr.forEach(segments, (segment, index) => {
    const last = index === segments.length - 1;
    if (segment === "..") {
      output.pop();
    }
    if (segment === "." || segment === "..") {
      if (last) {
        output.push("");
      }
      return;
    }
    output.push(segment);
  });
  return `/${Arr.join(output, "/")}`;
};

/**
 * The normal form of a path by the syntax rules of RFC 3986 section 6.2.2:
 * each escape in upper case, an escape of an unreserved character decoded,
 * each other character outside `pchar` escaped as UTF-8, and no dot segment.
 * The letter case, a final slash and a repeated slash stay.
 */
const pagePath = (raw: string): PagePath => {
  const bytes = pathBytes(raw === "" ? "/" : raw);
  if (bytes === undefined || !isUtf8(bytes)) {
    return { ok: false, message: INVALID_PATH };
  }
  const path = removeDotSegments(Arr.join(Arr.map(bytes, pathText), ""));
  return path.length > MAX_PATH_BYTES ? { ok: false, message: PATH_TOO_LONG } : { ok: true, path };
};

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
export const publicDomain = (input: string): string | undefined =>
  Result.getOrUndefined(
    Result.map(normalizeDomain(input), (domain) => {
      // `normalizeDomain` removed one trailing dot. A second one stays, as on a route of Phoenix.
      if (TRAILING_LABEL_SEPARATOR.test(domain)) {
        return domain;
      }
      const canonical = canonicalHost(Str.replaceAll(IDNA_LABEL_SEPARATOR, ".")(domain));
      return canonical._tag === "Public" ? canonical.domain : domain;
    }),
  );
