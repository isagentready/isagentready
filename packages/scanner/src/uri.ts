/**
 * URL parsing with the semantics of Elixir 1.20 and Erlang/OTP 28.
 *
 * - `parseUri` is `URI.parse/1`: a lenient split by the RFC 3986 appendix B
 *   regex. It never fails.
 * - `newUri` is `URI.new/1`: the strict `:uri_string.parse/1` parser.
 * - `parseInetAddress` is `:inet.parse_address/1`.
 *
 * Do not use `new URL()` in place of these functions. It accepts and
 * normalizes inputs that Elixir rejects or keeps as they are (spaces,
 * non-ASCII hosts, default ports, `..` segments, host case).
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { downcase, downcaseAscii } from "./elixir.ts";

/** The `%URI{}` struct. `undefined` stands for `nil`. */
export interface Uri {
  readonly scheme: string | undefined;
  readonly userinfo: string | undefined;
  readonly host: string | undefined;
  readonly port: number | undefined;
  readonly path: string | undefined;
  readonly query: string | undefined;
  readonly fragment: string | undefined;
}

const defaultPorts: ReadonlyMap<string, number> = new Map([
  ["ftp", 21],
  ["sftp", 22],
  ["tftp", 69],
  ["http", 80],
  ["https", 443],
  ["ldap", 389],
  ["ws", 80],
  ["wss", 443],
]);

/** `URI.default_port/1`. */
export const defaultPort = (scheme: string): number | undefined => defaultPorts.get(scheme);

const nilify = (value: string | undefined): string | undefined =>
  value === undefined || value === "" ? undefined : value;

