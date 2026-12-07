/**
 * The URI model of the Elixir transport: `URI.new/1`, `URI.merge/2` and
 * `URI.to_string/1`.
 *
 * `URI.new/1` calls the RFC 3986 parser `uri_string:parse/1` of OTP. The WHATWG
 * URL parser of Node normalizes a URL (lower case host, punycode, path
 * clean-up, percent-encoding) and accepts input that RFC 3986 refuses. The
 * transport compares URLs as text for loops and origins, and it sends the
 * host as written. This module is therefore a direct port of `uri_string.erl`
 * (OTP 28) and of the Elixir functions above it.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { lowerAscii } from "./Bytes.ts";
import { parseIpv4Strict, parseIpv6Strict } from "./IpAddress.ts";

/** The fields of an Elixir `%URI{}`. `null` is `nil`. */
export interface Uri {
  readonly scheme: string | null;
  readonly userinfo: string | null;
  readonly host: string | null;
  readonly port: number | null;
  /** The port as Elixir prints the integer: every digit, no leading zeros. */
  readonly portText: string | null;
  readonly path: string | null;
  readonly query: string | null;
  readonly fragment: string | null;
}

/** The default ports that Elixir registers (`URI.default_port/1`). */
const defaultPorts: Readonly<Record<string, number>> = {
  ftp: 21,
  sftp: 22,
  tftp: 69,
  http: 80,
  https: 443,
  ldap: 389,
  ws: 80,
  wss: 443,
};

/** `URI.default_port/1`. */
export const defaultPort = (scheme: string): number | null => defaultPorts[scheme] ?? null;

// ── uri_string:parse/1 ───────────────────────────────────────────────────

/** The map that `uri_string:parse/1` returns. `port` can be the atom `undefined`. */
interface UriMap {
  readonly scheme?: string;
  readonly userinfo?: string;
  readonly host?: string;
  /** The digits of the port without leading zeros, or the text `undefined` for an empty port. */
  readonly port?: string;
  readonly path?: string;
  readonly query?: string;
  readonly fragment?: string;
}

/**
 * A parse failure. `hier` marks a failure after the `:` of a scheme, which
 * stops the fallback to a relative reference (OTP GH-7862).
 */
interface Failure {
  readonly failed: true;
  readonly hier: boolean;
}

const failure: Failure = { failed: true, hier: false };

/** The unparsed rest and the map so far, or a failure. */
type Step = { readonly failed: false; readonly rest: string; readonly map: UriMap } | Failure;

const step = (rest: string, map: UriMap): Step => ({ failed: false, rest, map });

const isAlpha = (char: string): boolean => /^[A-Za-z]$/.test(char);
const isDigit = (char: string): boolean => /^[0-9]$/.test(char);
const isHexDigit = (char: string): boolean => /^[0-9A-Fa-f]$/.test(char);
const isUnreserved = (char: string): boolean =>
  isAlpha(char) || isDigit(char) || Str.includes("-._~", char);
const isSubDelim = (char: string): boolean =>
  char.length === 1 && Str.includes("!$&'()*+,;=", char);
const isPchar = (char: string): boolean =>
  char === "%" || char === ":" || char === "@" || isUnreserved(char) || isSubDelim(char);
const isSegmentNzNc = (char: string): boolean =>
  char === "%" || char === "@" || isUnreserved(char) || isSubDelim(char);
const isScheme = (char: string): boolean =>
  char === "+" || char === "-" || char === "." || isAlpha(char) || isDigit(char);
const isUserinfo = (char: string): boolean =>
  char === "%" || char === ":" || isUnreserved(char) || isSubDelim(char);
const isRegName = (char: string): boolean => char === "%" || isUnreserved(char) || isSubDelim(char);
const isIpv4Char = (char: string): boolean => char === "." || isDigit(char);
const isIpv6Char = (char: string): boolean => char === ":" || char === "." || isHexDigit(char);
const isQuery = (char: string): boolean => char === "/" || char === "?" || isPchar(char);
const isFragment = isQuery;

