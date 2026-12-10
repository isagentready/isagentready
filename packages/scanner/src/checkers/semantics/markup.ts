/**
 * Linear scans of the raw page for the regex checks of `SemanticsChecker`.
 *
 * Several Elixir checks run a regex on the whole page. A pattern such as
 * `<a\s[^>]*href\s*=` backtracks over each tag, and a JavaScript regex
 * cannot be stopped while it runs. These functions give the same matches as
 * the Elixir patterns (leftmost first, without overlap, with the `i` and `s`
 * flags), but each one reads every character a constant number of times.
 *
 * The method is the same in each scan. A pattern that starts with `<name` and
 * continues with `[^>]*` ends its open tag at the first `>`. When the inner
 * part does not match in that region, no other start in the same region can
 * match, because its region is a part of the first one. The scan then moves
 * to the next `>`. Searches for inner parts only move forward (see `finder`).
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";

const ws = asciiSpace;

/** One match: the start index and the index after the end. */
export interface Span {
  readonly index: number;
  readonly end: number;
}

/**
 * A search for the first match of a global pattern at or after a position.
 * When the position grows, the search reuses the last result, because no
 * match starts between the last position and the last match. The sum of all
 * searches with growing positions is then one pass over the text.
 */
export const finder = (pattern: RegExp, text: string): ((from: number) => Span | undefined) => {
  let cachedFrom = -1;
  let cached: Span | undefined;
  return (from) => {
    if (cachedFrom !== -1 && from >= cachedFrom && (cached === undefined || cached.index >= from)) {
      return cached;
    }
    pattern.lastIndex = from;
    const match = pattern.exec(text);
    cachedFrom = from;
    cached =
      match === null ? undefined : { index: match.index, end: match.index + match[0].length };
    return cached;
  };
};

/** The page with cached forward lookups for the next `>` and the next quote. */
export interface Markup {
  readonly html: string;
  /** The first `>` at or after `from`, or -1. */
  readonly nextGreater: (from: number) => number;
  /** The first `"` or `'` at or after `from`, or -1. */
  readonly nextQuote: (from: number) => number;
}

const quotePattern = /["']/g;

const buildDirectTable = (limit: number, findFrom: (start: number) => number): Int32Array => {
  const table = new Int32Array(limit);
  let from = 0;
  while (from < limit) {
    const found = findFrom(from);
    if (found === -1 || found >= limit) {
      table.fill(-1, from);
      break;
    }
    table.fill(found, from, found + 1);
    from = found + 1;
  }
  return table;
};

interface SearchState {
  cachedFrom: number;
  cachedIndex: number;
  noMatchFrom: number;
  table: Int32Array | undefined;
}

const lookupForward = (
  state: SearchState,
  start: number,
  findFrom: (start: number) => number,
): number => {
  if (state.cachedFrom !== -1 && state.cachedIndex >= start) {
    return state.cachedIndex;
  }
  const found = findFrom(start);
  state.cachedFrom = start;
  if (found === -1) {
    state.noMatchFrom = Math.min(state.noMatchFrom, start);
    state.cachedIndex = -1;
    return -1;
  }
  state.cachedIndex = found;
  return found;
};

/**
 * Memoizes forward scans while queries stay monotonic. On the first backward
 * lookup, builds a direct lookup table once up to `noMatchFrom` so every later
 * lookup runs in O(1) while forward-only scans allocate no table.
 */
const cachedSearch = (
  length: number,
  findFrom: (start: number) => number,
): ((from: number) => number) => {
  const state: SearchState = {
    cachedFrom: -1,
    cachedIndex: -1,
    noMatchFrom: length,
    table: undefined,
  };
  return (from) => {
    const start = Math.max(from, 0);
    if (start >= state.noMatchFrom) {
      return -1;
    }
    if (state.table === undefined && state.cachedFrom !== -1 && start < state.cachedFrom) {
      state.table = buildDirectTable(state.noMatchFrom, findFrom);
    }
    return state.table !== undefined
      ? (state.table[start] ?? -1)
      : lookupForward(state, start, findFrom);
  };
};

export const makeMarkup = (html: string): Markup => ({
  html,
  nextGreater: cachedSearch(html.length, (start) => {
    const found = Str.indexOf(html, ">", start);
    return Option.isSome(found) ? found.value : -1;
  }),
  nextQuote: cachedSearch(html.length, (start) => indexFrom(quotePattern, html, start)),
});

/** The number of matches of a global pattern. No pattern of this checker matches the empty string. */
export const countMatches = (pattern: RegExp, text: string): number => {
  let count = 0;
  pattern.lastIndex = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    count += 1;
  }
  return count;
};

/** The matches of `<(?:names)\s[^>]*>`: the start and the end after `>` of each tag. */
export const openTags = (markup: Markup, names: string): ReadonlyArray<Span> => {
  const open = new RegExp(`<(?:${names})${ws}`, "gi");
  const tags: Array<Span> = [];
  let from = 0;
  for (
    let start = indexFrom(open, markup.html, from);
    start !== -1;
    start = indexFrom(open, markup.html, from)
  ) {
    const greater = markup.nextGreater(start + 1);
    if (greater === -1) {
      break;
    }
    tags.push({ index: start, end: greater + 1 });
    from = greater + 1;
  }
  return tags;
};

