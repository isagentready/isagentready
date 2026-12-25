/**
 * Port of `Isagentready.Scanning.Checkers.Helpers`: shared utilities for the
 * checkers.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { downcase, takeBytes, trim, trimString, trimTrailing } from "./elixir.ts";
import { elixirReasonWord, isFetchError } from "./fetch-errors.ts";
import { asciiSpace, unicodeSpace } from "./regex.ts";
import { elementBlocks, replaceBlocks, replaceTags } from "./text-scan.ts";
import { parseUri } from "./uri.ts";

/**
 * `Helpers.extract_domain/1`: the host without a `www.` prefix, or
 * `example.com` when the value has no host.
 */
export const extractDomain = (url: unknown): string => {
  if (typeof url !== "string") {
    return "example.com";
  }
  const host = parseUri(url).host;
  if (host === undefined) {
    return "example.com";
  }
  return Str.startsWith(host, "www.") ? Str.slice(host, 4) : host;
};

/**
 * `Helpers.extract_base_url/1`: the scheme, the host and a port that is not
 * the default of `https` (443) or of any other scheme (80).
 */
export const extractBaseUrl = (url: string): string => {
  const uri = parseUri(url);
  if (uri.scheme === undefined || uri.host === undefined) {
    return url;
  }
  const defaultPort = uri.scheme === "https" ? 443 : 80;
  const port = uri.port === undefined || uri.port === defaultPort ? "" : `:${uri.port}`;
  return `${uri.scheme}://${uri.host}${port}`;
};

/** `Helpers.html_document?/1`: the text body is an HTML document, such as an error page. */
export const isHtmlDocument = (body: string): boolean => {
  const trimmed = downcase(trim(body));
  return Str.startsWith(trimmed, "<!") || Str.startsWith(trimmed, "<html");
};

// ── robots.txt ────────────────────────────────────────────────────────────

export type RobotDirective = "allow" | "disallow";
export type RobotRule = readonly [RobotDirective, string];

/** The groups of a robots.txt body, keyed by the first spelling of each agent token. */
export interface RobotBlocks {
  readonly size: number;
  keys(): IterableIterator<string>;
  get(agent: string): ReadonlyArray<RobotRule> | undefined;
}

/**
 * How a methodology version reads robots.txt. `elixir` keeps the reading of
 * the older versions. `rfc9309` reads the lines, the groups and the longest
 * rule as RFC 9309 and the parser of Google do.
 */
export type RobotsReading = "elixir" | "rfc9309";

// RFC 9309 asks parsers to read at least 500 KiB. Google stops there too.
const robotsMaxBytes = 500 * 1024;

// The label part of `~r/^\s*([A-Za-z][A-Za-z-]*)[ \t]*:[ \t]*(.*?)\s*$/u`. The value is
// the rest without trailing whitespace; a regex for that part takes quadratic time.
const robotsLabelPattern = new RegExp(`^${unicodeSpace}*([A-Za-z][A-Za-z-]*)[ \\t]*:[ \\t]*`);

export type RobotsRecord =
  | { readonly kind: "record"; readonly label: string; readonly value: string }
  | { readonly kind: "empty" }
  | { readonly kind: "invalid" };

/** `Helpers.parse_robots_record/1`. */
export const parseRobotsRecord = (line: string): RobotsRecord => {
  const match = robotsLabelPattern.exec(line);
  // PCRE `.` does not match a newline, so a value with an inner newline does not match.
  const value = match === null ? undefined : trimTrailing(Str.slice(line, match[0].length));
  if (match !== null && value !== undefined && !Str.includes(value, "\n")) {
    return { kind: "record", label: downcase(match[1] ?? ""), value };
  }
  return trim(line) === "" ? { kind: "empty" } : { kind: "invalid" };
};

/** `Helpers.valid_product_token?/1`. */
export const isValidProductToken = (value: unknown): boolean =>
  value === "*" || (typeof value === "string" && /^[A-Za-z_-]+\n?$/.test(value));

/**
 * The agent of a `user-agent` line that is not a valid product token. Google
 * reads the token before the first other character: `GPTBot/1.0` names
 * `GPTBot`. A name without such a start, for example `360Spider`, stays whole:
 * the line still starts a group, so its rules belong to no other crawler.
 */
const lenientAgent = (value: string): string =>
  /^\*[ \t]/.test(value) ? "*" : (/^[A-Za-z_-]+/.exec(value)?.[0] ?? value);

