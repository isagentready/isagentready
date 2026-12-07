/**
 * A port of the CSS selector lexer and parser of Floki 0.38.5
 * (`floki_selector_lexer.xrl` and `Floki.Selector.Parser`, MIT licence).
 *
 * The lexer takes the longest match at each position. When two rules match
 * the same length, the first rule wins, as in leex.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { trim } from "../elixir.ts";

export type AttributeMatchType =
  | "equal"
  | "includes"
  | "dash_match"
  | "prefix_match"
  | "suffix_match"
  | "substring_match";

export interface AttributeSelector {
  readonly attribute: string | undefined;
  readonly matchType: AttributeMatchType | undefined;
  readonly value: string | undefined;
  readonly flag: string | undefined;
}

/** The parsed form of `an+b` (`Floki.Selector.Functional`). */
export interface NthPattern {
  readonly a: number;
  readonly b: number;
}

export type PseudoValue =
  | { readonly kind: "none" }
  | { readonly kind: "integer"; readonly value: number }
  | { readonly kind: "even" }
  | { readonly kind: "odd" }
  | { readonly kind: "pattern"; readonly value: NthPattern }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "selectors"; readonly value: ReadonlyArray<Selector> };

export interface PseudoClass {
  readonly name: string;
  readonly value: PseudoValue;
}

export type CombinatorType = "descendant" | "child" | "adjacent_sibling" | "general_sibling";

export interface Combinator {
  readonly matchType: CombinatorType;
  readonly selector: Selector;
}

export interface Selector {
  readonly id: string | undefined;
  readonly type: string | undefined;
  readonly classes: ReadonlyArray<string>;
  readonly attributes: ReadonlyArray<AttributeSelector>;
  readonly namespace: string | undefined;
  readonly pseudoClasses: ReadonlyArray<PseudoClass>;
  readonly combinator: Combinator | undefined;
}

type Token =
  | { readonly kind: "identifier"; readonly text: string }
  | { readonly kind: "quoted"; readonly text: string }
  | { readonly kind: "attribute_identifier"; readonly text: string }
  | { readonly kind: "symbol"; readonly text: string }
  | { readonly kind: "hash"; readonly text: string }
  | { readonly kind: "class"; readonly text: string }
  | { readonly kind: "pseudo_not" }
  | { readonly kind: "pseudo_has" }
  | { readonly kind: "pseudo"; readonly text: string }
  | { readonly kind: "pseudo_class_int"; readonly value: number }
  | { readonly kind: "pseudo_class_odd" }
  | { readonly kind: "pseudo_class_even" }
  | { readonly kind: "pseudo_class_pattern"; readonly text: string }
  | { readonly kind: "pseudo_class_quoted"; readonly text: string }
  | { readonly kind: "close_parentesis" }
  | { readonly kind: AttributeMatchType }
  | { readonly kind: "comma" }
  | { readonly kind: "greater" }
  | { readonly kind: "plus" }
  | { readonly kind: "tilde" }
  | { readonly kind: "namespace_pipe" }
  | { readonly kind: "space" }
  | { readonly kind: "unknown"; readonly text: string };

const identifier = "[-A-Za-z0-9_]+(?:(?:\\\\[:.])?[-A-Za-z0-9_]+)*";
const quoted = `(?:"[^"]*"|'[^']*')`;
const whitespace = "[ \\t\\r\\n\\f]";
const integer = "[0-9]+";
const pseudoPattern = `(?:\\+|-)?(?:${integer})?[nN](?:(?:\\+|-)${integer})?`;

const unwrap = (text: string): string => Str.slice(text, 1, -1);

interface Rule {
  readonly pattern: RegExp;
  readonly token: (text: string) => Token;
}

const rule = (source: string, token: (text: string) => Token): Rule => ({
  pattern: new RegExp(source, "y"),
  token,
});

