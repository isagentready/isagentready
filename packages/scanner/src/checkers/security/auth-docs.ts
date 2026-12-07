/**
 * The `/auth.md` rules of checkpoint 5.14: `valid_auth_md?/1` and
 * `documented_api_key/2`.
 *
 * The body comes from the scanned site. Each pattern below either runs in
 * linear time as a regex (the comment says why) or is a linear scan that
 * gives the same matches as the Elixir regex.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcase, downcaseAscii, trim } from "../../elixir.ts";
import type { TextResult } from "../../fetcher.ts";
import { sameSite } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";
import { mergeUri, newUri, parseUri, uriToString } from "../../uri.ts";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `String.length(value) >= count` without segmenting the whole value. */
const hasAtLeastGraphemes = (value: string, count: number): boolean => {
  if (value.length < count) {
    return false;
  }
  let seen = 0;
  for (const _segment of segmenter.segment(value)) {
    seen += 1;
    if (seen >= count) {
      return true;
    }
  }
  return false;
};

/**
 * `valid_auth_md?/1`: a 200 text or Markdown response that starts with a
 * heading, has at least 80 characters, and names `auth.md` in its first line
 * or describes OAuth, an API key or a token.
 */
export const isValidAuthMd = (result: TextResult | undefined): boolean => {
  if (result === undefined || result.status !== 200) {
    return false;
  }
  const contentType = downcase(result.content_type);
  const trimmed = trim(result.body);
  const lower = downcase(trimmed);
  const firstLine = Option.match(Str.indexOf("\n")(trimmed), {
    onNone: () => trimmed,
    onSome: (newline) => Str.slice(trimmed, 0, newline),
  });
  return (
    (Str.includes(contentType, "text/plain") || Str.includes(contentType, "text/markdown")) &&
    Str.startsWith(trimmed, "#") &&
    hasAtLeastGraphemes(trimmed, 80) &&
    (Str.includes(downcase(firstLine), "auth.md") ||
      Str.includes(lower, "oauth") ||
      Str.includes(lower, "api key") ||
      Str.includes(lower, "token"))
  );
};

// `(?:\A|\n|[.!?]\s+)(?:create|generate|issue)\s+(?:(?:an?|your)\s+)?(?:scoped\s+)?api[ -]keys?\b`
// with the `i` flag. A start is the body start, a newline or one `.`, `!` or `?`, and the
// whitespace runs that a start scans end before the next start: linear.
const createKeyPattern = new RegExp(
  `(?:^|\\n|[.!?]${asciiSpace}+)(?:create|generate|issue)${asciiSpace}+(?:(?:an?|your)${asciiSpace}+)?(?:scoped${asciiSpace}+)?api[ -]keys?\\b`,
  "i",
);

// Literal alternatives between word boundaries: linear.
const consolePattern = /\b(?:self[ -]serve|dashboard|console|settings)\b/i;

/** A character of `[^)\s]` (ASCII whitespace, as PCRE without the `u` flag). */
const linkCharacter = /^[^)\t\n\v\f\r ]$/;
const wordCharacter = /^[A-Za-z0-9_]$/;
const scopeCharacter = /^[A-Za-z0-9:._*-]$/;
const letter = /^[A-Za-z]$/;

const matches = (pattern: RegExp, character: string | undefined): boolean =>
  character !== undefined && pattern.test(character);

const openBracket = /\[/g;
const closeBracket = /\]/g;
const scopeWord = /scope/g;

interface LinkTarget {
  readonly href: string;
  readonly end: number;
}

/**
 * For each index, the first index at or after it that is `)`, whitespace or
 * the end. Every `[^)\s]+` run of the link pattern ends there, so the scan
 * reads each character once, also when many targets share one run.
 */
const runStops = (body: string): Int32Array => {
  const stops = new Int32Array(body.length + 1).fill(body.length);
  for (let index = body.length - 1; index >= 0; index -= 1) {
    stops[index] = matches(linkCharacter, body[index]) ? (stops[index + 1] ?? body.length) : index;
  }
  return stops;
};

/** The `(target)` after the `]` at `close`: one or more characters up to the first `)` or whitespace. */
const linkTargetAfter = (
  body: string,
  stops: Int32Array,
  close: number,
): LinkTarget | undefined => {
  if (body[close + 1] !== "(") {
    return undefined;
  }
  const end = stops[close + 2] ?? body.length;
  return end > close + 2 && body[end] === ")"
    ? { href: Str.slice(body, close + 2, end), end }
    : undefined;
};

/**
 * The captures of `Regex.scan(~r/\[[^\]]+\]\(([^)\s]+)\)/, body)`, in order.
 *
 * A JavaScript regex takes quadratic time on many `[` without a `]`. In a
 * match, `[^\]]+` ends at the first `]` after the `[`, and `[^)\s]+` ends at
 * the first `)` or whitespace, so each start has one candidate. The scan
 * keeps the next `]` and the target after it, and `runStops` gives the end
 * of each target run, so each character is read a bounded number of times.
 */