/**
 * The number of matches of `<a\s[^>]*INNER` in `text`, where `inner` is a
 * global pattern that holds no `>`. An open tag counts one time.
 */
export const countAnchorTags = (text: string, inner: RegExp): number => {
  const open = new RegExp(`<a${ws}`, "gi");
  const nextGreater = finder(/>/g, text);
  const nextInner = finder(inner, text);
  let count = 0;
  let from = 0;
  for (let start = indexFrom(open, text, from); start !== -1; start = indexFrom(open, text, from)) {
    const regionEnd = nextGreater(start + 1)?.index ?? text.length;
    const match = nextInner(start + 3);
    if (match !== undefined && match.index < regionEnd) {
      count += 1;
    }
    if (regionEnd >= text.length) {
      break;
    }
    from = regionEnd + 1;
  }
  return count;
};

/**
 * True when `<NAME[^>]*INNER` matches, where `open` finds `<NAME` and `inner`
 * is a global pattern that holds no `>`. The open tag needs no `>`.
 */
export const openTagContains = (markup: Markup, open: RegExp, inner: RegExp): boolean => {
  const nextInner = finder(inner, markup.html);
  open.lastIndex = 0;
  for (let match = open.exec(markup.html); match !== null; match = open.exec(markup.html)) {
    const tagStart = match.index + match[0].length;
    const greater = markup.nextGreater(tagStart);
    const regionEnd = greater === -1 ? markup.html.length : greater;
    const found = nextInner(tagStart);
    if (found !== undefined && found.index < regionEnd) {
      return true;
    }
    if (greater === -1) {
      return false;
    }
    open.lastIndex = greater + 1;
  }
  return false;
};

const htmlOpen = /<html/gi;
const langCandidate = new RegExp(`${ws}lang${ws}*=${ws}*["']`, "gi");

/**
 * The value of `<html[^>]*\slang\s*=\s*["']([^"']+)["']` (3.6). The greedy
 * `[^>]*` takes the last `lang` in the open tag whose value has a closing
 * quote. The value can hold `>`.
 */
export const htmlLangValue = (markup: Markup): string | undefined => {
  const { html } = markup;
  const nextCandidate = finder(langCandidate, html);
  let from = 0;
  for (
    let start = indexFrom(htmlOpen, html, from);
    start !== -1;
    start = indexFrom(htmlOpen, html, from)
  ) {
    const greater = markup.nextGreater(start + 5);
    const regionEnd = greater === -1 ? html.length : greater;
    let value: string | undefined;
    for (
      let candidate = nextCandidate(start + 5);
      candidate !== undefined && candidate.index < regionEnd;
      candidate = nextCandidate(candidate.end)
    ) {
      const quote = markup.nextQuote(candidate.end);
      if (quote > candidate.end) {
        value = Str.slice(html, candidate.end, quote);
      }
    }
    if (value !== undefined) {
      return value;
    }
    if (greater === -1) {
      return undefined;
    }
    from = greater + 1;
  }
  return undefined;
};

const inputOpen = new RegExp(`<input${ws}`, "gi");
const buttonType = new RegExp(`\\btype${ws}*=${ws}*["'](?:submit|button|reset|image)["']`, "gi");

/** The tags of `<input\s[^>]*\btype\s*=\s*["'](?:submit|button|reset|image)["'][^>]*>` (3.13). */
export const inputButtonTags = (markup: Markup): ReadonlyArray<string> => {
  const { html } = markup;
  const nextType = finder(buttonType, html);
  const tags: Array<string> = [];
  let from = 0;
  for (
    let start = indexFrom(inputOpen, html, from);
    start !== -1;
    start = indexFrom(inputOpen, html, from)
  ) {
    const greater = markup.nextGreater(start + 1);
    if (greater === -1) {
      break;
    }
    const type = nextType(start + 7);
    if (type !== undefined && type.index < greater) {
      tags.push(Str.slice(html, start, greater + 1));
    }
    from = greater + 1;
  }
  return tags;
};

/** One element match: the whole match and the content between the tags. */
export interface ElementMatch {
  readonly full: string;
  readonly content: string;
}

const roleButtonOpen = new RegExp(`<(?:div|span|a)${ws}`, "gi");
const roleButton = new RegExp(`\\brole${ws}*=${ws}*["']button["']`, "gi");
const roleButtonClose = /<\/(?:div|span|a)>/gi;

/**
 * The matches of
 * `<(?:div|span|a)\s[^>]*\brole\s*=\s*["']button["'][^>]*>(.*?)<\/(?:div|span|a)>` (3.13).
 * The end tag can have another name than the start tag.
 */