// `URI.parse/1` uses this PCRE pattern without the `s` flag: `.` stops at a newline.
const uriPattern = /^(([a-z][a-z0-9+\-.]*):)?(\/\/([^/?#]*))?([^?#]*)(\?([^#]*))?(#([^\n]*))?/i;
const authorityPattern = /(^([^\n]*)@)?(\[[a-zA-Z0-9:.]*\]|[^:]*)(:([0-9]*))?/;

/** `URI.parse/1`. */
export const parseUri = (value: string): Uri => {
  const parts = uriPattern.exec(value) ?? [];
  const scheme = nilify(parts[2]);
  const authorityWithSlashes = parts[3] ?? "";
  let userinfo: string | undefined;
  let host: string | undefined;
  let port: number | undefined;
  if (authorityWithSlashes === "//") {
    host = "";
  } else if (authorityWithSlashes !== "") {
    const authority = Str.slice(authorityWithSlashes, 2);
    const components = authorityPattern.exec(authority) ?? [];
    userinfo = nilify(components[2]);
    const rawHost = nilify(components[3]);
    host =
      rawHost === undefined ? undefined : Str.replace(Str.replace(rawHost, /^\[+/, ""), /\]+$/, "");
    const rawPort = nilify(components[5]);
    port = rawPort === undefined ? undefined : Number.parseInt(rawPort, 10);
  }
  const loweredScheme = scheme === undefined ? undefined : downcase(scheme);
  const queryPart = parts[6];
  const query =
    queryPart !== undefined && Str.startsWith(queryPart, "?") ? Str.slice(queryPart, 1) : undefined;
  return {
    scheme: loweredScheme,
    userinfo,
    host,
    port: port ?? (loweredScheme === undefined ? undefined : defaultPort(loweredScheme)),
    path: nilify(parts[5]),
    query,
    fragment: parts[9],
  };
};

// ── :uri_string.parse/1 ──────────────────────────────────────────────────

/** The code of a text of one UTF-16 unit, else -1. The checks below run for each character of a URI. */
const codeOf = (character: string): number =>
  character.length === 1 ? Option.getOrElse(Str.charCodeAt(character, 0), () => -1) : -1;
const isAlphaCode = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
const isDigitCode = (code: number): boolean => code >= 0x30 && code <= 0x39;
const isAlpha = (character: string): boolean => isAlphaCode(codeOf(character));
const isDigit = (character: string): boolean => isDigitCode(codeOf(character));
const isUnreserved = (character: string): boolean => {
  const code = codeOf(character);
  return (
    isAlphaCode(code) ||
    isDigitCode(code) ||
    code === 0x2d ||
    code === 0x2e ||
    code === 0x5f ||
    code === 0x7e
  );
};
const isSubDelim = (character: string): boolean =>
  Str.includes("!$&'()*+,;=", character) && character !== "";
const isPchar = (character: string): boolean =>
  character === "%" ||
  character === ":" ||
  character === "@" ||
  isUnreserved(character) ||
  isSubDelim(character);
const isSegmentNzNc = (character: string): boolean =>
  character === "%" || character === "@" || isUnreserved(character) || isSubDelim(character);
const isUserinfo = (character: string): boolean =>
  character === "%" || character === ":" || isUnreserved(character) || isSubDelim(character);
const isRegName = (character: string): boolean =>
  character === "%" || isUnreserved(character) || isSubDelim(character);
const isQueryOrFragment = (character: string): boolean =>
  character === "/" || character === "?" || isPchar(character);
const isIpv6Character = (character: string): boolean => /^[0-9A-Fa-f:.]$/.test(character);

interface InvalidUri {
  readonly part: string;
}

interface Parts {
  scheme?: string;
  userinfo?: string;
  host?: string;
  port?: number;
  path?: string;
  query?: string;
  fragment?: string;
}

type Step = { readonly ok: true } | { readonly ok: false; readonly error: InvalidUri };

const ok: Step = { ok: true };
const fail = (part: string): Step => ({ ok: false, error: { part } });

/** Reads the characters of `input` from `start` while `accept` holds. Returns the stop index. */
const scan = (
  input: ReadonlyArray<string>,
  start: number,
  accept: (c: string) => boolean,
): number => {
  let index = start;
  while (index < input.length && accept(input[index] ?? "")) {
    index += 1;
  }
  return index;
};

const parseQueryAndFragment = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  let index = start;
  if (input[index] === "?") {
    const end = scan(input, index + 1, isQueryOrFragment);
    const next = input[end];
    if (next !== undefined && next !== "#") {
      return fail(next);
    }
    parts.query = Arr.join(input.slice(index + 1, end), "");
    index = end;
  }
  if (input[index] === "#") {
    const end = scan(input, index + 1, isQueryOrFragment);
    const next = input[end];
    if (next !== undefined) {
      return fail(next);
    }
    parts.fragment = Arr.join(input.slice(index + 1, end), "");
    index = end;
  }
  return index === input.length ? ok : fail(input[index] ?? "");
};

/** A path made of `segment` characters and slashes, then an optional query and fragment. */
const parsePathFrom = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  const end = scan(input, start, (c) => c === "/" || isPchar(c));
  parts.path = Arr.join(input.slice(start, end), "");
  return parseQueryAndFragment(input, end, parts);
};

const parsePort = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  const end = scan(input, start, isDigit);
  const next = input[end];
  if (next !== undefined && next !== "/" && next !== "?" && next !== "#") {
    return fail(next);
  }
  const digits = Arr.join(input.slice(start, end), "");
  if (digits !== "") {
    parts.port = Number.parseInt(digits, 10);
  }
  return next === "/" ? parsePathFrom(input, end, parts) : parseQueryAndFragment(input, end, parts);
};

const afterHost = (input: ReadonlyArray<string>, index: number, parts: Parts): Step => {
  const next = input[index];
  if (next === undefined) {
    return ok;
  }
  if (next === ":") {
    return parsePort(input, index + 1, parts);
  }
  if (next === "/") {
    return parsePathFrom(input, index, parts);
  }
  return parseQueryAndFragment(input, index, parts);
};

const isHostEnd = (character: string | undefined): boolean =>
  character === undefined ||
  character === ":" ||
  character === "/" ||
  character === "?" ||
  character === "#";

