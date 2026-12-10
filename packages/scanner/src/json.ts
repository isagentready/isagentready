/**
 * JSON decoding with the acceptance rules of Jason 1.4 (`Jason.decode/1`).
 *
 * `JSON.parse` differs from Jason in two ways that change scanner results:
 *
 * - Jason keeps the first value of a repeated key. `JSON.parse` keeps the last.
 * - Jason rejects an unpaired surrogate escape such as `"\ud800"`.
 *
 * Two differences stay, because a JavaScript number cannot hold them: Jason
 * decodes `1.0` as a float and `12345678901234567890` as an exact integer.
 * See the port guide.
 *
 * The parser is iterative, so deep nesting cannot overflow the call stack.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import { emptyRecord } from "./record.ts";

export type JsonValue = Schema.Json;

/** A JSON array (`is_list/1` on a decoded value). */
export const isJsonArray = (value: JsonValue | undefined): value is ReadonlyArray<JsonValue> =>
  Arr.isArray(value);

/** A JSON object (`is_map/1` on a decoded value). */
export const isJsonObject = (
  value: JsonValue | undefined,
): value is Readonly<Record<string, JsonValue>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** The decode error. `position` is the UTF-16 offset of the first invalid character. */
export interface JsonDecodeError {
  readonly position: number;
}

/**
 * A decoded value whose numbers have the type `N`. `decodeJson` gives a
 * JavaScript number; `decodeJsonLiterals` keeps the number as Jason read it.
 */
export type JsonTree<N> =
  | null
  | boolean
  | string
  | N
  | ReadonlyArray<JsonTree<N>>
  | { readonly [key: string]: JsonTree<N> };

type Container<N> =
  | { readonly kind: "array"; readonly items: Array<JsonTree<N>> }
  | {
      readonly kind: "object";
      readonly entries: Record<string, JsonTree<N>>;
      key: string | undefined;
    };

const simpleEscapes: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

// All UTF-16 code units >= 0x20 except `"` (0x22) and `\` (0x5c).
const plainRunPattern = /[\u0020-\u0021\u0023-\u005b\u005d-\uffff]*/y;
const hex4Pattern = /^[0-9A-Fa-f]{4}$/;
const numberPattern = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const floatMarker = /[.eE]/;
const exponentMarker = /[eE]/;
const negativeZeroExponent = /^-0[eE]/;

const NEED_VALUE = 0;
const HAS_VALUE = 1;
const DONE = 2;
const FAIL = 3;
type StepCode = typeof NEED_VALUE | typeof HAS_VALUE | typeof DONE | typeof FAIL;

const closing = <N>(container: Container<N>): string => (container.kind === "array" ? "]" : "}");

const valueOf = <N>(container: Container<N>): JsonTree<N> =>
  container.kind === "array" ? container.items : container.entries;

/** Adds a value to the open container. Jason keeps the first value of a repeated key. */
const addTo = <N>(container: Container<N>, value: JsonTree<N>): void => {
  if (container.kind === "array") {
    container.items.push(value);
    return;
  }
  const key = container.key ?? "";
  // `container.entries` comes from `emptyRecord()` (null prototype), so bracket
  // assignment writes own data properties safely, including `__proto__`.
  if (!(key in container.entries)) {
    container.entries[key] = value;
  }
  container.key = undefined;
};

/** How the reader turns a number into a value: the literal, its double, and whether it is a float. */
type NumberOf<N> = (literal: string, value: number, isFloat: boolean) => N;

interface ReaderState<N> {
  readonly text: string;
  readonly numberOf: NumberOf<N>;
  index: number;
  value: JsonTree<N>;
}

const skipWhitespace = <N>(state: ReaderState<N>): void => {
  const text = state.text;
  let index = state.index;
  let ch = text[index];
  while (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
    index += 1;
    ch = text[index];
  }
  state.index = index;
};

const scanPlainRun = (text: string, from: number): number => {
  plainRunPattern.lastIndex = from;
  plainRunPattern.test(text);
  return plainRunPattern.lastIndex;
};

const readHex4 = (text: string, start: number): number | undefined => {
  const digits = Str.slice(text, start, start + 4);
  return hex4Pattern.test(digits) ? Number.parseInt(digits, 16) : undefined;
};

/** The low surrogate escape that must follow a high surrogate escape at `index`. */
const readLowSurrogate = (text: string, index: number): number | undefined => {
  const low = Str.startsWith(text, "\\u", index + 6) ? readHex4(text, index + 8) : undefined;
  return low !== undefined && low >= 0xdc00 && low <= 0xdfff ? low : undefined;
};