/** The first character and the rest. A character outside ASCII fails every check, so UTF-16 units suffice. */
const head = (text: string): readonly [string, string] => [
  Str.slice(text, 0, 1),
  Str.slice(text, 1),
];

type Handler = (rest: string, map: UriMap) => Step;

/**
 * The loop of the `parse_*` functions of `uri_string`: one step for each
 * character, without recursion. `delimiter` gives the handler of a character
 * that ends the part. Every other character must pass `allowed`. The end of
 * the text gives `atEnd`.
 */
const scan = (
  text: string,
  map: UriMap,
  allowed: (char: string) => boolean,
  delimiter: (char: string) => Handler | undefined,
  atEnd: (map: UriMap) => Step = (current) => step("", current),
): Step => {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    const handler = delimiter(char);
    if (handler !== undefined) return handler(Str.slice(text, index + 1), map);
    if (!allowed(char)) return failure;
  }
  return atEnd(map);
};

const noDelimiter = (): Handler | undefined => undefined;

const stripLastChar = (input: string, chars: string): string =>
  input === "" ? "" : Str.includes(chars, Str.slice(input, -1)) ? Str.slice(input, 0, -1) : input;

/** `get_parsed_binary/2`: the input before the delimiter that starts `unparsed`. */
const parsedBinary = (input: string, unparsed: string): string =>
  Str.slice(input, 0, input.length - (unparsed.length + 1));

const calculated =
  (chars: string) =>
  (input: string, unparsed: string): string =>
    unparsed === "" ? stripLastChar(input, chars) : parsedBinary(input, unparsed);

const parsedScheme = calculated(":");
const parsedPart = calculated("?#");
const parsedUserinfo = calculated("?#@");
const parsedHostPort = calculated(":?#/");
const parsedQueryFragment = calculated("#");

const maybeAddPath = (map: UriMap): UriMap => ("path" in map ? map : { ...map, path: "" });

const removeBrackets = (host: string): string => {
  if (!Str.startsWith(host, "[")) return host;
  const rest = Str.slice(host, 1);
  return Str.endsWith(rest, "]") ? Str.slice(rest, 0, -1) : rest;
};

/**
 * `get_port/1` of OTP 28: an empty port is `undefined`, any other digits are
 * the port. OTP 29 refuses more than 5 digits. The reference fixture holds
 * the OTP 28 answer, the runtime of the Elixir transport.
 */
const getPort = (digits: string): string | Failure => {
  if (digits === "") return "undefined";
  if (!/^[0-9]+$/.test(digits)) return failure;
  // `binary_to_integer/1` takes any number of digits. BigInt keeps each digit.
  return BigInt(digits).toString();
};

type Parser = (text: string, map: UriMap) => Step;

/** Parses with `parser` and stores the parsed part under `key` (path, query, fragment). */
const component =
  (
    parser: Parser,
    compute: (input: string, unparsed: string) => string,
    key: "path" | "query" | "fragment",
    lead = "",
  ) =>
  (rest: string, map: UriMap): Step => {
    const parsed = parser(rest, map);
    if (parsed.failed) return parsed;
    return step(rest, { ...parsed.map, [key]: lead + compute(rest, parsed.rest) });
  };

const parseFragment: Parser = (text, map) => scan(text, map, isFragment, noDelimiter);

const fragmentPart = component(parseFragment, parsedQueryFragment, "fragment");

const parseQuery: Parser = (text, map) =>
  scan(text, map, isQuery, (char) => (char === "#" ? fragmentPart : undefined));

const queryPart = component(parseQuery, parsedQueryFragment, "query");

/** The delimiters of a path: `?` starts the query and `#` the fragment. */
const pathDelimiter = (char: string): Handler | undefined =>
  char === "?" ? queryPart : char === "#" ? fragmentPart : undefined;