/** `parse_ipv6_bin/3` and `parse_ipv6_bin_end/2`: a bracketed IPv6 address. */
const parseIpLiteral = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  const close = scan(input, start + 1, isIpv6Character);
  if (input[close] !== "]") {
    return fail(input[close] ?? "");
  }
  const address = Arr.join(input.slice(start + 1, close), "");
  if (parseIpv6Strict(address) === undefined) {
    return fail(address);
  }
  // `parse_ipv6_bin_end` accepts hex digits and dots after the bracket. A colon starts the port.
  const end = scan(
    input,
    close + 1,
    (character) => character !== ":" && isIpv6Character(character),
  );
  // `remove_brackets/1` strips both brackets only when the host ends with `]`.
  const raw = Arr.join(input.slice(start, end), "");
  parts.host = Str.endsWith(raw, "]") ? Str.slice(raw, 1, -1) : Str.slice(raw, 1);
  return afterHost(input, end, parts);
};

/** `parse_host/2`. An IPv4 address and a registered name accept the same characters here. */
const parseHost = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  if (input[start] === "[") {
    return parseIpLiteral(input, start, parts);
  }
  const end = scan(input, start, isRegName);
  if (!isHostEnd(input[end])) {
    return fail(input[end] ?? "");
  }
  parts.host = Arr.join(input.slice(start, end), "");
  return afterHost(input, end, parts);
};

const authorityKeys = ["userinfo", "host", "port", "path", "query", "fragment"] as const;

/** Copies the parsed authority, path, query and fragment of a successful attempt. */
const copyParts = (from: Parts, to: Parts): void => {
  for (const key of authorityKeys) {
    if (from[key] !== undefined) {
      setPart(to, key, from[key]);
    }
  }
};

const setPart = <K extends keyof Parts>(parts: Parts, key: K, value: Parts[K]): void => {
  parts[key] = value;
};

/**
 * `parse_userinfo/2` with its fallback: a userinfo up to `@`, then the host.
 * When that fails, the whole authority is a host.
 */
const parseAuthority = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  const userinfoEnd = scan(input, start, isUserinfo);
  if (input[userinfoEnd] === "@") {
    const attempt: Parts = { userinfo: Arr.join(input.slice(start, userinfoEnd), "") };
    const atEnd = userinfoEnd + 1 === input.length;
    const step = atEnd ? ok : parseHost(input, userinfoEnd + 1, attempt);
    if (step.ok) {
      copyParts(atEnd ? { ...attempt, host: "" } : attempt, parts);
      return ok;
    }
  }
  return parseHost(input, start, parts);
};

/** `parse_hier/2`: the part after `scheme:`, or a relative reference that starts with `/`, `?` or `#`. */
const parseHierPart = (input: ReadonlyArray<string>, start: number, parts: Parts): Step => {
  const first = input[start];
  if (first === undefined) {
    return ok;
  }
  if (first === "/" && input[start + 1] === "/") {
    return parseAuthority(input, start + 2, parts);
  }
  if (first === "?" || first === "#") {
    return parseQueryAndFragment(input, start, parts);
  }
  return first === "/" || isPchar(first) ? parsePathFrom(input, start, parts) : fail(first);
};

/** `parse_relative_part/2` for a first segment without a colon (`path-noscheme`). */
const parseNoSchemePath = (input: ReadonlyArray<string>, parts: Parts): Step => {
  const end = scan(input, 0, isSegmentNzNc);
  const next = input[end];
  if (end === 0 || (next !== undefined && next !== "/" && next !== "?" && next !== "#")) {
    return fail(next ?? "");
  }
  if (next === "/") {
    return parsePathFrom(input, 0, parts);
  }
  parts.path = Arr.join(input.slice(0, end), "");
  return parseQueryAndFragment(input, end, parts);
};

const parseRelative = (input: ReadonlyArray<string>, parts: Parts): Step => {
  const first = input[0];
  return first === "/" || first === "?" || first === "#"
    ? parseHierPart(input, 0, parts)
    : parseNoSchemePath(input, parts);
};

const parseAbsolute = (input: ReadonlyArray<string>, colon: number, parts: Parts): Step => {
  parts.scheme = Arr.join(input.slice(0, colon), "");
  return parseHierPart(input, colon + 1, parts);
};

const schemeColon = (input: ReadonlyArray<string>): number | undefined => {
  if (!isAlpha(input[0] ?? "")) {
    return undefined;
  }
  const end = scan(
    input,
    1,
    (c) => isAlpha(c) || isDigit(c) || c === "+" || c === "-" || c === ".",
  );
  return input[end] === ":" ? end : undefined;
};