/**
 * The agent that a `user-agent` line names, or `undefined` for a line without
 * effect. Under RFC 9309 a line without a name gives an empty text: it ends
 * the group before it, and its rules belong to no crawler.
 */
export const robotsLineAgent = (value: string, reading: RobotsReading): string | undefined => {
  if (isValidProductToken(value)) {
    return value;
  }
  return reading === "elixir" ? undefined : lenientAgent(value);
};

/**
 * The lines of a robots.txt body. RFC 9309 ends a line with CR, LF or CRLF.
 * Google ignores a byte order mark before the first line.
 */
export const robotsLines = (body: string, reading: RobotsReading): ReadonlyArray<string> =>
  reading === "elixir"
    ? Str.split(body, "\n")
    : Str.split(Str.replace(body, /^\uFEFF/, ""), /[\r\n]/);

interface RobotsGroup {
  readonly agents: ReadonlyArray<string>;
  readonly rules: ReadonlyArray<RobotRule>;
}

/** The parser state of `parse_robots_blocks/1`: closed groups and the open group. */
interface RobotsState {
  readonly groups: Array<RobotsGroup>;
  agents: Array<string>;
  rules: Array<RobotRule>;
  rulesStarted: boolean;
}

const closeGroup = (state: RobotsState): void => {
  if (state.agents.length > 0) {
    state.groups.push({ agents: state.agents, rules: state.rules });
  }
  state.agents = [];
  state.rules = [];
  state.rulesStarted = false;
};

/** `parse_robots_line/2`: a `user-agent` after rules starts a new group. */
const robotsLine = (state: RobotsState, line: string, reading: RobotsReading): void => {
  const record = parseRobotsRecord(Str.split(line, "#")[0]);
  if (record.kind !== "record") {
    return;
  }
  const agent = record.label === "user-agent" ? robotsLineAgent(record.value, reading) : undefined;
  if (agent !== undefined) {
    if (state.rulesStarted) {
      closeGroup(state);
    }
    if (agent !== "") {
      state.agents.push(agent);
    }
  } else if ((record.label === "allow" || record.label === "disallow") && state.agents.length > 0) {
    state.rules.push([record.label, record.value]);
    state.rulesStarted = true;
  }
};

/**
 * `robot_blocks_from_groups/1`: each agent token, in its first spelling, gets
 * the rules of every group that names it, in file order.
 */
const blocksFromGroups = (groups: ReadonlyArray<RobotsGroup>): RobotBlocks => {
  const keys = new Map<string, string>();
  const bySpelling = new Map<string, string>();
  const memberships = new Map<string, Array<number>>();
  Arr.forEach(groups, (group, index) => {
    for (const lowered of new Set(Arr.map(group.agents, downcase))) {
      const indexes = memberships.get(lowered);
      if (indexes === undefined) {
        memberships.set(lowered, [index]);
      } else {
        indexes.push(index);
      }
    }
    for (const agent of group.agents) {
      const lowered = downcase(agent);
      if (!keys.has(lowered)) {
        keys.set(lowered, agent);
        bySpelling.set(agent, lowered);
      }
    }
  });
  const merged = new Map<string, ReadonlyArray<RobotRule>>();
  return {
    get size(): number {
      return bySpelling.size;
    },
    keys: (): IterableIterator<string> => bySpelling.keys(),
    get: (agent: string): ReadonlyArray<RobotRule> | undefined => {
      const lowered = bySpelling.get(agent);
      if (lowered === undefined) {
        return undefined;
      }
      const cached = merged.get(lowered);
      if (cached !== undefined) {
        return cached;
      }
      const rules = Arr.flatMap(
        memberships.get(lowered) ?? [],
        (index) => groups[index]?.rules ?? [],
      );
      merged.set(lowered, rules);
      return rules;
    },
  };
};

/**
 * `Helpers.parse_robots_blocks/1`. Agent tokens match case-insensitively. The
 * first spelling becomes the key, and each group of that token adds its rules
 * in file order. Only the first 500 KiB of the body counts.
 */
export const parseRobotsBlocks = (body: string, reading: RobotsReading = "elixir"): RobotBlocks => {
  const state: RobotsState = { groups: [], agents: [], rules: [], rulesStarted: false };
  for (const line of robotsLines(takeBytes(body, robotsMaxBytes), reading)) {
    robotsLine(state, line, reading);
  }
  closeGroup(state);
  return blocksFromGroups(state.groups);
};

/** `Helpers.robot_match_target/1`: the path and query of a URL. */
export const robotMatchTarget = (url: string): string => {
  const uri = parseUri(url);
  const path = uri.path ?? "/";
  return uri.query === undefined ? path : `${path}?${uri.query}`;
};