const parseSegment: Parser = (text, map) =>
  scan(text, map, (char) => char === "/" || isPchar(char), pathDelimiter);

const parseSegmentNzNc: Parser = (text, map) =>
  scan(text, map, isSegmentNzNc, (char) => (char === "/" ? parseSegment : pathDelimiter(char)));

const absolutePath = component(parseSegment, parsedPart, "path", "/");

const parsePort: Parser = (text, map) =>
  scan(text, map, isDigit, (char) => (char === "/" ? absolutePath : pathDelimiter(char)));

const portPart = (rest: string, map: UriMap): Step => {
  const parsed = parsePort(rest, map);
  if (parsed.failed) return parsed;
  const port = getPort(parsedHostPort(rest, parsed.rest));
  if (typeof port === "object") return port;
  return step(rest, { ...parsed.map, port });
};

/** The delimiters after a host: a port, a path, a query or a fragment. */
const hostDelimiter = (char: string): Handler | undefined =>
  char === ":" ? portPart : char === "/" ? absolutePath : pathDelimiter(char);

const parseRegName: Parser = (text, map) => scan(text, map, isRegName, hostDelimiter);

/** `parse_ipv4_bin/3`: digits and dots, then a strict IPv4 check. `first` is the digit before `text`. */
const parseIpv4Bin = (first: string, text: string, map: UriMap): Step => {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    const handler = hostDelimiter(char);
    if (handler !== undefined) {
      if (parseIpv4Strict(first + Str.slice(text, 0, index)) === undefined) return failure;
      return handler(Str.slice(text, index + 1), map);
    }
    if (!isIpv4Char(char)) return failure;
  }
  return parseIpv4Strict(first + text) === undefined ? failure : step("", map);
};

const parseIpv6BinEnd: Parser = (text, map) => scan(text, map, isIpv6Char, hostDelimiter);

/** `parse_ipv6_bin/3`: the literal up to `]`, then a strict IPv6 check. */
const parseIpv6Bin = (text: string, map: UriMap): Step => {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "]") {
      if (parseIpv6Strict(Str.slice(text, 0, index)) === undefined) return failure;
      return parseIpv6BinEnd(Str.slice(text, index + 1), map);
    }
    if (!isIpv6Char(char)) return failure;
  }
  return failure;
};

const parseHost: Parser = (text, map) => {
  if (text === "") return step("", map);
  const [char, rest] = head(text);
  if (char === "[") return parseIpv6Bin(rest, map);
  const delimited = hostDelimiter(char);
  if (delimited !== undefined) return delimited(rest, map);
  if (isDigit(char)) {
    const ipv4 = parseIpv4Bin(char, rest, map);
    return ipv4.failed ? parseRegName(text, map) : ipv4;
  }
  return parseRegName(text, map);
};

/** `parse_userinfo/2`: up to `@`. A text that ends with the `@` has an empty host. */
const parseUserinfo: Parser = (text, map) => {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char === "@") {
      if (index === text.length - 1) return step("", { ...map, host: "" });
      const rest = Str.slice(text, index + 1);
      const parsed = parseHost(rest, map);
      if (parsed.failed) return parsed;
      return step(rest, { ...parsed.map, host: removeBrackets(parsedHostPort(rest, parsed.rest)) });
    }
    if (!isUserinfo(char)) return failure;
  }
  return failure;
};

/** The authority after `//`: with userinfo when an `@` follows, else only a host. */
const authority = (rest: string, map: UriMap): Step => {
  const withUserinfo = parseUserinfo(rest, map);
  if (!withUserinfo.failed) {
    return step(rest, { ...withUserinfo.map, userinfo: parsedUserinfo(rest, withUserinfo.rest) });
  }
  const parsed = parseHost(rest, map);
  if (parsed.failed) return parsed;
  return step(rest, { ...parsed.map, host: removeBrackets(parsedHostPort(rest, parsed.rest)) });
};

