/** The citation URL rules of `normalize_citation_url/4`. */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { byteSize, downcase, trim } from "@isagentready/scanner/elixir";
import { parseUri, uriToString, type Uri } from "@isagentready/scanner/uri";
import { encodeUtf8, sanitizeUtf8 } from "@isagentready/scanner/utf8";
import type { Probe } from "./ProbeSets.ts";
import { isCredentialValue, isSecretKey } from "./Secrets.ts";

import { LIMITS } from "./Manifest.ts";

const hexValue = (byte: number | undefined): number | undefined => {
  if (byte === undefined) {
    return undefined;
  }
  if (byte >= 0x30 && byte <= 0x39) {
    return byte - 0x30;
  }
  const lower = byte | 0x20;
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x61 + 10 : undefined;
};

/**
 * `URI.decode_www_form/1`: `+` becomes a space and `%XX` a byte. Elixir 1.20
 * keeps a `%` without two hex digits after it (measured), so this never fails.
 * Invalid UTF-8 in the result becomes U+FFFD, which the secret patterns treat
 * as any other non-ASCII character.
 */
const decodeWwwForm = (value: string): string => {
  const input = encodeUtf8(value);
  const output: Array<number> = [];
  let index = 0;
  while (index < input.length) {
    const byte = input[index] ?? 0;
    if (byte === 0x25) {
      const high = hexValue(input[index + 1]);
      const low = hexValue(input[index + 2]);
      if (high === undefined || low === undefined) {
        output.push(byte);
        index += 1;
      } else {
        output.push(high * 16 + low);
        index += 3;
      }
    } else {
      output.push(byte === 0x2b ? 0x20 : byte);
      index += 1;
    }
  }
  return sanitizeUtf8(Uint8Array.from(output));
};

/**
 * The pairs of `URI.query_decoder/1`: split at `&`, then at the first `=`.
 * Elixir skips a final empty pair; an empty pair has no secret either way.
 */
const queryPairs = (encoded: string): ReadonlyArray<readonly [string, string]> =>
  Arr.map(Str.split(encoded, "&"), (pair) =>
    Option.match(Str.indexOf("=")(pair), {
      onNone: () => [pair, ""] as const,
      onSome: (separator) =>
        [Str.slice(pair, 0, separator), Str.slice(pair, separator + 1)] as const,
    }),
  );

/** True when a character is a control character or a space: `~r/[\x00-\x20]/u`. */
const hasControlOrSpace = (value: string): boolean => {
  for (const character of value) {
    if (character <= " ") {
      return true;
    }
  }
  return false;
};

/**
 * Port of `reject_url_parameter_credentials/1`: no parameter with a secret
 * key or a credential value, and no credential in the decoded text.
 */
const parametersAreClean = (encoded: string | undefined): boolean =>
  encoded === undefined ||
  (!Arr.some(
    queryPairs(encoded),
    ([key, value]) => isSecretKey(decodeWwwForm(key)) || isCredentialValue(decodeWwwForm(value)),
  ) &&
    !isCredentialValue(decodeWwwForm(encoded)));

const stripTrailingDots = (host: string): string => {
  let value = host;
  while (
    Str.endsWith(value, ".") ||
    Str.endsWith(value, "。") ||
    Str.endsWith(value, "．") ||
    Str.endsWith(value, "｡")
  ) {
    value = Str.slice(value, 0, -1);
  }
  return value;
};

/** Port of `normalize_host/1`: trimmed, lower case, without final dots and one `www.` prefix. */
const normalizeHost = (host: string): string => {
  const value = stripTrailingDots(downcase(trim(host)));
  return Str.startsWith(value, "www.") ? Str.slice(value, 4) : value;
};

const hasNonAscii = (value: string): boolean => {
  for (const character of value) {
    if (character > "\u007f") {
      return true;
    }
  }
  return false;
};

const isPlainHostUrl = (parsed: URL): boolean =>
  parsed.port === "" &&
  parsed.username === "" &&
  parsed.password === "" &&
  parsed.pathname === "/" &&
  parsed.search === "" &&
  parsed.hash === "";

/** Converts an internationalized host to its ASCII punycode form for comparison. */
const canonicalHost = (host: string): string => {
  const trimmed = stripTrailingDots(trim(host));
  if (trimmed === "" || !hasNonAscii(trimmed) || Str.includes("%")(trimmed)) {
    return normalizeHost(trimmed);
  }
  const candidate = `https://${trimmed}/`;
  if (!URL.canParse(candidate)) {
    return normalizeHost(trimmed);
  }
  const parsed = new URL(candidate);
  return normalizeHost(isPlainHostUrl(parsed) ? parsed.hostname : trimmed);
};

/** Port of `validate_citation_host/3`. */
const hostAllowed = (host: string, ownedHost: string, probe: Probe): boolean => {
  if (!probe.same_site_citation_required) {
    return true;
  }
  const citation = canonicalHost(host);
  const site = canonicalHost(ownedHost);
  return (
    site !== "" &&
    (citation === site || (probe.allow_subdomains && Str.endsWith(citation, `.${site}`)))
  );
};

const isWebUri = (uri: Uri): uri is Uri & { readonly host: string } =>
  uri.userinfo === undefined &&
  (downcase(uri.scheme ?? "") === "http" || downcase(uri.scheme ?? "") === "https") &&
  uri.host !== undefined &&
  uri.host !== "";

// The port digits of an absolute URL, as `URI.parse/1` reads them.
const portPattern =
  /^[a-z][a-z0-9+\-.]*:\/\/(?:[^/?#@]*@)?(?:\[[a-zA-Z0-9:.]*\]|[^:/?#]*):([0-9]+)/i;

/**
 * `URI.to_string/1` of a URI whose port is above 2^53. Elixir keeps the exact
 * integer; a JavaScript number rounds it. Such a port is never a default port.
 */
const withExactPort = (
  trimmed: string,
  uri: Uri & { readonly host: string },
): string | undefined => {
  const digits = portPattern.exec(trimmed)?.[1];
  const text = uriToString({ ...uri, port: undefined });
  if (digits === undefined || text === undefined) {
    return text;
  }
  const authority = `${uri.scheme ?? ""}://${Str.includes(uri.host, ":") ? `[${uri.host}]` : uri.host}`;
  return `${authority}:${BigInt(digits)}${Str.slice(text, authority.length)}`;
};

/**
 * Port of `normalize_citation_url/4` for a text: the URL as `URI.to_string/1`
 * writes it, or `undefined` for `:invalid_citation_url`.
 */
export const citationUrlOf = (
  value: string,
  ownedHost: string,
  probe: Probe,
): string | undefined => {
  const trimmed = trim(value);
  const size = byteSize(trimmed);
  if (size < 1 || size > LIMITS.max_citation_url_bytes || hasControlOrSpace(trimmed)) {
    return undefined;
  }
  const uri = parseUri(trimmed);
  if (
    !isWebUri(uri) ||
    !parametersAreClean(uri.query) ||
    !parametersAreClean(uri.fragment) ||
    !hostAllowed(uri.host, ownedHost, probe)
  ) {
    return undefined;
  }
  return Number.isSafeInteger(uri.port ?? 0) ? uriToString(uri) : withExactPort(trimmed, uri);
};
