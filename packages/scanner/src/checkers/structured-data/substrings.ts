/**
 * Which needles occur in a text. The memory is linear in the sizes of both, and
 * so is the time, except for the sort of the needles.
 *
 * Checkpoint 2.7 tests each FAQ question and answer of the schema with
 * `String.contains?/2` against the visible FAQ text. One search per needle
 * reads the text again for each needle, so a page with many pairs and a long
 * FAQ text takes quadratic time. Above a small amount of work this module
 * builds an Aho-Corasick automaton over the needles and reads the text one
 * time. Both paths compare UTF-16 code units, as `String.includes` does, so
 * they give the same answer.
 *
 * The automaton keeps its nodes in typed arrays, so a node takes a small and
 * fixed number of bytes.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** Below this product of the length of all needles and the text length, one search per needle is faster. */
const directSearchLimit = 1_000_000;

const codeUnit = (value: string, index: number): number =>
  Option.getOrElse(Str.charCodeAt(value, index), () => 0);

const totalLength = (values: ReadonlyArray<string>): number =>
  Arr.reduce(values, 0, (total, value) => total + value.length);

/**
 * The trie of the needles. The nodes are in breadth-first order and node 0 is
 * the root. So the children of a node are next to each other, in the order of
 * their code units, and a shorter prefix always has a lower number.
 */
interface Trie {
  readonly size: number;
  /** The code unit on the edge to each node. */
  readonly codes: Uint16Array;
  /** The first child of each node. Its last child stands before the first child of the next node. */
  readonly firstChild: Int32Array;
  /** The node where each needle ends, in the order of the needles. */
  readonly ends: Int32Array;
}

/** Turns the number of children of each node into the number of its first child. */
const numberChildren = (firstChild: Int32Array, size: number): void => {
  firstChild[0] = 1;
  for (let node = 1; node <= size; node += 1) {
    firstChild[node] = (firstChild[node] ?? 0) + (firstChild[node - 1] ?? 0);
  }
};

/** The trie of needles that are unique and in the order of their code units. */
const buildTrie = (needles: ReadonlyArray<string>): Trie => {
  const capacity = totalLength(needles) + 1;
  const codes = new Uint16Array(capacity);
  const firstChild = new Int32Array(capacity + 1);
  const ends = new Int32Array(needles.length);
  let size = 1;
  let lastParent = -1;
  /** Moves a needle one level down. Equal prefixes come one after the other, so they share a node. */
  const descend = (index: number, code: number): void => {
    const parent = ends[index] ?? 0;
    if (parent !== lastParent || code !== codes[size - 1]) {
      codes[size] = code;
      // Until `numberChildren`, the place after a node counts its children.
      firstChild[parent + 1] = (firstChild[parent + 1] ?? 0) + 1;
      size += 1;
      lastParent = parent;
    }
    ends[index] = size - 1;
  };
  let active = Arr.map(needles, (needle, index) => ({ needle, index }));
  for (let depth = 0; active.length > 0; depth += 1) {
    active = Arr.filter(active, ({ needle }) => needle.length > depth);
    for (const { needle, index } of active) {
      descend(index, codeUnit(needle, depth));
    }
  }
  numberChildren(firstChild, size);
  return { size, codes, firstChild, ends };
};

/** The child of `node` for `code`, or 0: a binary search, because one node can have many children. */
const childOf = ({ codes, firstChild }: Trie, node: number, code: number): number => {
  const end = firstChild[node + 1] ?? 0;
  let low = firstChild[node] ?? 0;
  let high = end;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((codes[middle] ?? 0) < code) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low < end && codes[low] === code ? low : 0;
};

/** The state after reading `code` in `state`, with the failure links. */
const nextState = (trie: Trie, fail: Int32Array, state: number, code: number): number => {
  let current = state;
  let next = childOf(trie, current, code);
  while (next === 0 && current !== 0) {
    current = fail[current] ?? 0;
    next = childOf(trie, current, code);
  }
  return next;
};

