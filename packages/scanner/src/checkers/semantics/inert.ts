/**
 * `without_inert_subtrees/1` of the Elixir semantics checker (PR 220), for
 * 3.14. An `inert` subtree is out of the tab order and the accessibility
 * tree, so 3.14 does not count its controls.
 *
 * The Elixir function uses regexes such as `<tag[^>]*>.*?</tag>`, which
 * scan to the end of the page once for each open tag without an end. This
 * port gives the same result in linear time:
 *
 * - each `[^>]*>` is a lookup in the table of the next `>` (`Markup`);
 * - a search for an end tag that fails is remembered, because a search
 *   from a later position fails too;
 * - the end of an inert element comes from one table of tag events for
 *   each tag name, not from a new scan for each inert element.
 *
 * `inert.test.ts` compares the port with the Elixir regexes on random pages.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";
import { type Markup, type Span, makeMarkup } from "./markup.ts";

const ws = asciiSpace;

/** The void elements of `@inert_void_tags`: an inert one is only its open tag. */
const voidTags: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const space = new RegExp(ws);
const nameCharacter = /[a-zA-Z0-9-]/;
const commentEnd = /-->/g;
const rawTextStart = /<!--|<(script|style|template|textarea)\b/gi;
const tagStart = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/g;
const quotedValue = /"[^"]*"|'[^']*'/g;
const lessThan = /</g;
const inertAttribute = new RegExp(`(?:^|${ws})inert(?=${ws}|=|\\/|$)`, "i");

/**
 * The end after `-->` or after `</tag\s*>` of the comment or raw-text
 * element at `start`, or -1. `failed` holds each kind whose end search
 * failed: a later search of that kind fails too.
 */
const rawTextEnd = (
  markup: Markup,
  start: number,
  tag: string | undefined,
  failed: Set<string>,
  endTags: Map<string, RegExp>,
): number => {
  const kind = tag === undefined ? "!--" : Str.toLowerCase(tag);
  if (failed.has(kind)) {
    return -1;
  }
  if (tag === undefined) {
    const close = indexFrom(commentEnd, markup.html, start + 4);
    if (close === -1) {
      failed.add(kind);
      return -1;
    }
    return close + 3;
  }
  // `\b[^>]*>`: the first `>` after the name.
  const greater = markup.nextGreater(start + 1 + tag.length);
  if (greater === -1) {
    return -1;
  }
  const endTag = endTags.get(kind) ?? new RegExp(`<\\/${kind}${ws}*>`, "gi");
  endTags.set(kind, endTag);
  endTag.lastIndex = greater + 1;
  const match = endTag.exec(markup.html);
  if (match === null) {
    failed.add(kind);
    return -1;
  }
  return match.index + match[0].length;
};

/**
 * `mask_raw_text/1`: each match of
 * `<!--.*?-->|<(script|style|template|textarea)\b[^>]*>.*?<\/\1\s*>` (`is`)
 * becomes spaces of the same length, so the indexes stay valid.
 */
const maskRawText = (markup: Markup): string => {
  const { html } = markup;
  const failed = new Set<string>();
  const endTags = new Map<string, RegExp>();
  let masked = "";
  let copied = 0;
  let from = 0;
  for (
    let start = indexFrom(rawTextStart, html, from);
    start !== -1;
    start = indexFrom(rawTextStart, html, from)
  ) {
    const tag = Str.startsWith(Str.slice(html, start, start + 4), "<!--")
      ? undefined
      : Str.slice(html, start + 1, rawTextStart.lastIndex);
    const end = rawTextEnd(markup, start, tag, failed, endTags);
    if (end === -1) {
      from = start + 1;
      continue;
    }
    masked += Str.slice(html, copied, start) + Arr.join(Arr.replicate(" ", end - start), "");
    copied = end;
    from = end;
  }
  return masked + Str.slice(html, copied);
};

/** One open or end tag of one name: `<(/?)name(?=[\s/>])[^>]*>`. */
interface TagEvent {
  readonly start: number;
  readonly end: number;
  readonly close: boolean;
}

/** The tags of one name and, for each tag, the index of the end tag that closes a depth of 1 before it. */
interface TagTable {
  readonly events: ReadonlyArray<TagEvent>;
  readonly closing: ReadonlyArray<number>;
}

/**
 * The candidates of each name: a `<` or `</`, the full name, and then a
 * space, `/` or `>`. Each `<` gives at most one candidate.
 */
const tagCandidates = (
  masked: string,
): ReadonlyMap<
  string,
  ReadonlyArray<{ readonly start: number; readonly close: boolean; readonly nameEnd: number }>
> => {
  const byName = new Map<
    string,
    Array<{ readonly start: number; readonly close: boolean; readonly nameEnd: number }>
  >();
  tagStart.lastIndex = 0;
  for (let match = tagStart.exec(masked); match !== null; match = tagStart.exec(masked)) {
    const nameEnd = match.index + match[0].length;
    const next = masked[nameEnd] ?? "";
    if (next !== "/" && next !== ">" && !space.test(next)) {
      continue;
    }
    const name = Str.toLowerCase(match[2] ?? "");
    const list = byName.get(name) ?? [];
    list.push({ start: match.index, close: match[1] === "/", nameEnd });
    byName.set(name, list);
  }
  return byName;
};