/** A `\u` escape at `index`. A high surrogate needs a low surrogate escape after it. */
const readUnicodeEscape = (
  text: string,
  index: number,
): { readonly text: string; readonly next: number } | undefined => {
  const unit = readHex4(text, index + 2);
  if (unit === undefined || (unit >= 0xdc00 && unit <= 0xdfff)) {
    return undefined;
  }
  if (unit < 0xd800 || unit > 0xdbff) {
    return { text: String.fromCharCode(unit), next: index + 6 };
  }
  const low = readLowSurrogate(text, index);
  return low === undefined ? undefined : { text: String.fromCharCode(unit, low), next: index + 12 };
};

const readEscape = (
  text: string,
  index: number,
): { readonly text: string; readonly next: number } | undefined => {
  const simple = simpleEscapes[text[index + 1] ?? ""];
  if (simple !== undefined) {
    return { text: simple, next: index + 2 };
  }
  return text[index + 1] === "u" ? readUnicodeEscape(text, index) : undefined;
};

/**
 * Where Jason reports a bad escape at `index`: after a high surrogate
 * escape without its low surrogate, else at the backslash.
 */
const escapeFailure = (text: string, index: number): number => {
  const unit = text[index + 1] === "u" ? readHex4(text, index + 2) : undefined;
  return unit !== undefined && unit >= 0xd800 && unit <= 0xdbff ? index + 6 : index;
};

const readEscapedString = <N>(
  state: ReaderState<N>,
  prefix: string,
  stop: number,
): string | undefined => {
  const text = state.text;
  let value = prefix;
  let end = stop;
  for (;;) {
    const escaped = text[end] === "\\" ? readEscape(text, end) : undefined;
    if (escaped === undefined) {
      state.index = escapeFailure(text, end);
      return undefined;
    }
    value += escaped.text;
    const nextStart = escaped.next;
    end = scanPlainRun(text, nextStart);
    value += Str.slice(text, nextStart, end);
    if (text[end] === '"') {
      state.index = end + 1;
      return value;
    }
  }
};

/** A string whose opening quote is at the current index. */
const readString = <N>(state: ReaderState<N>): string | undefined => {
  const text = state.text;
  const start = state.index + 1;
  const end = scanPlainRun(text, start);
  const head = Str.slice(text, start, end);
  if (text[end] === '"') {
    state.index = end + 1;
    return head;
  }
  return readEscapedString(state, head, end);
};

/**
 * The pattern stops before a fraction or an exponent without digits. Jason
 * reads the dot, or the exponent marker and its sign, and then expects a
 * digit: the position after them.
 */
const missingDigits = (text: string, number: string, end: number): number | undefined => {
  const next = text[end];
  if (next === ".") {
    return !Str.includes(number, ".") && !exponentMarker.test(number) ? end + 1 : undefined;
  }
  if (next === "e" || next === "E") {
    if (exponentMarker.test(number)) {
      return undefined;
    }
    const sign = text[end + 1];
    return sign === "+" || sign === "-" ? end + 2 : end + 1;
  }
  return undefined;
};

/**
 * A number at the current index. On a failure, the index is where Jason
 * reports the error: after a minus sign, a dot or an exponent marker that
 * has no digit after it, and at the start of a float outside the double range.
 */
const readNumber = <N>(state: ReaderState<N>): StepCode => {
  const start = state.index;
  numberPattern.lastIndex = start;
  const match = numberPattern.exec(state.text);
  if (match === null) {
    state.index = state.text[start] === "-" ? start + 1 : start;
    return FAIL;
  }
  const literal = match[0];
  const end = start + literal.length;
  const missing = missingDigits(state.text, literal, end);
  if (missing !== undefined) {
    state.index = missing;
    return FAIL;
  }
  // Jason drops the sign of `-0e0` (a zero without a fraction before the exponent).
  const value = negativeZeroExponent.test(literal) ? 0 : Number(literal);
  const isFloat = floatMarker.test(literal);
  // Jason rejects a float outside the double range. An integer is a bignum in Elixir (see the port guide).
  if (isFloat && !Number.isFinite(value)) {
    return FAIL;
  }
  state.index = end;
  state.value = state.numberOf(literal, value, isFloat);
  return HAS_VALUE;
};

const readKeyword = <N>(state: ReaderState<N>, ch: string | undefined): StepCode => {
  if (ch === "t" && Str.startsWith(state.text, "true", state.index)) {
    state.index += 4;
    state.value = true;
    return HAS_VALUE;
  }
  if (ch === "f" && Str.startsWith(state.text, "false", state.index)) {
    state.index += 5;
    state.value = false;
    return HAS_VALUE;
  }
  if (ch === "n" && Str.startsWith(state.text, "null", state.index)) {
    state.index += 4;
    state.value = null;
    return HAS_VALUE;
  }
  return readNumber(state);
};