/** `URI.new/1`. The error carries the part that `:uri_string` rejected. */
export const newUri = (
  value: string,
): { readonly ok: true; readonly uri: Uri } | { readonly ok: false; readonly part: string } => {
  const input = Array.from(value);
  const parts: Parts = {};
  if (input.length > 0) {
    const colon = schemeColon(input);
    const step =
      colon === undefined ? parseRelative(input, parts) : parseAbsolute(input, colon, parts);
    if (!step.ok) {
      // A failed absolute parse retries as a relative reference, which also fails at the colon.
      return { ok: false, part: colon === undefined ? step.error.part : ":" };
    }
  }
  const scheme = parts.scheme === undefined ? undefined : downcaseAscii(parts.scheme);
  return {
    ok: true,
    uri: {
      scheme,
      userinfo: parts.userinfo,
      host: parts.host,
      port: parts.port ?? (scheme === undefined ? undefined : defaultPort(scheme)),
      path: nilify(parts.path),
      query: parts.query,
      fragment: parts.fragment,
    },
  };
};

// ── :inet.parse_address/1 ────────────────────────────────────────────────

const parseIpv4Field = (text: string, base: number): number | undefined => {
  const pattern = base === 16 ? /^[0-9A-Fa-f]+$/ : base === 8 ? /^[0-7]+$/ : /^[0-9]+$/;
  return pattern.test(text) ? Number.parseInt(text, base) : undefined;
};

/** One field of `inet_parse:ipv4_address/1`: hex after `0x`, octal after `0`, else decimal. */
const parseIpv4LenientField = (field: string): number | undefined => {
  if (/^0[xX]/.test(field)) {
    // `0x` with only zeros after it has no digit left: Erlang rejects it.
    const digits = Str.replace(Str.slice(field, 2), /^0+/, "");
    return digits.length > 8 || digits === "" ? undefined : parseIpv4Field(digits, 16);
  }
  if (Str.startsWith(field, "0")) {
    const digits = Str.replace(field, /^0+/, "");
    return digits.length > 11 ? undefined : digits === "" ? 0 : parseIpv4Field(digits, 8);
  }
  return field.length > 10 ? undefined : parseIpv4Field(field, 10);
};

/** `inet_parse:ipv4_address/1`: also accepts `127.1`, octal `010` and hex `0x7f` fields. */
const parseIpv4Lenient = (value: string): ReadonlyArray<number> | undefined => {
  const fields = Str.split(value, ".");
  if (fields.length > 4 || !Arr.every(fields, (field) => field !== "")) {
    return undefined;
  }
  const numbers = Arr.map(fields, parseIpv4LenientField);
  if (!Arr.every(numbers, (number) => number !== undefined)) {
    return undefined;
  }
  const values = Arr.map(numbers, (number) => number ?? 0);
  const last = values[values.length - 1] ?? 0;
  // The last field fills the remaining bytes: `127.1` is 127.0.0.1.
  return Arr.every(values.slice(0, -1), (number) => number <= 255) &&
    last < 2 ** (8 * (5 - values.length))
    ? values
    : undefined;
};

/** `inet_parse:ipv4strict_address/1`: four decimal fields, no leading zero. */
const parseIpv4Strict = (value: string): ReadonlyArray<number> | undefined => {
  const fields = Str.split(value, ".");
  if (fields.length !== 4) {
    return undefined;
  }
  const numbers = Arr.map(fields, (field) =>
    /^(0|[1-9][0-9]{0,2})$/.test(field) ? Number.parseInt(field, 10) : 256,
  );
  return Arr.every(numbers, (number) => number < 256) ? numbers : undefined;
};

const hexGroup = /^[0-9A-Fa-f]{1,4}$/;

/** The groups of one side of `::`. An embedded IPv4 address counts as two groups (`v4`). */
const ipv6Groups = (half: string): ReadonlyArray<string> | undefined => {
  if (half === "") {
    return [];
  }
  const groups = Str.split(half, ":");
  const last = groups[groups.length - 1] ?? "";
  const withV4 = Str.includes(last, ".")
    ? parseIpv4Strict(last) === undefined
      ? undefined
      : [...groups.slice(0, -1), "v4", "v4"]
    : groups;
  return withV4 !== undefined &&
    Arr.every(withV4, (group) => group === "v4" || hexGroup.test(group))
    ? withV4
    : undefined;
};