const parseHier: Parser = (text, map) => {
  if (text === "") return step("", map);
  if (Str.startsWith(text, "//")) return authority(Str.slice(text, 2), map);
  const [char, rest] = head(text);
  if (char === "/") return absolutePath(rest, map);
  if (char === "?") return queryPart(rest, map);
  if (char === "#") return fragmentPart(rest, map);
  return isPchar(char) ? component(parseSegment, parsedPart, "path", char)(rest, map) : failure;
};

const parseScheme: Parser = (text, map) =>
  scan(
    text,
    map,
    isScheme,
    (char) =>
      char === ":"
        ? (rest, current) => {
            const hier = parseHier(rest, current);
            return hier.failed ? { failed: true, hier: true } : step(rest, hier.map);
          }
        : undefined,
    () => failure,
  );

const parseSchemeStart: Parser = (text, map) => {
  const [char, rest] = head(text);
  if (!isAlpha(char)) return failure;
  const parsed = parseScheme(rest, map);
  if (parsed.failed) return parsed;
  return step("", { ...maybeAddPath(parsed.map), scheme: char + parsedScheme(rest, parsed.rest) });
};

const parseRelativePart = (text: string, map: UriMap): Step => {
  if (Str.startsWith(text, "//")) {
    const parsed = authority(Str.slice(text, 2), map);
    return parsed.failed ? parsed : step("", maybeAddPath(parsed.map));
  }
  const [char, rest] = head(text);
  if (char === "/") return absolutePath(rest, map);
  if (char === "?" || char === "#") {
    const parsed = char === "?" ? queryPart(rest, map) : fragmentPart(rest, map);
    return parsed.failed ? parsed : step("", maybeAddPath(parsed.map));
  }
  return isSegmentNzNc(char)
    ? component(parseSegmentNzNc, parsedPart, "path", char)(rest, map)
    : failure;
};

/** `uri_string:parse/1` for a binary. `undefined` is `{error, invalid_uri, _}`. */
const parseUriString = (text: string): UriMap | undefined => {
  if (text === "") return { path: "" };
  const absolute = parseSchemeStart(text, {});
  if (!absolute.failed) return absolute.map;
  if (absolute.hier) return undefined;
  const relative = parseRelativePart(text, {});
  return relative.failed ? undefined : relative.map;
};

/** `URI.new/1`: the parsed URI, or `undefined` when `uri_string` refuses the text. */
export const parseUri = (text: string): Uri | undefined => {
  const map = parseUriString(text);
  if (map === undefined) return undefined;
  const scheme = map.scheme === undefined ? null : lowerAscii(map.scheme);
  const explicit = map.port === undefined || map.port === "undefined" ? null : map.port;
  const fallback = scheme === null ? null : defaultPort(scheme);
  const port = explicit === null ? fallback : Number(explicit);
  const portText = explicit ?? (fallback === null ? null : String(fallback));
  return {
    scheme,
    userinfo: map.userinfo ?? null,
    host: map.host ?? null,
    port,
    portText,
    path: map.path === undefined || map.path === "" ? null : map.path,
    query: map.query ?? null,
    fragment: map.fragment ?? null,
  };
};

// ── URI.merge/2 ──────────────────────────────────────────────────────────

const root = { root: true } as const;
const plus = { plus: true } as const;
type Segment = string | typeof root | typeof plus;

const pathToSegments = (path: string): ReadonlyArray<Segment> => {
  const [first, ...rest] = Str.split(path, "/");
  return first === "" ? [root, ...rest] : Str.split(path, "/");
};

/**
 * `remove_dot_segments/2` of `URI`, as a loop. Elixir keeps the result in a
 * reversed list. This loop keeps it as a stack in reading order.
 */
/** The `..` clauses: drop the last segment, except the root. A final `..` leaves an empty segment. */
const dotDot = (stack: Array<Segment>, last: boolean): void => {
  if (stack.length === 0) {
    stack.push("..");
    return;
  }
  if (stack.length === 1 && stack[0] === root) return;
  stack.pop();
  if (last) stack.push("");
};