const readScalar = <N>(state: ReaderState<N>): StepCode => {
  const ch = state.text[state.index];
  if (ch === '"') {
    const value = readString(state);
    if (value === undefined) {
      return FAIL;
    }
    state.value = value;
    return HAS_VALUE;
  }
  return readKeyword(state, ch);
};

/** An object key and its colon. The value follows. */
const readKey = <N>(state: ReaderState<N>, container: Container<N>): StepCode => {
  skipWhitespace(state);
  if (container.kind !== "object" || state.text[state.index] !== '"') {
    return FAIL;
  }
  const key = readString(state);
  skipWhitespace(state);
  if (key === undefined || state.text[state.index] !== ":") {
    return FAIL;
  }
  state.index += 1;
  container.key = key;
  return NEED_VALUE;
};

/** Opens an array or an object, or gives the empty container at once. */
const openContainer = <N>(
  state: ReaderState<N>,
  stack: Array<Container<N>>,
  container: Container<N>,
): StepCode => {
  state.index += 1;
  skipWhitespace(state);
  if (state.text[state.index] === closing(container)) {
    state.index += 1;
    state.value = valueOf(container);
    return HAS_VALUE;
  }
  stack.push(container);
  return container.kind === "array" ? NEED_VALUE : readKey(state, container);
};

/** A value where one must start: after `[`, `,` or `:`, or at the start. */
const readValue = <N>(state: ReaderState<N>, stack: Array<Container<N>>): StepCode => {
  skipWhitespace(state);
  switch (state.text[state.index]) {
    case "[":
      return openContainer(state, stack, { kind: "array", items: [] });
    case "{":
      return openContainer(state, stack, {
        kind: "object",
        entries: emptyRecord(),
        key: undefined,
      });
    default:
      return readScalar(state);
  }
};

/** Adds a complete value to the open container, then reads `,` or the closing bracket. */
const afterValue = <N>(state: ReaderState<N>, stack: Array<Container<N>>): StepCode => {
  const top = stack[stack.length - 1];
  if (top === undefined) {
    return DONE;
  }
  addTo(top, state.value);
  skipWhitespace(state);
  const character = state.text[state.index];
  state.index += 1;
  if (character === ",") {
    return top.kind === "array" ? NEED_VALUE : readKey(state, top);
  }
  if (character === closing(top)) {
    stack.pop();
    state.value = valueOf(top);
    return HAS_VALUE;
  }
  state.index -= 1;
  return FAIL;
};

const decodeWith = <N>(
  text: string,
  numberOf: NumberOf<N>,
): Result.Result<JsonTree<N>, JsonDecodeError> => {
  const state: ReaderState<N> = { text, numberOf, index: 0, value: null };
  const stack: Array<Container<N>> = [];
  let step = readValue(state, stack);
  while (step === HAS_VALUE || step === NEED_VALUE) {
    step = step === HAS_VALUE ? afterValue(state, stack) : readValue(state, stack);
  }
  if (step !== DONE) {
    return Result.fail({ position: state.index });
  }
  skipWhitespace(state);
  return state.index === state.text.length
    ? Result.succeed(state.value)
    : Result.fail({ position: state.index });
};

/** `Jason.decode/1`. Jason decodes `-0` as the integer 0. */
export const decodeJson = (text: string): Result.Result<JsonValue, JsonDecodeError> =>
  decodeWith<number>(text, (_literal, value, isFloat) =>
    Object.is(value, -0) && !isFloat ? 0 : value,
  );

/**
 * A number as Jason decodes it: an exact integer, or a float. JavaScript
 * cannot tell `1.0` from `1`, nor hold a large integer, so this keeps both.
 */
export class JsonNumber {
  /** The literal as written. */
  readonly literal: string;
  /** A double for a float; for an integer, the exact value is `BigInt(literal)`. */
  readonly value: number;
  readonly isFloat: boolean;

  // Explicit fields, not parameter properties: the command-line tools run this file in Node,
  // which only strips types (`tools/scan/test/strip-only.test.ts`).
  constructor(literal: string, value: number, isFloat: boolean) {
    this.literal = literal;
    this.value = value;
    this.isFloat = isFloat;
  }
}

/** `Jason.decode/1` with each number kept as a `JsonNumber`. */
export const decodeJsonLiterals = (
  text: string,
): Result.Result<JsonTree<JsonNumber>, JsonDecodeError> =>
  decodeWith<JsonNumber>(
    text,
    (literal, value, isFloat) => new JsonNumber(literal, value, isFloat),
  );