/** The groups of an address with `::`. An IPv4 part may only end the address. */
const compressedGroups = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined =>
  !Arr.contains(left, "v4") && left.length + right.length <= 7 ? [...left, ...right] : undefined;

/** `inet_parse:ipv6strict_address/1` without scope identifiers. */
const parseIpv6Strict = (value: string): ReadonlyArray<string> | undefined => {
  const halves = Str.split(value, "::");
  const left = ipv6Groups(halves[0]);
  const right = halves.length === 2 ? ipv6Groups(halves[1] ?? "") : [];
  if (halves.length > 2 || left === undefined || right === undefined) {
    return undefined;
  }
  if (halves.length === 2) {
    return compressedGroups(left, right);
  }
  return left.length === 8 ? left : undefined;
};

/**
 * An IPv6 address with a scope id (`fe80::1%eth0`). Erlang accepts a scope
 * only after the last hex group, and only for `fe80::/16` and `ff02::/16`
 * with a zero second group.
 */
const parseScopedIpv6 = (value: string): boolean => {
  const [address, ...scope] = Str.split(value, "%");
  if (scope.length === 0) {
    return false;
  }
  const groups = parseIpv6Strict(address);
  if (groups === undefined || Arr.contains(groups, "v4")) {
    return false;
  }
  const expanded = expandIpv6(address);
  const first = Number.parseInt(expanded[0] ?? "", 16);
  return (first === 0xfe80 || first === 0xff02) && Number.parseInt(expanded[1] ?? "", 16) === 0;
};

/** The eight hex groups of a valid IPv6 address without an embedded IPv4 part. */
const expandIpv6 = (value: string): ReadonlyArray<string> => {
  const [left, right] = Str.split(value, "::");
  const leftGroups = left === "" ? [] : Str.split(left, ":");
  if (right === undefined) {
    return leftGroups;
  }
  const rightGroups = right === "" ? [] : Str.split(right, ":");
  return [
    ...leftGroups,
    ...Arr.replicate("0", 8 - leftGroups.length - rightGroups.length),
    ...rightGroups,
  ];
};

/** `URI.new/1` as an optional value: the URI, or `undefined` where `URI.new/1` gives an error. */
export const strictUri = (value: string): Uri | undefined => {
  const parsed = newUri(value);
  return parsed.ok ? parsed.uri : undefined;
};

/** `:inet.parse_address/1` succeeds for this string. */
export const isInetAddress = (value: string): boolean =>
  parseIpv4Lenient(value) !== undefined ||
  parseIpv6Strict(value) !== undefined ||
  parseScopedIpv6(value);

// ── URI.merge/2 and URI.to_string/1 ──────────────────────────────────────

// Unique markers for `:/` and `:+`. A string marker could equal a real segment.
const rootSegment: unique symbol = Symbol("root");
const joinSegment: unique symbol = Symbol("join");
type Segment = string | typeof rootSegment | typeof joinSegment;

/** `path_to_segments/1`: a leading `/` becomes the root marker. */
const pathToSegments = (path: string): Array<Segment> => {
  const segments: Array<Segment> = Str.split(path, "/");
  if (segments[0] === "") {
    segments[0] = rootSegment;
  }
  return segments;
};

/**
 * One clause of `remove_dot_segments/2` for `head` with `rest` segments after
 * it. It changes the accumulator and returns the number of input segments
 * that it consumed. The accumulator is in input order, so the top of the
 * Elixir list (its first element) is the last element here. `push` and `pop`
 * keep each step constant in time.
 */
const removeDotSegment = (
  head: Segment,
  next: Segment | undefined,
  rest: number,
  acc: Array<Segment>,
): number => {
  if (head === rootSegment) {
    acc.push(rootSegment);
  } else if (next === joinSegment) {
    return 2;
  } else if (head === ".") {
    if (rest === 0) {
      acc.push("");
    }
  } else if (head === "..") {
    removeParentSegment(rest, acc);
  } else {
    acc.push(head);
  }
  return 1;
};