/** One clause of `remove_dot_segments/2`. Returns the number of input segments it takes. */
const dotStep = (
  stack: Array<Segment>,
  first: Segment | undefined,
  next: Segment | undefined,
  last: boolean,
): number => {
  if (first === root) {
    stack.push(root);
    return 1;
  }
  if (next === plus) return 2;
  if (first === ".") {
    if (last) stack.push("");
  } else if (first === "..") {
    dotDot(stack, last);
  } else if (first !== undefined) {
    stack.push(first);
  }
  return 1;
};

const removeDotSegments = (input: ReadonlyArray<Segment>): ReadonlyArray<Segment> => {
  const stack: Array<Segment> = [];
  let index = 0;
  while (index < input.length) {
    index += dotStep(stack, input[index], input[index + 1], index === input.length - 1);
  }
  return stack;
};

/** `join_reversed_segments/1` for a stack in reading order. A root marker joins as an empty segment. */
const joinSegments = (segments: ReadonlyArray<Segment>): string => {
  if (segments.length === 1 && segments[0] === root) return "/";
  return Arr.join(
    Arr.map(segments, (segment) => (typeof segment === "string" ? segment : "")),
    "/",
  );
};

const removeDotSegmentsFromPath = (path: string | null): string | null =>
  path === null ? null : joinSegments(removeDotSegments(pathToSegments(path)));

const mergePaths = (basePath: string | null, relPath: string): string => {
  const base = basePath === null || basePath === "" ? "/" : basePath;
  if (Str.startsWith(relPath, "/")) return removeDotSegmentsFromPath(relPath) ?? relPath;
  return joinSegments(
    removeDotSegments([...pathToSegments(base), plus, ...pathToSegments(relPath)]),
  );
};

/** `URI.merge/2` (RFC 3986 section 5.2). `undefined` when Elixir raises: a base without a scheme. */
export const mergeUri = (base: Uri, rel: Uri): Uri | undefined => {
  if (base.scheme === null) return undefined;
  if (rel.scheme !== null) return { ...rel, path: removeDotSegmentsFromPath(rel.path) };
  if (rel.host !== null)
    return { ...rel, scheme: base.scheme, path: removeDotSegmentsFromPath(rel.path) };
  if (rel.path === null) return { ...base, query: rel.query ?? base.query, fragment: rel.fragment };
  if (base.host === null && base.path === null) {
    return {
      ...base,
      path: removeDotSegmentsFromPath(rel.path),
      query: rel.query,
      fragment: rel.fragment,
    };
  }
  return {
    ...base,
    path: mergePaths(base.path, rel.path),
    query: rel.query,
    fragment: rel.fragment,
  };
};

// ── URI.to_string/1 ──────────────────────────────────────────────────────

const part = (value: string | null, prefix: string): string =>
  value === null ? "" : prefix + value;

/** `extract_authority/1`: userinfo, host in brackets when it has a colon, and a port that is not the default. */
const authorityOf = (uri: Uri, host: string): string => {
  const port = uri.scheme !== null && defaultPort(uri.scheme) === uri.port ? null : uri.portText;
  const hostText = Str.includes(host, ":") ? `[${host}]` : host;
  return `${uri.userinfo === null ? "" : `${uri.userinfo}@`}${hostText}${port === null ? "" : `:${port}`}`;
};

/** `URI.to_string/1`. `undefined` when Elixir raises: a host with a relative path. */
export const formatUri = (uri: Uri): string | undefined => {
  const host = uri.host;
  const path = uri.path ?? "";
  if (host !== null && path !== "" && !Str.startsWith(path, "/")) return undefined;
  return Arr.join(
    [
      uri.scheme === null ? "" : `${uri.scheme}:`,
      host === null ? "" : `//${authorityOf(uri, host)}`,
      path,
      part(uri.query, "?"),
      part(uri.fragment, "#"),
    ],
    "",
  );
};