export const roleButtonElements = (markup: Markup): ReadonlyArray<ElementMatch> => {
  const { html } = markup;
  const nextRole = finder(roleButton, html);
  const elements: Array<ElementMatch> = [];
  let from = 0;
  roleButtonOpen.lastIndex = from;
  for (let open = roleButtonOpen.exec(html); open !== null; open = roleButtonOpen.exec(html)) {
    const greater = markup.nextGreater(open.index + 1);
    if (greater === -1) {
      break;
    }
    const role = nextRole(open.index + open[0].length);
    if (role === undefined || role.index >= greater) {
      from = greater + 1;
    } else {
      roleButtonClose.lastIndex = greater + 1;
      const close = roleButtonClose.exec(html);
      if (close === null) {
        break;
      }
      elements.push({
        full: Str.slice(html, open.index, close.index + close[0].length),
        content: Str.slice(html, greater + 1, close.index),
      });
      from = close.index + close[0].length;
    }
    roleButtonOpen.lastIndex = from;
  }
  return elements;
};

const lessThan = /</g;
const endTagStart = /<\//g;
const ariaHiddenTrue = new RegExp(`\\baria-hidden${ws}*=${ws}*["']true["']`, "gi");

/**
 * The content of each match of
 * `<[^>]+\baria-hidden\s*=\s*["']true["'][^>]*>(.*?)<\/[^>]+>` (3.14). The
 * content ends at the first end tag of any name.
 */
export const ariaHiddenContents = (markup: Markup): ReadonlyArray<string> => {
  const { html } = markup;
  const nextHidden = finder(ariaHiddenTrue, html);
  const contents: Array<string> = [];
  let from = 0;
  for (
    let start = indexFrom(lessThan, html, from);
    start !== -1;
    start = indexFrom(lessThan, html, from)
  ) {
    const greater = markup.nextGreater(start + 1);
    if (greater === -1) {
      break;
    }
    const hidden = nextHidden(start + 2);
    if (hidden === undefined || hidden.index >= greater) {
      from = greater + 1;
      continue;
    }
    // `<\/[^>]+>`: an end tag with at least one character before its `>`.
    let close = indexFrom(endTagStart, html, greater + 1);
    while (close !== -1 && html[close + 2] === ">") {
      close = indexFrom(endTagStart, html, close + 1);
    }
    const closeEnd = close === -1 ? -1 : markup.nextGreater(close + 2);
    if (close === -1 || close + 2 >= html.length || closeEnd === -1) {
      break;
    }
    contents.push(Str.slice(html, greater + 1, close));
    from = closeEnd + 1;
  }
  return contents;
};

const tagStart = /<[a-z]/gi;
const nameCharacter = /[a-z0-9-]/i;
const wordCharacter = /\w/;
const ariaExpanded = new RegExp(`\\baria-expanded${ws}*=${ws}*["']`, "gi");

const isWordAt = (text: string, index: number): boolean => wordCharacter.test(text[index] ?? "");

/**
 * The tags of `<[a-z][a-z0-9-]*\b[^>]*\baria-expanded\s*=\s*["'][^"']+["'][^>]*>` (3.15).
 * The attribute value can hold `>`, so a tag can end after the first `>`.
 */
/**
 * `[a-z][a-z0-9-]*\b` after the `<` at `start`: the name backtracks to each
 * word boundary, and the first boundary gives the widest region. -1 when the
 * name has no boundary.
 */
const regionAfterName = (html: string, start: number): number => {
  let nameEnd = start + 2;
  while (nameCharacter.test(html[nameEnd] ?? "")) {
    nameEnd += 1;
  }
  for (let index = start + 2; index <= nameEnd; index += 1) {
    if (isWordAt(html, index - 1) !== isWordAt(html, index)) {
      return index;
    }
  }
  return -1;
};

/**
 * The end of the tag for the last `aria-expanded` match in the region whose
 * value closes (the greedy `[^>]*` takes the last one), or -1.
 */
const lastExpandedEnd = (
  markup: Markup,
  nextExpanded: (from: number) => Span | undefined,
  regionStart: number,
  greater: number,
): number => {
  let end = -1;
  for (
    let match = nextExpanded(regionStart);
    match !== undefined && match.index < greater;
    match = nextExpanded(match.end)
  ) {
    const quote = markup.nextQuote(match.end);
    const matchEnd = quote > match.end ? markup.nextGreater(quote + 1) : -1;
    if (matchEnd !== -1) {
      end = matchEnd;
    }
  }
  return end;
};

export const ariaExpandedTags = (markup: Markup): ReadonlyArray<string> => {
  const { html } = markup;
  const nextExpanded = finder(ariaExpanded, html);
  const tags: Array<string> = [];
  let from = 0;
  for (
    let start = indexFrom(tagStart, html, from);
    start !== -1;
    start = indexFrom(tagStart, html, from)
  ) {
    const regionStart = regionAfterName(html, start);
    const greater = regionStart === -1 ? -1 : markup.nextGreater(regionStart);
    if (regionStart === -1) {
      from = start + 1;
    } else if (greater === -1) {
      break;
    } else {
      const end = lastExpandedEnd(markup, nextExpanded, regionStart, greater);
      if (end !== -1) {
        tags.push(Str.slice(html, start, end + 1));
      }
      from = end === -1 ? greater + 1 : end + 1;
    }
  }
  return tags;
};
