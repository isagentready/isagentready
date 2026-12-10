/**
 * Linear scans for the body patterns of the extended protocol modules.
 *
 * The Elixir modules run these PCRE patterns on page bodies and on llms.txt:
 *
 * - `<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']` (AgentCheckout),
 * - `\bhref\s*=\s*["']([^"']+)["']` (SdkCli; the port reads only an attribute named
 *   exactly `href`, see `scanHrefValues`),
 * - `<form[^>]+action=["'][^"']*\/cart` and `/checkout` (Commerce),
 * - `\[([^\]]+)\]\([^)\s]+\)` and ```` ```[^\n]*\n(.*?)```|`([^`\n]+)` ```` (SdkCli).
 *
 * A backtracking engine takes quadratic time on some inputs, for example on
 * many `<a` without a `>` or on a long line of backticks. A JavaScript regex
 * cannot be stopped, so these functions give the same matches in linear
 * time. Each function states the PCRE semantics that it reproduces. `\s` is
 * ASCII whitespace and the `i` flag folds ASCII only, as PCRE without the
 * `u` flag.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcaseAscii } from "../../elixir.ts";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";

/**
 * Wraps a forward search. A query at or after the last start that does not
 * pass the last result gives the last result again, so increasing queries
 * scan each character a bounded number of times.
 */
const forwardSearch = (search: (from: number) => number): ((from: number) => number) => {
  let lastFrom = -1;
  let lastResult = -1;
  return (from) => {
    if (lastFrom >= 0 && from >= lastFrom && (lastResult === -1 || from <= lastResult)) {
      return lastResult;
    }
    lastFrom = from;
    lastResult = search(from);
    return lastResult;
  };
};

/** The index of `literal` at or after `from`, or -1. */
const literalFrom = (input: string, literal: string, from: number): number => {
  const found = Str.indexOf(input, literal, from);
  return Option.isSome(found) ? found.value : -1;
};

const literalSearch = (input: string, literal: string): ((from: number) => number) =>
  forwardSearch((from) => literalFrom(input, literal, from));

const patternSearch = (input: string, pattern: RegExp): ((from: number) => number) =>
  forwardSearch((from) => indexFrom(pattern, input, from));

const isAsciiSpace = (character: string | undefined): boolean =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\v" ||
  character === "\f" ||
  character === "\r";

const isWordCharacter = (character: string | undefined): boolean =>
  character !== undefined && /^[A-Za-z0-9_]$/.test(character);

const skipSpaces = (input: string, from: number): number => {
  let index = from;
  while (isAsciiSpace(input[index])) {
    index += 1;
  }
  return index;
};

/** One match: its start, the index after it, and the first capture. */
export interface ScanMatch {
  readonly start: number;
  readonly end: number;
  readonly capture: string;
}

// ── href attributes ──────────────────────────────────────────────────────

/**
 * The matches of `href\s*=\s*["']([^"']+)["']` (case-insensitive) that start
 * at a word boundary, by start position. `[^"']+` stops at the first quote
 * of either kind, so each start has at most one match.
 */