/** The `..` clauses: the root stays, else the last segment goes. An empty accumulator keeps `..`. */
const removeParentSegment = (rest: number, acc: Array<Segment>): void => {
  if (acc.length === 1 && acc[0] === rootSegment) {
    return;
  }
  if (acc.length === 0) {
    acc.push("..");
    return;
  }
  acc.pop();
  if (rest === 0) {
    acc.push("");
  }
};

/** `remove_dot_segments/2`. The result is reversed, as in Elixir. */
const removeDotSegments = (input: ReadonlyArray<Segment>): Array<Segment> => {
  const acc: Array<Segment> = [];
  let index = 0;
  while (index < input.length) {
    index += removeDotSegment(input[index] ?? "", input[index + 1], input.length - index - 1, acc);
  }
  return acc.reverse();
};

/** `join_reversed_segments/1` (the argument is in reversed order). */
const joinReversedSegments = (reversed: ReadonlyArray<Segment>): string => {
  if (reversed.length === 1 && reversed[0] === rootSegment) {
    return "/";
  }
  const ordered = Arr.map([...reversed].reverse(), (segment, index) =>
    // `Enum.join/2` prints a marker atom as its name (`/` or `+`). A leading root is empty.
    typeof segment === "string"
      ? segment
      : segment === rootSegment
        ? index === 0
          ? ""
          : "/"
        : "+",
  );
  return Arr.join(ordered, "/");
};

const removeDotSegmentsFromPath = (path: string | undefined): string | undefined =>
  path === undefined ? undefined : joinReversedSegments(removeDotSegments(pathToSegments(path)));

const mergePaths = (basePath: string | undefined, relPath: string): string | undefined => {
  if (Str.startsWith(relPath, "/")) {
    return removeDotSegmentsFromPath(relPath);
  }
  // An empty base path merges as "/" (one step, no self-call).
  const baseSegments = pathToSegments(basePath === undefined || basePath === "" ? "/" : basePath);
  return joinReversedSegments(
    removeDotSegments([...baseSegments, joinSegment, ...pathToSegments(relPath)]),
  );
};

/**
 * `URI.merge/2` for two parsed URIs (RFC 3986 section 5.2). Elixir raises
 * `ArgumentError` when the base has no scheme. This function then returns
 * `undefined`.
 */
export const mergeUri = (base: Uri, rel: Uri): Uri | undefined => {
  if (base.scheme === undefined) {
    return undefined;
  }
  if (rel.scheme !== undefined) {
    return { ...rel, path: removeDotSegmentsFromPath(rel.path) };
  }
  if (rel.host !== undefined) {
    return { ...rel, scheme: base.scheme, path: removeDotSegmentsFromPath(rel.path) };
  }
  if (rel.path === undefined) {
    return { ...base, query: rel.query ?? base.query, fragment: rel.fragment };
  }
  if (base.host === undefined && base.path === undefined) {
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

/**
 * `URI.to_string/1`. Elixir raises `ArgumentError` when a URI with a host
 * has a relative path. This function then returns `undefined`. The port
 * stays out when it is the default port of the scheme. The deprecated
 * `authority` field is not modelled: a URI without a host has no authority.
 */
export const uriToString = (uri: Uri): string | undefined => {
  if (
    uri.host !== undefined &&
    uri.path !== undefined &&
    uri.path !== "" &&
    !Str.startsWith(uri.path, "/")
  ) {
    return undefined;
  }
  const port =
    uri.scheme !== undefined && defaultPort(uri.scheme) === uri.port ? undefined : uri.port;
  const authority =
    uri.host === undefined
      ? ""
      : `//${uri.userinfo === undefined ? "" : `${uri.userinfo}@`}${
          Str.includes(uri.host, ":") ? `[${uri.host}]` : uri.host
        }${port === undefined ? "" : `:${port}`}`;
  return `${uri.scheme === undefined ? "" : `${uri.scheme}:`}${authority}${uri.path ?? ""}${
    uri.query === undefined ? "" : `?${uri.query}`
  }${uri.fragment === undefined ? "" : `#${uri.fragment}`}`;
};