/** The longest path and the longest pattern that the matcher reads. */
export const maxRobotMatchOctets = 2048;

type PatternToken = string | typeof wildcard;
const wildcard: unique symbol = Symbol("wildcard");

const utf8Encoder = new TextEncoder();
const hasPercentOrNonAscii = /[%\u0080-\uffff]/;
const hasWildcardPercentOrNonAscii = /[%*\u0080-\uffff]/;

const utf8Bytes = (value: string): Uint8Array => utf8Encoder.encode(value);

const isHexByte = (byte: number | undefined): boolean =>
  byte !== undefined &&
  ((byte >= 0x30 && byte <= 0x39) ||
    (byte >= 0x41 && byte <= 0x46) ||
    (byte >= 0x61 && byte <= 0x66));

const isUnreservedOctet = (octet: number): boolean =>
  /^[A-Za-z0-9\-._~]$/.test(String.fromCharCode(octet));

/** The percent-encoded form of one octet. */
export const percentToken = (octet: number): string =>
  `%${octet < 16 ? "0" : ""}${Str.toUpperCase(octet.toString(16))}`;

/**
 * The token at `index` of `normalize_octets/2` and the number of bytes it
 * reads. A valid `%XY` gives the decoded unreserved character or the
 * uppercase escape. A `%` without two hex digits gives `%25`.
 */
const octetToken = (bytes: Uint8Array, index: number): readonly [string, number] => {
  const byte = bytes[index] ?? 0;
  if (byte === 0x25) {
    return percentEscapeToken(bytes, index);
  }
  return [byte >= 0x80 ? percentToken(byte) : String.fromCharCode(byte), 1];
};

/** The token of a `%` at `index`: a decoded escape when two hex digits follow, else `%25`. */
const percentEscapeToken = (bytes: Uint8Array, index: number): readonly [string, number] => {
  const high = bytes[index + 1];
  const low = bytes[index + 2];
  if (index + 2 >= bytes.length || !isHexByte(high) || !isHexByte(low)) {
    return ["%25", 1];
  }
  const octet = Number.parseInt(String.fromCharCode(high ?? 0, low ?? 0), 16);
  return [isUnreservedOctet(octet) ? String.fromCharCode(octet) : percentToken(octet), 3];
};

/** `normalize_octets/1`: one token per octet, percent-encoding normalized. */
const normalizeOctets = (value: string): Array<string> => {
  const tokens: Array<string> = [];
  if (!hasPercentOrNonAscii.test(value)) {
    for (let index = 0; index < value.length; index += 1) {
      tokens.push(value[index] ?? "");
    }
    return tokens;
  }
  const bytes = utf8Bytes(value);
  let index = 0;
  while (index < bytes.length) {
    const [token, length] = octetToken(bytes, index);
    tokens.push(token);
    index += length;
  }
  return tokens;
};

const terminalAnchor = (pattern: string): { readonly body: string; readonly anchored: boolean } =>
  Str.endsWith(pattern, "$")
    ? { body: Str.slice(pattern, 0, -1), anchored: true }
    : { body: pattern, anchored: false };

const patternTokens = (pattern: string): Array<PatternToken> => {
  const tokens: Array<PatternToken> = [];
  Arr.forEach(Str.split(pattern, "*"), (part, index) => {
    if (index > 0 && tokens[tokens.length - 1] !== wildcard) {
      tokens.push(wildcard);
    }
    for (const token of normalizeOctets(part)) {
      tokens.push(token);
    }
  });
  return tokens;
};

/**
 * One row of the match table: `previous[j]` says that the pattern tokens
 * before `token` match the first `j` path tokens. A wildcard matches zero or
 * more path tokens. Another token matches one equal path token.
 */
const nextRow = (
  token: PatternToken,
  path: ReadonlyArray<string>,
  previous: Uint8Array,
  current: Uint8Array,
): void => {
  current[0] = token === wildcard ? (previous[0] ?? 0) : 0;
  for (let j = 1; j < current.length; j += 1) {
    const matched =
      token === wildcard
        ? previous[j] === 1 || current[j - 1] === 1
        : previous[j - 1] === 1 && token === path[j - 1];
    current[j] = matched ? 1 : 0;
  }
};