const hrefMatches = (input: string): ReadonlyArray<ScanMatch> => {
  const lower = downcaseAscii(input);
  const nextQuote = patternSearch(input, /["']/g);
  const matches: Array<ScanMatch> = [];
  for (
    let start = literalFrom(lower, "href", 0);
    start !== -1;
    start = literalFrom(lower, "href", start + 1)
  ) {
    if (isWordCharacter(input[start - 1])) {
      continue;
    }
    const equals = skipSpaces(input, start + 4);
    if (input[equals] !== "=") {
      continue;
    }
    const quote = skipSpaces(input, equals + 1);
    if (input[quote] !== '"' && input[quote] !== "'") {
      continue;
    }
    const close = nextQuote(quote + 1);
    if (close > quote + 1) {
      matches.push({ start, end: close + 1, capture: Str.slice(input, quote + 1, close) });
    }
  }
  return matches;
};

/** The start of an attribute name: the start of the input, or after white space, a slash or a quote. */
const isNameStart = (input: string, index: number): boolean => {
  const before = input[index - 1];
  return (
    before === undefined ||
    isAsciiSpace(before) ||
    before === "/" ||
    before === '"' ||
    before === "'"
  );
};

/**
 * An attribute named exactly `href` or `xlink:href` (the SVG link). A name
 * such as `data-href` or `:href` holds no link that a reader can follow.
 */
const isHrefAttribute = (input: string, match: ScanMatch): boolean => {
  const prefix = match.start - "xlink:".length;
  return (
    isNameStart(input, match.start) ||
    (prefix >= 0 &&
      downcaseAscii(Str.slice(input, prefix, match.start)) === "xlink:" &&
      isNameStart(input, prefix))
  );
};

/**
 * `Regex.scan(~r/\bhref\s*=\s*["']([^"']+)["']/i, html, capture: :all_but_first)`,
 * flattened, but only the values of an attribute named `href` or `xlink:href`. A
 * match of another name, such as `data-href`, still takes its text, so an
 * `href=` inside its value never counts.
 */
export const scanHrefValues = (input: string): ReadonlyArray<string> => {
  const values: Array<string> = [];
  let end = 0;
  for (const match of hrefMatches(input)) {
    if (match.start >= end) {
      if (isHrefAttribute(input, match)) {
        values.push(match.capture);
      }
      end = match.end;
    }
  }
  return values;
};

/** The last match that starts before `limit`, by binary search on the sorted starts. */
const lastBefore = (matches: ReadonlyArray<ScanMatch>, limit: number): ScanMatch | undefined => {
  let low = 0;
  let high = matches.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((matches[middle]?.start ?? Infinity) < limit) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return matches[low - 1];
};

/**
 * The matches of `OPEN[^>]{gap,}ATTRIBUTE` where ATTRIBUTE matches at a
 * fixed set of positions, as in a global PCRE scan.
 *
 * The greedy `[^>]*` takes the last attribute match before the next `>`.
 * Whether an attribute matches at a position does not depend on the open
 * tag, so one binary search per open tag finds it.
 */
const scanOpenTags = (
  input: string,
  open: RegExp,
  gap: number,
  attributes: ReadonlyArray<ScanMatch>,
): ReadonlyArray<ScanMatch> => {
  const nextGreater = literalSearch(input, ">");
  const matches: Array<ScanMatch> = [];
  let end = 0;
  open.lastIndex = 0;
  for (let found = open.exec(input); found !== null; found = open.exec(input)) {
    const start = found.index;
    const after = start + found[0].length;
    if (start < end) {
      continue;
    }
    const greater = nextGreater(after);
    const attribute = lastBefore(attributes, greater === -1 ? input.length : greater);
    if (attribute !== undefined && attribute.start >= after + gap) {
      matches.push({ start, end: attribute.end, capture: attribute.capture });
      end = attribute.end;
      open.lastIndex = Math.max(open.lastIndex, end);
    }
  }
  return matches;
};

/**
 * `Regex.scan(~r/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i, html, capture: :all_but_first)`,
 * flattened.
 */
export const scanAnchorHrefValues = (input: string): ReadonlyArray<string> =>
  Arr.map(scanOpenTags(input, /<a\b/gi, 0, hrefMatches(input)), (match) => match.capture);

// ── form actions ─────────────────────────────────────────────────────────

const formOpen = /<form/gi;
const actionOpen = /action=["']/gi;
const quoteCharacter = /["']/g;

/**
 * `Regex.match?(~r/<form[^>]+action=["'][^"']*\/PATH/i, html)` for a
 * lowercase ASCII `path` such as `cart`, in linear time.
 *
 * The first `<form` of a text without `>` covers each later `<form` of the
 * same text, so the scan tests one `<form` per `>`. An `action=` with its
 * quote must start at least one character after `<form`, before the `>`.
 * Then `[^"']*` reads to the next quote, and the path must start in that
 * part. Each quote ends the part of one `action=` only, so each character is
 * read a fixed number of times.
 */
export const hasFormActionPath = (input: string, path: string): boolean => {
  // PCRE without the `u` flag folds ASCII letters only. A JavaScript regex without `u` does too.
  const target = new RegExp(`/${path}`, "i");
  let from = 0;
  for (
    let start = indexFrom(formOpen, input, from);
    start !== -1;
    start = indexFrom(formOpen, input, from)
  ) {
    const greater = literalFrom(input, ">", start + 5);
    const end = greater === -1 ? input.length : greater;
    // Search the open tag only, so a tag without `action=` does not read the rest of the page.
    const tagStart = start + 6;
    const tag = Str.slice(input, tagStart, end);
    for (
      let offset = indexFrom(actionOpen, tag, 0);
      offset !== -1;
      offset = indexFrom(actionOpen, tag, offset + 1)
    ) {
      const valueStart = tagStart + offset + 8;
      const quote = indexFrom(quoteCharacter, input, valueStart);
      if (target.test(Str.slice(input, valueStart, quote === -1 ? input.length : quote))) {
        return true;
      }
    }
    if (greater === -1) {
      return false;
    }
    from = greater + 1;
  }
  return false;
};

// ── Markdown in llms.txt ─────────────────────────────────────────────────

const linkTargetEnd = new RegExp(`[)]|${asciiSpace}`, "g");

/**
 * `Regex.scan(~r/\[([^\]]+)\]\([^)\s]+\)/, text, capture: :all_but_first)`,
 * flattened: the link texts of Markdown links.
 */
export const scanMarkdownLinkTexts = (input: string): ReadonlyArray<string> => {
  const nextClose = literalSearch(input, "]");
  const nextTargetEnd = patternSearch(input, linkTargetEnd);
  const texts: Array<string> = [];
  let index = literalFrom(input, "[", 0);
  while (index !== -1) {
    const close = nextClose(index + 1);
    if (close === -1) {
      break;
    }
    const targetEnd = close > index + 1 && input[close + 1] === "(" ? nextTargetEnd(close + 2) : -1;
    if (targetEnd > close + 2 && input[targetEnd] === ")") {
      texts.push(Str.slice(input, index + 1, close));
      index = literalFrom(input, "[", targetEnd + 1);
    } else {
      index = literalFrom(input, "[", index + 1);
    }
  }
  return texts;
};

/**
 * `Regex.scan(~r/```[^\n]*\n(.*?)```|`([^`\n]+)`/s, text, capture: :all_but_first)`,
 * flattened. A fenced block gives its content. An inline span gives `""`
 * and its content, because PCRE reports the unset first group as empty.
 */
export const scanMarkdownCode = (input: string): ReadonlyArray<string> => {
  const nextNewline = literalSearch(input, "\n");
  const nextFence = literalSearch(input, "```");
  const nextInlineEnd = patternSearch(input, /[`\n]/g);
  const captures: Array<string> = [];
  let index = literalFrom(input, "`", 0);
  while (index !== -1) {
    const newline = Str.slice(input, index, index + 3) === "```" ? nextNewline(index + 3) : -1;
    const fence = newline === -1 ? -1 : nextFence(newline + 1);
    if (fence !== -1) {
      captures.push(Str.slice(input, newline + 1, fence));
      index = literalFrom(input, "`", fence + 3);
      continue;
    }
    const inlineEnd = nextInlineEnd(index + 1);
    if (inlineEnd > index + 1 && input[inlineEnd] === "`") {
      captures.push("", Str.slice(input, index + 1, inlineEnd));
      index = literalFrom(input, "`", inlineEnd + 1);
    } else {
      index = literalFrom(input, "`", index + 1);
    }
  }
  return captures;
};