// The rules in the order of the lexer file. Order decides a tie.
const rules: ReadonlyArray<Rule> = [
  rule(identifier, (text) => ({ kind: "identifier", text })),
  rule(quoted, (text) => ({ kind: "quoted", text: unwrap(text) })),
  rule(" [is]\\]", (text) => ({ kind: "attribute_identifier", text })),
  rule("[\\[\\]*]", (text) => ({ kind: "symbol", text })),
  rule(`#${identifier}`, (text) => ({
    kind: "hash",
    text: Str.replaceAll(Str.slice(text, 1), "\\.", "."),
  })),
  rule(`\\.${identifier}`, (text) => ({
    kind: "class",
    text: Str.replaceAll(Str.slice(text, 1), "\\:", ":"),
  })),
  rule(":[nN][oO][tT]\\(", () => ({ kind: "pseudo_not" })),
  rule(":[hH][aA][sS]\\(", () => ({ kind: "pseudo_has" })),
  rule(`:${identifier}`, (text) => ({ kind: "pseudo", text: Str.slice(text, 1) })),
  rule(`\\(${integer}\\)`, (text) => ({
    kind: "pseudo_class_int",
    value: Number.parseInt(unwrap(text), 10),
  })),
  rule("\\([oO][dD][dD]\\)", () => ({ kind: "pseudo_class_odd" })),
  rule("\\([eE][vV][eE][nN]\\)", () => ({ kind: "pseudo_class_even" })),
  rule(`\\(${pseudoPattern}\\)`, (text) => ({ kind: "pseudo_class_pattern", text: unwrap(text) })),
  rule(`\\(${quoted}\\)`, (text) => ({
    kind: "pseudo_class_quoted",
    text: unwrap(unwrap(text)),
  })),
  rule(`${whitespace}*\\)`, () => ({ kind: "close_parentesis" })),
  rule("~=", () => ({ kind: "includes" })),
  rule("\\|=", () => ({ kind: "dash_match" })),
  rule("\\^=", () => ({ kind: "prefix_match" })),
  rule("\\$=", () => ({ kind: "suffix_match" })),
  rule("\\*=", () => ({ kind: "substring_match" })),
  rule("=", () => ({ kind: "equal" })),
  rule(`${whitespace}*,${whitespace}*`, () => ({ kind: "comma" })),
  rule(`${whitespace}*>${whitespace}*`, () => ({ kind: "greater" })),
  rule(`${whitespace}*\\+${whitespace}*`, () => ({ kind: "plus" })),
  rule(`${whitespace}*~${whitespace}*`, () => ({ kind: "tilde" })),
  rule(`${whitespace}*\\|${whitespace}*`, () => ({ kind: "namespace_pipe" })),
  rule(`${whitespace}+`, () => ({ kind: "space" })),
  rule("[^\\n]", (text) => ({ kind: "unknown", text })),
];

const tokenize = (source: string): ReadonlyArray<Token> => {
  const input = trim(source);
  const tokens: Array<Token> = [];
  let offset = 0;
  while (offset < input.length) {
    let best: { readonly rule: Rule; readonly text: string } | undefined;
    for (const candidate of rules) {
      candidate.pattern.lastIndex = offset;
      const match = candidate.pattern.exec(input);
      if (
        match !== null &&
        match[0].length > 0 &&
        (best === undefined || match[0].length > best.text.length)
      ) {
        best = { rule: candidate, text: match[0] };
      }
    }
    if (best === undefined) {
      // A newline outside a whitespace run: leex reports an error, Floki then crashes.
      return [{ kind: "unknown", text: Str.slice(input, offset) }];
    }
    tokens.push(best.rule.token(best.text));
    offset += best.text.length;
  }
  return tokens;
};

const emptySelector: Selector = {
  id: undefined,
  type: undefined,
  classes: [],
  attributes: [],
  namespace: undefined,
  pseudoClasses: [],
  combinator: undefined,
};

const emptyAttribute: AttributeSelector = {
  attribute: undefined,
  matchType: undefined,
  value: undefined,
  flag: undefined,
};

const attributeMatchTypes: ReadonlySet<string> = new Set([
  "equal",
  "includes",
  "dash_match",
  "prefix_match",
  "suffix_match",
  "substring_match",
]);

const isAttributeMatchType = (kind: string): kind is AttributeMatchType =>
  attributeMatchTypes.has(kind);

/** A selector that Floki cannot parse. Floki raises in these cases. */
export interface SelectorError {
  readonly selector: string;
  readonly reason: string;
}

type ParseResult<A> =
  | { readonly ok: true; readonly value: A; readonly rest: ReadonlyArray<Token> }
  | { readonly ok: false; readonly reason: string };

/** `Floki.Selector.Functional.parse/1`. */
const parseNthPattern = (pattern: string): NthPattern | undefined => {
  const match = /^\s*([-+]?[0-9]*n)\s*([+-]\s*[0-9]+)?\s*$/.exec(Str.toLowerCase(pattern));
  if (match === null) {
    return undefined;
  }
  const parseNumber = (text: string): number | undefined => {
    const compact = Str.replace(Str.replaceAll(text, " ", ""), /^n+|n+$/g, "");
    if (compact === "-") {
      return -1;
    }
    if (compact === "") {
      return 1;
    }
    return /^[+-]?[0-9]+$/.test(compact) ? Number.parseInt(compact, 10) : undefined;
  };
  const a = parseNumber(match[1] ?? "");
  const b = parseNumber(match[2] ?? "0");
  return a === undefined || b === undefined ? undefined : { a, b };
};

