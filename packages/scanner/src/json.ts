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
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { emptyRecord, setOwn } from "./record.ts";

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

const whitespace = (character: string | undefined): boolean =>
  character === " " || character === "\t" || character === "\n" || character === "\r";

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

const numberPattern = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

type Step<N> =
  | { readonly kind: "value"; readonly value: JsonTree<N> }
  | { readonly kind: "need-value" }
  | { readonly kind: "done"; readonly value: JsonTree<N> }
  | { readonly kind: "fail" };

const fail = { kind: "fail" } as const;
const needValue = { kind: "need-value" } as const;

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
  if (!Rec.has(container.entries, key)) {
    setOwn(container.entries, key, value);
  }
  container.key = undefined;
};

/** How the reader turns a number into a value: the literal, its double, and whether it is a float. */
type NumberOf<N> = (literal: string, value: number, isFloat: boolean) => N;

class JsonReader<N> {
  readonly #text: string;
  readonly #numberOf: NumberOf<N>;
  #index = 0;

  constructor(text: string, numberOf: NumberOf<N>) {
    this.#text = text;
    this.#numberOf = numberOf;
  }

  readonly #skipWhitespace = (): void => {
    while (this.#index < this.#text.length && whitespace(this.#text[this.#index])) {
      this.#index += 1;
    }
  };

  readonly #hex4 = (start: number): number | undefined => {
    const digits = Str.slice(this.#text, start, start + 4);
    return /^[0-9A-Fa-f]{4}$/.test(digits) ? Number.parseInt(digits, 16) : undefined;
  };

  /** The end of a run of characters that need no escape handling. */
  readonly #plainRun = (from: number): number => {
    let index = from;
    while (index < this.#text.length) {
      const character = this.#text[index] ?? "";
      if (character === '"' || character === "\\" || character < " ") {
        break;
      }
      index += 1;
    }
    return index;
  };

  /** A `\u` escape at `index`. A high surrogate needs a low surrogate escape after it. */
  readonly #unicodeEscape = (
    index: number,
  ): { readonly text: string; readonly next: number } | undefined => {
    const unit = this.#hex4(index + 2);
    if (unit === undefined || (unit >= 0xdc00 && unit <= 0xdfff)) {
      return undefined;
    }
    if (unit < 0xd800 || unit > 0xdbff) {
      return { text: String.fromCharCode(unit), next: index + 6 };
    }
    const low = this.#lowSurrogate(index);
    return low === undefined
      ? undefined
      : { text: String.fromCharCode(unit, low), next: index + 12 };
  };

  /** The low surrogate escape that must follow a high surrogate escape at `index`. */
  readonly #lowSurrogate = (index: number): number | undefined => {
    const low = Str.startsWith(this.#text, "\\u", index + 6) ? this.#hex4(index + 8) : undefined;
    return low !== undefined && low >= 0xdc00 && low <= 0xdfff ? low : undefined;
  };

  readonly #escape = (
    index: number,
  ): { readonly text: string; readonly next: number } | undefined => {
    const simple = simpleEscapes[this.#text[index + 1] ?? ""];
    if (simple !== undefined) {
      return { text: simple, next: index + 2 };
    }
    return this.#text[index + 1] === "u" ? this.#unicodeEscape(index) : undefined;
  };

  /**
   * Where Jason reports a bad escape at `index`: after a high surrogate
   * escape without its low surrogate, else at the backslash.
   */
  readonly #escapeFailure = (index: number): number => {
    const unit = this.#text[index + 1] === "u" ? this.#hex4(index + 2) : undefined;
    return unit !== undefined && unit >= 0xd800 && unit <= 0xdbff ? index + 6 : index;
  };

  /** A string whose opening quote is at the current index. */
  readonly #string = (): string | undefined => {
    let value = "";
    let index = this.#index + 1;
    for (;;) {
      const end = this.#plainRun(index);
      value += Str.slice(this.#text, index, end);
      const character = this.#text[end];
      if (character === '"') {
        this.#index = end + 1;
        return value;
      }
      const escaped = character === "\\" ? this.#escape(end) : undefined;
      if (escaped === undefined) {
        this.#index = this.#escapeFailure(end);
        return undefined;
      }
      value += escaped.text;
      index = escaped.next;
    }
  };

  /**
   * A number at the current index. On a failure, the index is where Jason
   * reports the error: after a minus sign, a dot or an exponent marker that
   * has no digit after it, and at the start of a float outside the double range.
   */
  readonly #number = (): Step<N> => {
    const start = this.#index;
    numberPattern.lastIndex = start;
    const match = numberPattern.exec(this.#text);
    if (match === null) {
      this.#index = this.#text[start] === "-" ? start + 1 : start;
      return fail;
    }
    const end = start + match[0].length;
    const missingDigits = this.#missingDigits(match[0], end);
    if (missingDigits !== undefined) {
      this.#index = missingDigits;
      return fail;
    }
    // Jason drops the sign of `-0e0` (a zero without a fraction before the exponent).
    const value = /^-0[eE]/.test(match[0]) ? 0 : Number(match[0]);
    const isFloat = /[.eE]/.test(match[0]);
    // Jason rejects a float outside the double range. An integer is a bignum in Elixir (see the port guide).
    if (isFloat && !Number.isFinite(value)) {
      return fail;
    }
    this.#index = end;
    return { kind: "value", value: this.#numberOf(match[0], value, isFloat) };
  };

  /**
   * The pattern stops before a fraction or an exponent without digits. Jason
   * reads the dot, or the exponent marker and its sign, and then expects a
   * digit: the position after them.
   */
  readonly #missingDigits = (number: string, end: number): number | undefined => {
    const next = this.#text[end];
    const hasExponent = /[eE]/.test(number);
    if (next === "." && !Str.includes(number, ".") && !hasExponent) {
      return end + 1;
    }
    if ((next === "e" || next === "E") && !hasExponent) {
      const sign = this.#text[end + 1];
      return sign === "+" || sign === "-" ? end + 2 : end + 1;
    }
    return undefined;
  };

  readonly #scalar = (): Step<N> => {
    if (this.#text[this.#index] === '"') {
      const value = this.#string();
      return value === undefined ? fail : { kind: "value", value };
    }
    const literal = Arr.findFirst(literals, ([text]) =>
      Str.startsWith(this.#text, text, this.#index),
    );
    if (literal._tag === "Some") {
      this.#index += literal.value[0].length;
      return { kind: "value", value: literal.value[1] };
    }
    return this.#number();
  };

  /** An object key and its colon. The value follows. */
  readonly #key = (container: Container<N>): Step<N> => {
    this.#skipWhitespace();
    if (container.kind !== "object" || this.#text[this.#index] !== '"') {
      return fail;
    }
    const key = this.#string();
    this.#skipWhitespace();
    if (key === undefined || this.#text[this.#index] !== ":") {
      return fail;
    }
    this.#index += 1;
    container.key = key;
    return needValue;
  };

  /** Opens an array or an object, or gives the empty container at once. */
  readonly #open = (stack: Array<Container<N>>, container: Container<N>): Step<N> => {
    this.#index += 1;
    this.#skipWhitespace();
    if (this.#text[this.#index] === closing(container)) {
      this.#index += 1;
      return { kind: "value", value: valueOf(container) };
    }
    stack.push(container);
    return container.kind === "array" ? needValue : this.#key(container);
  };

  /** A value where one must start: after `[`, `,` or `:`, or at the start. */
  readonly #value = (stack: Array<Container<N>>): Step<N> => {
    this.#skipWhitespace();
    switch (this.#text[this.#index]) {
      case "[":
        return this.#open(stack, { kind: "array", items: [] });
      case "{":
        return this.#open(stack, { kind: "object", entries: emptyRecord(), key: undefined });
      default:
        return this.#scalar();
    }
  };

  /** Adds a complete value to the open container, then reads `,` or the closing bracket. */
  readonly #afterValue = (stack: Array<Container<N>>, value: JsonTree<N>): Step<N> => {
    const top = stack[stack.length - 1];
    if (top === undefined) {
      return { kind: "done", value };
    }
    addTo(top, value);
    this.#skipWhitespace();
    const character = this.#text[this.#index];
    this.#index += 1;
    if (character === ",") {
      return top.kind === "array" ? needValue : this.#key(top);
    }
    if (character === closing(top)) {
      stack.pop();
      return { kind: "value", value: valueOf(top) };
    }
    this.#index -= 1;
    return fail;
  };

  readonly decode = (): Result.Result<JsonTree<N>, JsonDecodeError> => {
    const stack: Array<Container<N>> = [];
    let step = this.#value(stack);
    while (step.kind === "value" || step.kind === "need-value") {
      step = step.kind === "value" ? this.#afterValue(stack, step.value) : this.#value(stack);
    }
    if (step.kind !== "done") {
      return Result.fail({ position: this.#index });
    }
    this.#skipWhitespace();
    return this.#index === this.#text.length
      ? Result.succeed(step.value)
      : Result.fail({ position: this.#index });
  };
}

const literals: ReadonlyArray<readonly [string, null | boolean]> = [
  ["true", true],
  ["false", false],
  ["null", null],
];

/** `Jason.decode/1`. Jason decodes `-0` as the integer 0. */
export const decodeJson = (text: string): Result.Result<JsonValue, JsonDecodeError> =>
  new JsonReader<number>(text, (_literal, value, isFloat) =>
    Object.is(value, -0) && !isFloat ? 0 : value,
  ).decode();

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
  new JsonReader<JsonNumber>(
    text,
    (literal, value, isFloat) => new JsonNumber(literal, value, isFloat),
  ).decode();