export const markdownLinkTargets = (body: string): ReadonlyArray<string> => {
  const targets: Array<string> = [];
  const stops = runStops(body);
  let close = -1;
  let memo: { readonly close: number; readonly target: LinkTarget | undefined } = {
    close: -1,
    target: undefined,
  };
  let start = indexFrom(openBracket, body, 0);
  while (start !== -1) {
    if (close < start + 1) {
      close = indexFrom(closeBracket, body, start + 1);
    }
    if (close === -1) {
      return targets;
    }
    if (memo.close !== close) {
      memo = { close, target: linkTargetAfter(body, stops, close) };
    }
    // `[^\]]+` needs one character between the brackets.
    const target = close > start + 1 ? memo.target : undefined;
    if (target !== undefined) {
      targets.push(target.href);
    }
    start = indexFrom(openBracket, body, target === undefined ? start + 1 : target.end + 1);
  }
  return targets;
};

/** A link target of the docs is a same-site URL without user information. */
const isSameSiteLink = (href: string, baseUrl: string): boolean => {
  const parsed = newUri(href);
  if (!parsed.ok || parsed.uri.userinfo !== undefined) {
    return false;
  }
  const merged = mergeUri(parseUri(baseUrl), parsed.uri);
  const resolved = merged === undefined ? undefined : uriToString(merged);
  return resolved !== undefined && sameSite(baseUrl, resolved);
};

const isSurrogate = (unit: string): boolean => unit >= "\uD800" && unit <= "\uDFFF";

/** The UTF-8 bytes of one UTF-16 unit. A surrogate pair is 4 bytes, 2 per unit. */
const unitBytes = (unit: string): number => {
  if (unit < "\u0080") {
    return 1;
  }
  return unit < "\u0800" || isSurrogate(unit) ? 2 : 3;
};

/** The UTF-8 byte offset of each UTF-16 index, for the 500-byte window of the scope pattern. */
const byteOffsets = (value: string): Float64Array => {
  const offsets = new Float64Array(value.length + 1);
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    offsets[index] = bytes;
    bytes += unitBytes(value[index] ?? "");
  }
  offsets[value.length] = bytes;
  return offsets;
};

/** A backtick that starts `` `[a-z][a-z0-9:._*-]*` `` with the `i` flag. */
const isCodeSpanStart = (body: string, index: number): boolean => {
  if (body[index] !== "`" || !matches(letter, body[index + 1])) {
    return false;
  }
  let end = index + 2;
  while (matches(scopeCharacter, body[end])) {
    end += 1;
  }
  return body[end] === "`";
};

/** For each index, the first code span start at or after it, or -1. Each run is read once. */
const nextCodeSpans = (body: string): Int32Array => {
  const next = new Int32Array(body.length + 1).fill(-1);
  for (let index = body.length - 1; index >= 0; index -= 1) {
    next[index] = isCodeSpanStart(body, index) ? index : (next[index + 1] ?? -1);
  }
  return next;
};

/** The end of `\bscopes?\b` at a `scope` occurrence, or -1 when a word boundary is missing. */
const scopeWordEnd = (body: string, index: number): number => {
  if (matches(wordCharacter, body[index - 1])) {
    return -1;
  }
  const plural = body[index + 5] === "s" || body[index + 5] === "S";
  const end = plural ? index + 6 : index + 5;
  return matches(wordCharacter, body[end]) ? -1 : end;
};

/**
 * `Regex.match?(~r/\bscopes?\b[\s\S]{0,500}?`[a-z][a-z0-9:._*-]*`/i, body)`.
 *
 * `[\s\S]{0,500}` counts bytes, as PCRE without the `u` flag does. The scan
 * marks each backtick that starts a valid code span, then tests whether the
 * first such backtick after a `scope` word lies within 500 bytes.
 */
export const documentsScopes = (body: string): boolean => {
  const next = nextCodeSpans(body);
  const offsets = byteOffsets(body);
  // `downcaseAscii` keeps every index, as the `i` flag of PCRE folds ASCII only here.
  const lower = downcaseAscii(body);
  for (
    let index = indexFrom(scopeWord, lower, 0);
    index !== -1;
    index = indexFrom(scopeWord, lower, index + 1)
  ) {
    const end = scopeWordEnd(body, index);
    const tick = end === -1 ? -1 : (next[end] ?? -1);
    if (tick !== -1 && (offsets[tick] ?? 0) - (offsets[end] ?? 0) <= 500) {
      return true;
    }
  }
  return false;
};

export interface DocumentedApiKey {
  readonly complete: boolean;
  readonly self_serve: boolean;
  readonly scopes: boolean;
}

/** `documented_api_key/2`: self-serve API-key creation with a same-site link, and named scopes. */
export const documentedApiKey = (
  result: TextResult | undefined,
  baseUrl: string,
): DocumentedApiKey => {
  if (result === undefined) {
    return { complete: false, self_serve: false, scopes: false };
  }
  const body = result.body;
  const selfServe =
    createKeyPattern.test(body) &&
    consolePattern.test(body) &&
    Arr.some(markdownLinkTargets(body), (href) => isSameSiteLink(href, baseUrl));
  const scopes = documentsScopes(body);
  return {
    complete: isValidAuthMd(result) && sameSite(baseUrl, result.final_url) && selfServe && scopes,
    self_serve: selfServe,
    scopes,
  };
};