/** The failure link of each node: the node of its longest proper suffix in the trie. */
const failureLinks = (trie: Trie): Int32Array => {
  const fail = new Int32Array(trie.size);
  for (let node = 1; node < trie.size; node += 1) {
    const end = trie.firstChild[node + 1] ?? 0;
    for (let child = trie.firstChild[node] ?? 0; child < end; child += 1) {
      fail[child] = nextState(trie, fail, fail[node] ?? 0, trie.codes[child] ?? 0);
    }
  }
  return fail;
};

export interface Automaton extends Trie {
  readonly fail: Int32Array;
}

/** The automaton of needles that are unique and in the order of their code units. */
export const buildAutomaton = (needles: ReadonlyArray<string>): Automaton => {
  const trie = buildTrie(needles);
  return { ...trie, fail: failureLinks(trie) };
};

const automatonSearch = (text: string, needles: ReadonlyArray<string>): ReadonlySet<string> => {
  const sorted = [...needles].sort();
  const automaton = buildAutomaton(sorted);
  const { size, fail, ends } = automaton;
  const seen = new Uint8Array(size);
  let state = 0;
  for (let position = 0; position < text.length; position += 1) {
    state = nextState(automaton, fail, state, codeUnit(text, position));
    seen[state] = 1;
  }
  // The text also holds each suffix of a node that it reached. A suffix has a lower number.
  for (let node = size - 1; node > 0; node -= 1) {
    if (seen[node] === 1) {
      seen[fail[node] ?? 0] = 1;
    }
  }
  return new Set(Arr.filter(sorted, (_needle, index) => seen[ends[index] ?? 0] === 1));
};

/** One place where a needle occurs in a text. */
export interface Occurrence {
  readonly needle: string;
  readonly start: number;
  readonly end: number;
}

/** For each node, the needle that ends there (or -1) and the next shorter suffix where a needle ends (or 0). */
const needleEnds = ({
  size,
  fail,
  ends,
}: Automaton): { readonly needleAt: Int32Array; readonly shorter: Int32Array } => {
  const needleAt = new Int32Array(size).fill(-1);
  ends.forEach((node, index) => {
    needleAt[node] = index;
  });
  const shorter = new Int32Array(size);
  // The failure link has a lower number, so its own link is known.
  for (let node = 1; node < size; node += 1) {
    const suffix = fail[node] ?? 0;
    shorter[node] = (needleAt[suffix] ?? -1) >= 0 ? suffix : (shorter[suffix] ?? 0);
  }
  return { needleAt, shorter };
};

/**
 * Each place where a needle occurs in `text`, in the order of the ends and at
 * one end the longest first. `undefined` when there are more than `limit`
 * places: needles that hold each other can occur at many places of a hostile
 * text, and the list would take quadratic time.
 */
export const substringOccurrences = (
  text: string,
  needles: ReadonlyArray<string>,
  limit: number,
): ReadonlyArray<Occurrence> | undefined => {
  const sorted = Arr.filter([...new Set(needles)], (needle) => needle !== "").sort();
  const automaton = buildAutomaton(sorted);
  const { needleAt, shorter } = needleEnds(automaton);
  const occurrences: Array<Occurrence> = [];
  let state = 0;
  for (let position = 0; position < text.length; position += 1) {
    state = nextState(automaton, automaton.fail, state, codeUnit(text, position));
    let match = (needleAt[state] ?? -1) >= 0 ? state : (shorter[state] ?? 0);
    while (match !== 0) {
      if (occurrences.length >= limit) {
        return undefined;
      }
      const needle = sorted[needleAt[match] ?? -1] ?? "";
      const end = position + 1;
      occurrences.push({ needle, start: end - needle.length, end });
      match = shorter[match] ?? 0;
    }
  }
  return occurrences;
};

/** The needles that occur in `text`. The empty needle is never in the result. */
export const foundSubstrings = (
  text: string,
  needles: ReadonlyArray<string>,
): ReadonlySet<string> => {
  // A longer needle cannot occur, so the automaton does not hold it.
  const unique = Arr.filter(
    [...new Set(needles)],
    (needle) => needle !== "" && needle.length <= text.length,
  );
  if (totalLength(unique) * text.length <= directSearchLimit) {
    return new Set(Arr.filter(unique, (needle) => Str.includes(text, needle)));
  }
  return automatonSearch(text, unique);
};