/** One token inside `[...]`: the next attribute selector, or the end of the attribute. */
const attributeStep = (
  attribute: AttributeSelector,
  token: Token,
): { readonly attribute: AttributeSelector; readonly done: boolean } => {
  if (token.kind === "identifier") {
    return {
      attribute:
        attribute.matchType === undefined
          ? { ...attribute, attribute: token.text }
          : { ...attribute, value: token.text },
      done: false,
    };
  }
  if (isAttributeMatchType(token.kind)) {
    return { attribute: { ...attribute, matchType: token.kind }, done: false };
  }
  switch (token.kind) {
    case "quoted":
      return { attribute: { ...attribute, value: token.text }, done: false };
    case "attribute_identifier":
      return {
        attribute: { ...attribute, flag: Option.getOrUndefined(Str.at(token.text, -2)) },
        done: true,
      };
    case "symbol":
      return { attribute, done: token.text === "]" };
    default:
      return { attribute, done: false };
  }
};

/** `consume_attribute/1`: the attribute selector after `[` and the tokens after `]`. */
const consumeAttribute = (
  tokens: ReadonlyArray<Token>,
): { readonly attribute: AttributeSelector; readonly rest: ReadonlyArray<Token> } => {
  let attribute = emptyAttribute;
  for (const [index, token] of tokens.entries()) {
    const step = attributeStep(attribute, token);
    attribute = step.attribute;
    if (step.done) {
      return { attribute, rest: tokens.slice(index + 1) };
    }
  }
  return { attribute, rest: [] };
};

const withPseudoValue = (selector: Selector, value: PseudoValue): ParseResult<Selector> => {
  const [head, ...rest] = selector.pseudoClasses;
  if (head === undefined) {
    return { ok: false, reason: "a pseudo-class argument without a pseudo-class" };
  }
  return {
    ok: true,
    value: { ...selector, pseudoClasses: [{ ...head, value }, ...rest] },
    rest: [],
  };
};

const optimize = (selector: Selector): Selector => ({
  ...selector,
  classes: [...selector.classes].sort((left, right) => right.length - left.length),
});

/** The state of `parse_pseudo_with_inner_selector/3`. */
interface InnerState {
  readonly inner: ReadonlyArray<Selector>;
  readonly current: Selector | undefined;
  readonly valid: boolean;
}

/** `update_pseudo_with_inner_selector/2`: a selector with a combinator makes the pseudo-class invalid. */
const flushInner = (state: InnerState): InnerState => {
  if (state.current === undefined) {
    return state;
  }
  return state.current.combinator === undefined
    ? { inner: [state.current, ...state.inner], current: undefined, valid: state.valid }
    : { inner: state.inner, current: undefined, valid: false };
};

const pseudoResult = (
  name: string,
  state: InnerState,
  rest: ReadonlyArray<Token>,
): ParseResult<PseudoClass | undefined> => ({
  ok: true,
  value: state.valid ? { name, value: { kind: "selectors", value: state.inner } } : undefined,
  rest,
});

/** One token of an inner selector list. Returns the next state and the index after the token. */
const innerStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  state: InnerState,
): ParseResult<{ readonly state: InnerState; readonly index: number }> => {
  const token = tokens[index];
  if (token === undefined || token.kind === "space") {
    return { ok: true, value: { state, index: index + 1 }, rest: [] };
  }
  if (token.kind === "comma") {
    return { ok: true, value: { state: flushInner(state), index: index + 1 }, rest: [] };
  }
  if (token.kind === "symbol" && token.text === "[") {
    const { attribute, rest } = consumeAttribute(tokens.slice(index + 1));
    const base = state.current ?? emptySelector;
    const current = { ...base, attributes: [attribute, ...base.attributes] };
    return {
      ok: true,
      value: { state: flushInner({ ...state, current }), index: tokens.length - rest.length },
      rest: [],
    };
  }
  const parsed = parseCompound([token], state.current ?? emptySelector);
  return parsed.ok
    ? {
        ok: true,
        value: { state: { ...state, current: parsed.value }, index: index + 1 },
        rest: [],
      }
    : parsed;
};