const literalTokensMatch = (
  pattern: ReadonlyArray<PatternToken>,
  path: ReadonlyArray<string>,
  anchored: boolean,
): boolean => {
  if (anchored ? pattern.length !== path.length : pattern.length > path.length) {
    return false;
  }
  for (let index = 0; index < pattern.length; index += 1) {
    if (pattern[index] !== path[index]) {
      return false;
    }
  }
  return true;
};

/**
 * Matches the pattern tokens against a prefix of the path, or against the
 * whole path when `anchored`. Patterns without wildcards match directly;
 * wildcard patterns use a two-row dynamic program in linear memory.
 */
const globMatch = (
  pattern: ReadonlyArray<PatternToken>,
  path: ReadonlyArray<string>,
  anchored: boolean,
): boolean => {
  if (!Arr.some(pattern, (token) => token === wildcard)) {
    return literalTokensMatch(pattern, path, anchored);
  }
  let previous = new Uint8Array(path.length + 1);
  let current = new Uint8Array(path.length + 1);
  previous[0] = 1;
  for (const token of pattern) {
    nextRow(token, path, previous, current);
    [previous, current] = [current, previous];
  }
  return anchored ? previous[path.length] === 1 : previous.includes(1);
};

/**
 * The length of a pattern that decides between two matching rules. `elixir`
 * counts the literal octets. RFC 9309 takes the rule with the most octets, so
 * `*`, `$` and each character of an escape count too, as Google does.
 */
const patternLength = (
  pattern: string,
  tokens: ReadonlyArray<PatternToken>,
  reading: RobotsReading,
): number => {
  if (reading === "elixir") {
    return Arr.filter(tokens, (token) => token !== wildcard).length;
  }
  const literal = Arr.reduce(
    tokens,
    0,
    (total, token) => total + (token === wildcard ? 0 : token.length),
  );
  const wildcards = Str.split(pattern, "*").length - 1;
  return literal + wildcards + (Str.endsWith(pattern, "$") ? 1 : 0);
};

const matchPlainAsciiPath = (
  body: string,
  anchored: boolean,
  path: string,
  reading: RobotsReading,
): number | undefined => {
  if (body.length > maxRobotMatchOctets || path.length > maxRobotMatchOctets) {
    return undefined;
  }
  const matched = anchored ? path === body : Str.startsWith(body)(path);
  const anchorLength = reading === "rfc9309" && anchored ? 1 : 0;
  return matched ? body.length + anchorLength : undefined;
};

const matchRobotPath = (
  pattern: string,
  path: string,
  pathIsPlainAscii: boolean,
  getPathTokens: () => ReadonlyArray<string>,
  reading: RobotsReading,
): number | undefined => {
  if (pattern === "") {
    return undefined;
  }
  const { body, anchored } = terminalAnchor(pattern);
  if (pathIsPlainAscii && !hasWildcardPercentOrNonAscii.test(body)) {
    return matchPlainAsciiPath(body, anchored, path, reading);
  }
  const tokens = patternTokens(body);
  const pathTokens = getPathTokens();
  if (tokens.length > maxRobotMatchOctets || pathTokens.length > maxRobotMatchOctets) {
    return undefined;
  }
  return globMatch(tokens, pathTokens, anchored)
    ? patternLength(pattern, tokens, reading)
    : undefined;
};

/**
 * `Helpers.robot_path_match/2`: matches an RFC 9309 path pattern. Returns the
 * length of the pattern under the reading (its specificity), or `undefined`.
 */
export const robotPathMatch = (
  pattern: string,
  path: string,
  reading: RobotsReading = "elixir",
): number | undefined => {
  const pathIsPlainAscii = !hasPercentOrNonAscii.test(path);
  let cachedPathTokens: ReadonlyArray<string> | undefined;
  const getPathTokens = (): ReadonlyArray<string> => {
    cachedPathTokens ??= normalizeOctets(path);
    return cachedPathTokens;
  };
  return matchRobotPath(pattern, path, pathIsPlainAscii, getPathTokens, reading);
};

/**
 * `Helpers.effective_robot_rule/2`: the RFC 9309 decision for a path and the
 * pattern that decided it. The longest match wins; on a tie, allow wins. The
 * pattern is `null` when no rule matches (implicit allow).
 */