/** The events of one name as `Regex.scan` finds them: no match starts inside an earlier match. */
const tagEvents = (
  masked: Markup,
  candidates: ReadonlyArray<{
    readonly start: number;
    readonly close: boolean;
    readonly nameEnd: number;
  }>,
): ReadonlyArray<TagEvent> => {
  const events: Array<TagEvent> = [];
  let after = 0;
  for (const candidate of candidates) {
    const greater = candidate.start < after ? -2 : masked.nextGreater(candidate.nameEnd);
    if (greater === -1) {
      break;
    }
    if (greater >= 0) {
      events.push({ start: candidate.start, end: greater + 1, close: candidate.close });
      after = greater + 1;
    }
  }
  return events;
};

/**
 * `closing[i]` is the first end tag `j >= i` at which a depth of 1 before
 * event `i` reaches 0, or -1. The depth after event i is `sums[i]`, so the
 * element ends at the first end tag j >= i with sums[j] = sums[i - 1] - 1.
 */
const closingIndexes = (events: ReadonlyArray<TagEvent>): ReadonlyArray<number> => {
  const sums: Array<number> = [];
  let sum = 0;
  for (const event of events) {
    sum += event.close ? -1 : 1;
    sums.push(sum);
  }
  const first = new Map<number, number>();
  const closing: Array<number> = Array.from({ length: events.length }, () => -1);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    first.set(sums[index] ?? 0, index);
    closing[index] = first.get((sums[index - 1] ?? 0) - 1) ?? -1;
  }
  return closing;
};

/** The index of the first event that starts at or after `from`. */
const firstEventFrom = (events: ReadonlyArray<TagEvent>, from: number): number => {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((events[middle]?.start ?? from) < from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/** `inert_region_end/3`: the end of the element of `tag` that opens before `openEnd`, or -1. */
const regionEnd = (table: TagTable, openEnd: number): number => {
  const index = firstEventFrom(table.events, openEnd);
  const closing = table.closing[index] ?? -1;
  return closing === -1 ? -1 : (table.events[closing]?.end ?? -1);
};

/** The attributes of an open tag contain the `inert` attribute, outside quoted values. */
const isInert = (attributes: string): boolean =>
  attributes !== "" && inertAttribute.test(Str.replace(attributes, quotedValue, '""'));

/** The character at `index`, or "" past the end. */
const charAt = (text: string, index: number): string => text[index] ?? "";

/** The end of the run of name characters that starts at `from`. */
const nameEndFrom = (text: string, from: number): number => {
  let end = from;
  while (end < text.length && nameCharacter.test(charAt(text, end))) {
    end += 1;
  }
  return end;
};

/** An open tag `<name(\s[^>]*)?>` at `start`: the end of its name and its `>`, or null. */
const openTagAt = (
  masked: Markup,
  start: number,
): { readonly nameEnd: number; readonly greater: number } | null => {
  const text = masked.html;
  if (!/[a-zA-Z]/.test(charAt(text, start + 1))) {
    return null;
  }
  const nameEnd = nameEndFrom(text, start + 1);
  const next = charAt(text, nameEnd);
  const greater = next === ">" ? nameEnd : space.test(next) ? masked.nextGreater(nameEnd) : -1;
  return greater === -1 ? null : { nameEnd, greater };
};

/**
 * `inert_region_end/3` for each tag name, with the table of a name built
 * once, when an inert element of that name needs it.
 */
const regionEnds = (masked: Markup): ((tag: string, openEnd: number) => number) => {
  const tables = new Map<string, TagTable>();
  let candidates: ReturnType<typeof tagCandidates> | undefined;
  return (tag, openEnd) => {
    if (voidTags.has(tag)) {
      return openEnd;
    }
    candidates ??= tagCandidates(masked.html);
    const events = tables.get(tag)?.events ?? tagEvents(masked, candidates.get(tag) ?? []);
    const table = tables.get(tag) ?? { events, closing: closingIndexes(events) };
    tables.set(tag, table);
    return regionEnd(table, openEnd);
  };
};

/**
 * `inert_regions/1`: the outermost inert elements of the masked page. The
 * open tags are the matches of `<([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?>`.
 */
const inertRegions = (masked: Markup): ReadonlyArray<Span> => {
  const text = masked.html;
  const endOf = regionEnds(masked);
  const regions: Array<Span> = [];
  let coveredUntil = 0;
  let from = 0;
  for (
    let start = indexFrom(lessThan, text, from);
    start !== -1;
    start = indexFrom(lessThan, text, from)
  ) {
    const tag = openTagAt(masked, start);
    from = tag === null ? start + 1 : tag.greater + 1;
    if (
      tag === null ||
      start < coveredUntil ||
      !isInert(Str.slice(text, tag.nameEnd, tag.greater))
    ) {
      continue;
    }
    const end = endOf(Str.toLowerCase(Str.slice(text, start + 1, tag.nameEnd)), tag.greater + 1);
    if (end !== -1) {
      regions.push({ index: start, end });
      coveredUntil = end;
    }
  }
  return regions;
};

/**
 * The page without each `inert` element and its content. Markup in comments,
 * scripts, styles, templates and text areas does not count. An inert element
 * without an end tag stays in the page. A page without the word `inert`
 * keeps its markup.
 */
export const withoutInertSubtrees = (markup: Markup): Markup => {
  const { html } = markup;
  if (!/inert/i.test(html)) {
    return markup;
  }
  const regions = inertRegions(makeMarkup(maskRawText(markup)));
  if (regions.length === 0) {
    return markup;
  }
  let kept = "";
  let from = 0;
  for (const region of regions) {
    kept += Str.slice(html, from, region.index);
    from = region.end;
  }
  return makeMarkup(kept + Str.slice(html, from));
};