/** `parse_pseudo_with_inner_selector/2` for `:not(...)` and `:has(...)`. */
const parsePseudoWithInnerSelector = (
  tokens: ReadonlyArray<Token>,
  name: string,
): ParseResult<PseudoClass | undefined> => {
  let state: InnerState = { inner: [], current: undefined, valid: true };
  let index = 0;
  while (index < tokens.length) {
    if (tokens[index]?.kind === "close_parentesis") {
      return pseudoResult(name, flushInner(state), tokens.slice(index + 1));
    }
    const step = innerStep(tokens, index, state);
    if (!step.ok) {
      return step;
    }
    state = step.value.state;
    index = step.value.index;
  }
  return pseudoResult(name, flushInner(state), []);
};

const combinatorTypes: Partial<Record<Token["kind"], CombinatorType>> = {
  space: "descendant",
  greater: "child",
  plus: "adjacent_sibling",
  tilde: "general_sibling",
};

/** The result of one token of `do_parse/2`: go on at `index`, or stop with a result. */
type CompoundStep =
  | { readonly kind: "continue"; readonly selector: Selector; readonly index: number }
  | { readonly kind: "stop"; readonly result: ParseResult<Selector> };

const goOn = (selector: Selector, index: number): CompoundStep => ({
  kind: "continue",
  selector,
  index,
});
const stop = (result: ParseResult<Selector>): CompoundStep => ({ kind: "stop", result });

/** `consume_combinator/2`: the rest of the tokens is the selector on the right side. */
const combinatorStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  matchType: CombinatorType,
): CompoundStep => {
  const rest = tokens.slice(index);
  if (rest.length === 0) {
    return stop({
      ok: true,
      value: { ...selector, combinator: { matchType, selector: emptySelector } },
      rest: [],
    });
  }
  const inner = parseCompound(rest, emptySelector);
  return stop(
    inner.ok
      ? {
          ok: true,
          value: { ...selector, combinator: { matchType, selector: inner.value } },
          rest: inner.rest,
        }
      : inner,
  );
};

const symbolStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  symbol: string,
): CompoundStep => {
  if (symbol === "*") {
    return goOn({ ...selector, type: "*" }, index);
  }
  if (symbol !== "[") {
    return stop({ ok: false, reason: `unexpected "${symbol}"` });
  }
  const { attribute, rest } = consumeAttribute(tokens.slice(index));
  return goOn(
    { ...selector, attributes: [attribute, ...selector.attributes] },
    tokens.length - rest.length,
  );
};

const innerPseudoStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  name: string,
): CompoundStep => {
  const parsed = parsePseudoWithInnerSelector(tokens.slice(index), name);
  if (!parsed.ok) {
    return stop(parsed);
  }
  const pseudoClasses =
    parsed.value === undefined ? selector.pseudoClasses : [parsed.value, ...selector.pseudoClasses];
  return goOn({ ...selector, pseudoClasses }, tokens.length - parsed.rest.length);
};

const pseudoStep = (selector: Selector, index: number, name: string): CompoundStep =>
  // Floki crashes on `:not` or `:has` without an argument list.
  name === "not" || name === "has"
    ? stop({ ok: false, reason: `:${name} needs an argument list` })
    : goOn(
        {
          ...selector,
          pseudoClasses: [{ name, value: { kind: "none" } }, ...selector.pseudoClasses],
        },
        index,
      );

const pseudoValueStep = (selector: Selector, index: number, token: Token): CompoundStep => {
  const updated = withPseudoValue(selector, pseudoValueOf(token));
  return updated.ok ? goOn(updated.value, index) : stop(updated);
};

const identifierStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  text: string,
): CompoundStep =>
  tokens[index]?.kind === "namespace_pipe"
    ? goOn({ ...selector, namespace: text }, index + 1)
    : goOn({ ...selector, type: text }, index);

type TokenHandler = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  token: Token,
) => CompoundStep;

const endOfSelector: TokenHandler = (tokens, index, selector) =>
  stop({ ok: true, value: optimize(selector), rest: tokens.slice(index) });

const tokenText = (token: Token): string => ("text" in token ? token.text : "");