export const effectiveRobotRule = (
  rules: ReadonlyArray<RobotRule>,
  path: string,
  reading: RobotsReading = "elixir",
): readonly [RobotDirective, string | null] => {
  const pathIsPlainAscii = !hasPercentOrNonAscii.test(path);
  if (pathIsPlainAscii && path.length > maxRobotMatchOctets) {
    return ["allow", null];
  }
  let cachedPathTokens: ReadonlyArray<string> | undefined;
  const getPathTokens = (): ReadonlyArray<string> => {
    cachedPathTokens ??= normalizeOctets(path);
    return cachedPathTokens;
  };
  let best: readonly [RobotDirective, string | null, number] = ["allow", null, 0];
  let bestKey: readonly [number, number] | undefined;
  for (const [directive, pattern] of rules) {
    const specificity = matchRobotPath(pattern, path, pathIsPlainAscii, getPathTokens, reading);
    if (specificity === undefined) {
      continue;
    }
    const key: readonly [number, number] = [specificity, directive === "allow" ? 1 : 0];
    if (
      bestKey === undefined ||
      key[0] > bestKey[0] ||
      (key[0] === bestKey[0] && key[1] > bestKey[1])
    ) {
      best = [directive, pattern, specificity];
      bestKey = key;
    }
  }
  return [best[0], best[1]];
};

/** `Helpers.effective_robot_access/2`. */
export const effectiveRobotAccess = (
  rules: ReadonlyArray<RobotRule>,
  path: string,
  reading: RobotsReading = "elixir",
): RobotDirective => effectiveRobotRule(rules, path, reading)[0];

/**
 * `Helpers.robot_group_for_agent/2`: an exact group wins, then a
 * case-insensitive match, then the `*` group.
 */
export const robotGroupForAgent = (
  blocks: RobotBlocks,
  agent: string,
): readonly [string | null, ReadonlyArray<RobotRule>] => {
  const exact = blocks.get(agent);
  if (exact !== undefined) {
    return [agent, exact];
  }
  const lowered = downcase(agent);
  // Elixir walks `Map.keys/1`, which is sorted for a map of up to 32 keys.
  const key = Option.getOrUndefined(
    Arr.findFirst([...blocks.keys()].sort(), (candidate) => downcase(candidate) === lowered),
  );
  if (key !== undefined) {
    return [key, blocks.get(key) ?? []];
  }
  const any = blocks.get("*");
  return any === undefined ? [null, []] : ["*", any];
};

const patternIdentity = (
  pattern: string,
): { readonly tokens: ReadonlyArray<PatternToken>; readonly anchored: boolean } => {
  const { body, anchored } = terminalAnchor(pattern);
  const tokens = patternTokens(body);
  if (tokens.length === 1 && tokens[0] === wildcard) {
    return { tokens, anchored: false };
  }
  if (tokens[tokens.length - 1] === wildcard) {
    return { tokens: tokens.slice(0, -1), anchored: false };
  }
  return { tokens, anchored };
};

/**
 * The tokens as one text. A normalized token has a `%` only before two hex
 * digits, so `%*` differs from each other sequence of tokens.
 */
const tokensKey = (tokens: ReadonlyArray<PatternToken>): string =>
  Arr.join(
    Arr.map(tokens, (token) => (token === wildcard ? "%*" : token)),
    "",
  );

/** The longest allow rules with the same tokens: open at the end, and anchored with `$`. */
interface AllowLengths {
  open: number;
  anchored: number;
}

/**
 * `Helpers.effective_disallow_pattern?/2` for many patterns of one group: no
 * allow rule neutralizes the disallow pattern. The allow rules go into a map
 * first, so the time is linear in the size of the group. Under RFC 9309 a
 * shorter allow rule does not neutralize a longer disallow pattern.
 */
export const effectiveDisallowTest = (
  rules: ReadonlyArray<RobotRule>,
  reading: RobotsReading = "elixir",
): ((pattern: string) => boolean) => {
  const lengthOf = (pattern: string, tokens: ReadonlyArray<PatternToken>): number =>
    reading === "elixir" ? 0 : patternLength(pattern, tokens, reading);
  const allows = new Map<string, AllowLengths>();
  for (const [directive, pattern] of rules) {
    if (directive === "allow") {
      const { tokens, anchored } = patternIdentity(pattern);
      const key = tokensKey(tokens);
      const lengths = allows.get(key) ?? { open: -1, anchored: -1 };
      const end = anchored ? "anchored" : "open";
      lengths[end] = Math.max(lengths[end], lengthOf(pattern, tokens));
      allows.set(key, lengths);
    }
  }
  return (pattern) => {
    if (pattern === "") {
      return false;
    }
    const { tokens, anchored } = patternIdentity(pattern);
    const lengths = allows.get(tokensKey(tokens)) ?? { open: -1, anchored: -1 };
    const allowed = anchored ? Math.max(lengths.open, lengths.anchored) : lengths.open;
    return allowed < lengthOf(pattern, tokens);
  };
};

