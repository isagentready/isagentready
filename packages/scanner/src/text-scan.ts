import * as Option from "effect/Option";
import * as Str from "effect/String";
/**
 * Linear scans of page bodies.
 *
 * The Elixir scanner runs patterns such as `<script[^>]*>.*?<\/script>` on
 * page bodies. A JavaScript regex engine can take quadratic time on these
 * patterns, for example on many `<script` tags without an end tag. The BEAM
 * stops such a process at the checker budget, but a synchronous regex blocks
 * the JavaScript event loop, so `Effect.timeout` cannot stop it. These scans
 * give the same matches in linear time.
 */

/** The index of the first match of a global `pattern` at or after `from`, or -1. */
export const indexFrom = (pattern: RegExp, input: string, from: number): number => {
  pattern.lastIndex = from;
  const match = pattern.exec(input);
  return match === null ? -1 : match.index;
};

/** The index of `literal` at or after `from`, or -1. */
const literalFrom = (input: string, literal: string, from: number): number => {
  const found = Str.indexOf(input, literal, from);
  return Option.isSome(found) ? found.value : -1;
};

const openTagPatterns = new Map<string, RegExp>();
const closeTagPatterns = new Map<string, RegExp>();

const cachedPattern = (cache: Map<string, RegExp>, key: string, source: string): RegExp => {
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const created = new RegExp(source, "gi");
  cache.set(key, created);
  return created;
};

/** One element block: the start of `<name`, the content, and the end after `</name>`. */
export interface ElementBlock {
  readonly start: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly end: number;
}

/**
 * Tests whether a filter pattern matches inside the open tag of a candidate.
 * All candidates that share one `>` share the result, so each `>` costs one scan.
 */
const tagFilter = (
  input: string,
  filter: RegExp | undefined,
): ((tagStart: number, greater: number) => boolean) => {
  let memoGreater = -1;
  let rightmost = -1;
  return (tagStart, greater) => {
    if (filter === undefined) {
      return true;
    }
    if (memoGreater !== greater) {
      memoGreater = greater;
      rightmost = -1;
      // Search the open tag only. The tags of different `>` do not overlap, so the scans stay linear.
      const tag = Str.slice(input, tagStart, greater);
      filter.lastIndex = 0;
      for (let match = filter.exec(tag); match !== null; match = filter.exec(tag)) {
        rightmost = tagStart + match.index;
      }
    }
    return rightmost >= tagStart;
  };
};

/**
 * The leftmost, non-overlapping matches of the PCRE pattern
 * `<name[^>]*FILTER[^>]*>.*?</name>` with the `i` and `s` flags. `name` is
 * ASCII. `filter` is a global pattern that must match inside the open tag.
 */
export const elementBlocks = (
  input: string,
  name: string,
  filter?: RegExp,
): ReadonlyArray<ElementBlock> => {
  const open = cachedPattern(openTagPatterns, name, `<${name}`);
  const close = cachedPattern(closeTagPatterns, name, `</${name}>`);
  const accepts = tagFilter(input, filter);
  const blocks: Array<ElementBlock> = [];
  let from = 0;
  let greater = -1;
  for (
    let start = indexFrom(open, input, from);
    start !== -1;
    start = indexFrom(open, input, from)
  ) {
    const tagStart = start + name.length + 1;
    if (greater < tagStart) {
      greater = literalFrom(input, ">", tagStart);
    }
    // Without a `>` or an end tag after this candidate, no later candidate matches.
    const contentEnd =
      greater === -1 ? -1 : accepts(tagStart, greater) ? indexFrom(close, input, greater + 1) : -2;
    if (contentEnd === -1) {
      break;
    }
    if (contentEnd === -2) {
      from = start + 1;
      continue;
    }
    const end = contentEnd + name.length + 3;
    blocks.push({ start, contentStart: greater + 1, contentEnd, end });
    from = end;
  }
  return blocks;
};

/** Replaces each block with `replacement`. */
export const replaceBlocks = (
  input: string,
  blocks: ReadonlyArray<ElementBlock>,
  replacement: string,
): string => {
  let result = "";
  let cursor = 0;
  for (const block of blocks) {
    result += Str.slice(input, cursor, block.start) + replacement;
    cursor = block.end;
  }
  return result + Str.slice(input, cursor);
};

/** `String.replace(input, ~r/<[^>]+>/, replacement)` in linear time. */
export const replaceTags = (input: string, replacement: string): string => {
  let result = "";
  let cursor = 0;
  let from = 0;
  for (
    let start = literalFrom(input, "<", from);
    start !== -1;
    start = literalFrom(input, "<", from)
  ) {
    const greater = literalFrom(input, ">", start + 1);
    if (greater === -1) {
      break;
    }
    if (greater === start + 1) {
      from = start + 1;
      continue;
    }
    result += Str.slice(input, cursor, start) + replacement;
    cursor = greater + 1;
    from = cursor;
  }
  return result + Str.slice(input, cursor);
};

/**
 * True when an element `<name[^>]*>` is followed at once by a match of
 * `match(input, offset)` starting immediately after `>`. All candidates that
 * share one `>` share the result.
 */
export const elementStartsWith = (
  input: string,
  name: string,
  match: (input: string, offset: number) => boolean,
): boolean => {
  const open = cachedPattern(openTagPatterns, name, `<${name}`);
  let greater = -1;
  for (
    let start = indexFrom(open, input, 0);
    start !== -1;
    start = indexFrom(open, input, start + 1)
  ) {
    const tagStart = start + name.length + 1;
    if (greater >= tagStart) {
      continue;
    }
    greater = literalFrom(input, ">", tagStart);
    if (greater === -1) {
      return false;
    }
    if (match(input, greater + 1)) {
      return true;
    }
  }
  return false;
};