/** The tokens that `do_parse/2` accepts, apart from the combinators. */
const tokenHandlers: Partial<Record<Token["kind"], TokenHandler>> = {
  close_parentesis: endOfSelector,
  comma: endOfSelector,
  identifier: (tokens, index, selector, token) =>
    identifierStep(tokens, index, selector, tokenText(token)),
  symbol: (tokens, index, selector, token) => symbolStep(tokens, index, selector, tokenText(token)),
  hash: (_tokens, index, selector, token) => goOn({ ...selector, id: tokenText(token) }, index),
  class: (_tokens, index, selector, token) =>
    goOn({ ...selector, classes: [tokenText(token), ...selector.classes] }, index),
  pseudo_not: (tokens, index, selector) => innerPseudoStep(tokens, index, selector, "not"),
  pseudo_has: (tokens, index, selector) => innerPseudoStep(tokens, index, selector, "has"),
  pseudo: (_tokens, index, selector, token) => pseudoStep(selector, index, tokenText(token)),
  pseudo_class_int: (_tokens, index, selector, token) => pseudoValueStep(selector, index, token),
  pseudo_class_odd: (_tokens, index, selector, token) => pseudoValueStep(selector, index, token),
  pseudo_class_even: (_tokens, index, selector, token) => pseudoValueStep(selector, index, token),
  pseudo_class_pattern: (_tokens, index, selector, token) =>
    pseudoValueStep(selector, index, token),
  pseudo_class_quoted: (_tokens, index, selector, token) => pseudoValueStep(selector, index, token),
  unknown: (_tokens, index, selector) => goOn(selector, index),
};

/** One token of `do_parse/2`. `index` points after the token. Floki raises for a token it has no clause for. */
const compoundStep = (
  tokens: ReadonlyArray<Token>,
  index: number,
  selector: Selector,
  token: Token,
): CompoundStep => {
  const combinatorType = combinatorTypes[token.kind];
  if (combinatorType !== undefined) {
    return combinatorStep(tokens, index, selector, combinatorType);
  }
  const handler = tokenHandlers[token.kind];
  return handler === undefined
    ? stop({ ok: false, reason: `unexpected ${token.kind} token` })
    : handler(tokens, index, selector, token);
};

/** `do_parse/2` of Floki. Returns the selector and the tokens after it. */
const parseCompound = (tokens: ReadonlyArray<Token>, start: Selector): ParseResult<Selector> => {
  let selector = start;
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) {
      break;
    }
    const step = compoundStep(tokens, index + 1, selector, token);
    if (step.kind === "stop") {
      return step.result;
    }
    selector = step.selector;
    index = step.index;
  }
  return { ok: true, value: optimize(selector), rest: [] };
};

const pseudoValueOf = (token: Token): PseudoValue => {
  switch (token.kind) {
    case "pseudo_class_int":
      return { kind: "integer", value: token.value };
    case "pseudo_class_odd":
      return { kind: "odd" };
    case "pseudo_class_even":
      return { kind: "even" };
    case "pseudo_class_pattern": {
      const pattern = parseNthPattern(token.text);
      return pattern === undefined
        ? { kind: "text", value: token.text }
        : { kind: "pattern", value: pattern };
    }
    case "pseudo_class_quoted":
      return { kind: "text", value: token.text };
    default:
      return { kind: "none" };
  }
};

/**
 * The most tokens of a selector. A checker can build a selector from page
 * data, and the parser and the matcher recurse once per combinator, so a
 * longer selector is an error and finds nothing.
 */
export const maxSelectorTokens = 1_000;

/** The most nested `:not(...)` or `:has(...)` levels of a selector. */
export const maxSelectorNesting = 32;

const exceedsLimits = (tokens: ReadonlyArray<Token>): string | undefined => {
  if (tokens.length > maxSelectorTokens) {
    return `more than ${maxSelectorTokens} tokens`;
  }
  let depth = 0;
  for (const token of tokens) {
    if (token.kind === "pseudo_not" || token.kind === "pseudo_has") {
      depth += 1;
      if (depth > maxSelectorNesting) {
        return `more than ${maxSelectorNesting} nested pseudo-classes`;
      }
    } else if (token.kind === "close_parentesis") {
      depth = Math.max(depth - 1, 0);
    }
  }
  return undefined;
};

/**
 * `Floki.Selector.Parser.parse/1`: a comma-separated selector list. Floki
 * raises on the inputs that give an error here.
 */
export const parseSelector = (
  source: string,
):
  | { readonly ok: true; readonly selectors: ReadonlyArray<Selector> }
  | { readonly ok: false; readonly error: SelectorError } => {
  let tokens = tokenize(source);
  const limit = exceedsLimits(tokens);
  if (limit !== undefined) {
    return { ok: false, error: { selector: source, reason: limit } };
  }
  const selectors: Array<Selector> = [];
  while (tokens.length > 0) {
    const parsed = parseCompound(tokens, emptySelector);
    if (!parsed.ok) {
      return { ok: false, error: { selector: source, reason: parsed.reason } };
    }
    selectors.push(parsed.value);
    tokens = parsed.rest;
  }
  return { ok: true, selectors };
};
