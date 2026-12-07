/**
 * Which needles occur in a text, in time linear in the sizes of both.
 *
 * Checkpoint 2.7 tests each FAQ question and answer of the schema with
 * `String.contains?/2` against the visible FAQ text. One search per needle
 * reads the text again for each needle, so a page with many pairs and a long
 * FAQ text takes quadratic time. Above a small amount of work this module
 * builds an Aho-Corasick automaton over the needles and reads the text one
 * time. Both paths compare UTF-16 code units, as `String.includes` does, so
 * they give the same answer.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** Below this product of needle count and text length, one search per needle is faster. */
const directSearchLimit = 1_000_000;

const edgeKey = (node: number, code: number): number => node * 65_536 + code;

const codeUnit = (value: string, index: number): number =>
  Option.getOrElse(Str.charCodeAt(value, index), () => 0);

interface Automaton {
  readonly edges: Map<number, number>;
  readonly children: Array<Array<readonly [number, number]>>;
  /** The needle that ends at a node, or `-1`. */
  readonly terminal: Array<number>;
}

/** The child of `node` for `code`. A new node when the edge does not exist. */
const childOf = (automaton: Automaton, node: number, code: number): number => {
  const existing = automaton.edges.get(edgeKey(node, code));
  if (existing !== undefined) {
    return existing;
  }
  const created = automaton.terminal.length;
  automaton.edges.set(edgeKey(node, code), created);
  automaton.children[node]?.push([code, created]);
  automaton.children.push([]);
  automaton.terminal.push(-1);
  return created;
};

const buildTrie = (needles: ReadonlyArray<string>): Automaton => {
  const automaton: Automaton = { edges: new Map(), children: [[]], terminal: [-1] };
  Arr.forEach(needles, (needle, index) => {
    let node = 0;
    for (let position = 0; position < needle.length; position += 1) {
      node = childOf(automaton, node, codeUnit(needle, position));
    }
    automaton.terminal[node] = index;
  });
  return automaton;
};

interface Links {
  readonly fail: Int32Array;
  readonly dictionary: Int32Array;
}

/** The state after reading `code` in `state`, with the failure links. */
const nextState = (automaton: Automaton, fail: Int32Array, state: number, code: number): number => {
  let current = state;
  while (current !== 0 && !automaton.edges.has(edgeKey(current, code))) {
    current = fail[current] ?? 0;
  }
  return automaton.edges.get(edgeKey(current, code)) ?? 0;
};

const isTerminal = (automaton: Automaton, node: number): boolean =>
  (automaton.terminal[node] ?? -1) >= 0;

/** The failure link and the dictionary link of each node, in breadth-first order. */
const buildLinks = (automaton: Automaton): Links => {
  const size = automaton.terminal.length;
  const links: Links = { fail: new Int32Array(size), dictionary: new Int32Array(size) };
  const queue: Array<number> = [0];
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head] ?? 0;
    for (const [code, child] of automaton.children[node] ?? []) {
      queue.push(child);
      const target = node === 0 ? 0 : nextState(automaton, links.fail, links.fail[node] ?? 0, code);
      links.fail[child] = target;
      links.dictionary[child] = isTerminal(automaton, target)
        ? target
        : (links.dictionary[target] ?? 0);
    }
  }
  return links;
};

const automatonSearch = (text: string, needles: ReadonlyArray<string>): ReadonlySet<string> => {
  const automaton = buildTrie(needles);
  const links = buildLinks(automaton);
  const seen = new Uint8Array(automaton.terminal.length);
  const found = new Set<string>();
  let state = 0;
  for (let position = 0; position < text.length; position += 1) {
    state = nextState(automaton, links.fail, state, codeUnit(text, position));
    // Each node is marked one time, so the walks over the dictionary links are linear in total.
    let match = isTerminal(automaton, state) ? state : (links.dictionary[state] ?? 0);
    while (match !== 0 && seen[match] === 0) {
      seen[match] = 1;
      found.add(needles[automaton.terminal[match] ?? -1] ?? "");
      match = links.dictionary[match] ?? 0;
    }
  }
  return found;
};

/** The needles that occur in `text`. The empty needle is never in the result. */
export const foundSubstrings = (
  text: string,
  needles: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const unique = Arr.filter([...new Set(needles)], (needle) => needle !== "");
  if (unique.length * text.length <= directSearchLimit) {
    return new Set(Arr.filter(unique, (needle) => Str.includes(text, needle)));
  }
  return automatonSearch(text, unique);
};