/** `Helpers.effective_disallow_pattern?/2`: no allow rule neutralizes the disallow pattern. */
export const isEffectiveDisallowPattern = (
  rules: ReadonlyArray<RobotRule>,
  pattern: string,
): boolean => effectiveDisallowTest(rules)(pattern);

// ── Text ──────────────────────────────────────────────────────────────────

const spacePattern = new RegExp(`${asciiSpace}+`, "g");

/**
 * `Helpers.visible_text/1`: the visible text of an HTML document, with
 * scripts, styles and tags removed and whitespace collapsed.
 */
export const visibleText = (html: unknown): string => {
  if (typeof html !== "string") {
    return "";
  }
  const withoutScripts = replaceBlocks(html, elementBlocks(html, "script"), " ");
  const withoutStyles = replaceBlocks(withoutScripts, elementBlocks(withoutScripts, "style"), " ");
  return trim(Str.replace(replaceTags(withoutStyles, " "), spacePattern, " "));
};

// ── Parallel probes ───────────────────────────────────────────────────────

/** One result of `runParallel`: `{:ok, value}` or `:failed`. */
export type ParallelResult<A> =
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "Failed" };

/**
 * `Helpers.run_parallel/2`: runs the probes at the same time and returns one
 * result per probe, in order. A probe that dies or runs past `timeout` gives
 * `Failed` (`:failed`), so one broken probe never stops the others or the
 * checker. Interruption of the caller interrupts the probes.
 *
 * A probe cannot fail. In Elixir a function that returns `{:error, reason}`
 * gives `{:ok, {:error, reason}}`, and only a raise, an exit or a timeout
 * gives `:failed`. Wrap a fetch in `Effect.result`: its failure is then the
 * `value` of an `Ok` result, and the checker sees the reason.
 *
 * Elixir starts every probe at once. The default concurrency is therefore
 * unbounded, so the shared deadline gives the same results. Pass a limit only
 * where the Elixir code also limits the work.
 */
export const runParallel = <A, R>(
  probes: ReadonlyArray<Effect.Effect<A, never, R>>,
  timeout: Duration.Input,
  options: { readonly concurrency?: number | "unbounded" } = {},
): Effect.Effect<ReadonlyArray<ParallelResult<A>>, never, R> =>
  Effect.forEach(
    probes,
    (probe) =>
      probe.pipe(
        Effect.timeoutOption(timeout),
        Effect.exit,
        Effect.map((exit): ParallelResult<A> => {
          if (Exit.isSuccess(exit) && exit.value._tag === "Some") {
            return { _tag: "Ok", value: exit.value.value };
          }
          return { _tag: "Failed" };
        }),
      ),
    { concurrency: options.concurrency ?? "unbounded" },
  );

// ── Reason codes ──────────────────────────────────────────────────────────

const reasonWordOfText = (reason: string): string => {
  const words = Arr.join(
    Arr.filter(
      Str.split(trimString(Str.replace(downcase(reason), /[^a-z0-9]+/g, "_"), "_"), "_"),
      (word) => word !== "" && !/^[0-9]+$/.test(word),
    ).slice(0, 6),
    "_",
  );
  return words === "" ? "unknown" : words;
};

/**
 * An Elixir reason term for `reasonSlug`: a string stands for an atom or a
 * binary (both give their words), an array for a tuple (its first element),
 * and a fetch error for its Elixir term.
 */
export type ReasonTerm =
  | string
  | boolean
  | null
  | undefined
  | number
  | ReadonlyArray<unknown>
  | object;

const reasonWord = (reason: unknown): string => {
  if (typeof reason === "string") {
    return reasonWordOfText(reason);
  }
  if (typeof reason === "boolean") {
    return reasonWordOfText(String(reason));
  }
  if (Arr.isArray(reason)) {
    return reason.length > 0 ? reasonWord(reason[0]) : "unknown";
  }
  if (isFetchError(reason)) {
    const word = elixirReasonWord(reason);
    return word === undefined ? "unknown" : reasonWordOfText(word);
  }
  return "unknown";
};

/**
 * `Helpers.reason_slug/2`: a snake_case reason code from a prefix and an
 * internal reason. An atom or a tagged tuple gives its tag. A string gives
 * its words. Other terms give `unknown`.
 */
export const reasonSlug = (prefix: string, reason: ReasonTerm): string =>
  `${prefix}_${reasonWord(reason)}`;
