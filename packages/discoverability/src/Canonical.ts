import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { elixirMapEntries } from "@isagentready/scanner/elixir";
import { JsonNumber, type JsonTree } from "@isagentready/scanner/json";

/** A decoded payload value. Numbers keep the literal that Jason read. */
export type Tree = JsonTree<JsonNumber>;

/** An object of a decoded payload. */
export type TreeObject = { readonly [key: string]: Tree };

const twoPow53 = 9_007_199_254_740_992;

/** `count` zeros. `Arr.makeBy` gives at least one element, so zero needs its own case. */
const zeros = (count: number): string =>
  count > 0
    ? Arr.join(
        Arr.makeBy(count, () => "0"),
        "",
      )
    : "";

/**
 * The scientific form of Erlang: one digit, a dot, at least one more digit,
 * then `e` and the exponent.
 */
const scientific = (digits: string, exponent: number): string =>
  `${Str.slice(digits, 0, 1)}.${digits.length === 1 ? "0" : Str.slice(digits, 1)}e${exponent}`;

/**
 * `:erlang.float_to_binary(value, [:short])`, which `Jason.encode/1` writes.
 * The digits are the shortest that read back to the same double; JavaScript
 * gives the same digits. Erlang writes the decimal form when it is not longer
 * than the scientific form. A whole number of 2^53 or more always gets the
 * scientific form, because a double cannot hold each integer in that range.
 */
export const formatFloat = (value: number): string => {
  if (value === 0) {
    return Object.is(value, -0) ? "-0.0" : "0.0";
  }
  const sign = value < 0 ? "-" : "";
  const [mantissa, exponentText] = Str.split(Math.abs(value).toExponential(), "e");
  const digits = Str.replace(mantissa ?? "", ".", "");
  const place = Number(exponentText ?? "0") + 1;
  const sci = scientific(digits, place - 1);
  if (place > 0 && place < digits.length) {
    return `${sign}${Str.slice(digits, 0, place)}.${Str.slice(digits, place)}`;
  }
  const decimal =
    place <= 0 ? `0.${zeros(-place)}${digits}` : `${digits}${zeros(place - digits.length)}.0`;
  const exact = place <= 0 || Math.abs(value) < twoPow53;
  return `${sign}${exact && decimal.length <= sci.length ? decimal : sci}`;
};

const hex = "0123456789ABCDEF";

const escapes: ReadonlyMap<number, string> = new Map([
  [0x22, '\\"'],
  [0x5c, "\\\\"],
  [0x08, "\\b"],
  [0x09, "\\t"],
  [0x0a, "\\n"],
  [0x0c, "\\f"],
  [0x0d, "\\r"],
]);

const hexDigit = (value: number): string => Str.slice(hex, value, value + 1);

/** The escape of a quote, a backslash or a control character. */
const escapeUnit = (unit: number): string =>
  escapes.get(unit) ?? `\\u00${hexDigit(unit >> 4)}${hexDigit(unit & 15)}`;

/**
 * `Jason.encode/1` of a string: it escapes the quote, the backslash and the
 * control characters below U+0020, with upper-case hex. It writes `/`, DEL,
 * U+2028 and U+2029 as they are.
 */
const encodeString = (value: string): string => {
  const parts: Array<string> = ['"'];
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const unit = Option.getOrElse(Str.charCodeAt(value, index), () => 0);
    if (unit < 0x20 || unit === 0x22 || unit === 0x5c) {
      parts.push(Str.slice(value, start, index), escapeUnit(unit));
      start = index + 1;
    }
  }
  parts.push(Str.slice(value, start), '"');
  return Arr.join(parts, "");
};

/** `Jason.encode/1` of a number: an exact integer, or an Erlang short float. */
const encodeNumber = (number: JsonNumber): string =>
  number.isFloat ? formatFloat(number.value) : BigInt(number.literal).toString();

const isNumber = (value: Tree): value is JsonNumber => value instanceof JsonNumber;

const isList = (value: Tree): value is ReadonlyArray<Tree> => Arr.isArray(value);

const isObject = (value: Tree): value is TreeObject =>
  value !== null && typeof value === "object" && !isList(value) && !isNumber(value);

const encodeScalar = (value: Tree): string => {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string") {
    return encodeString(value);
  }
  return isNumber(value) ? encodeNumber(value) : "";
};

/** A step of the writer: a value to write, or text to write as it is. */
type Step =
  | { readonly kind: "value"; readonly value: Tree }
  | { readonly kind: "text"; readonly text: string };

const text = (value: string): Step => ({ kind: "text", text: value });

/** The steps of a container, in the order to write them. */
const containerSteps = (value: Tree): ReadonlyArray<Step> | undefined => {
  if (isList(value)) {
    return [
      text("["),
      ...Arr.flatMap(value, (child, index): ReadonlyArray<Step> =>
        index === 0
          ? [{ kind: "value", value: child }]
          : [text(","), { kind: "value", value: child }],
      ),
      text("]"),
    ];
  }
  if (isObject(value)) {
    return [
      text("{"),
      ...Arr.flatMap(
        elixirMapEntries<Tree>(Rec.toEntries(value)),
        ([key, child], index): ReadonlyArray<Step> => [
          text(`${index === 0 ? "" : ","}${encodeString(key)}:`),
          { kind: "value", value: child },
        ],
      ),
      text("}"),
    ];
  }
  return undefined;
};

/**
 * Port of `canonical_json/1` of `Isagentready.Discoverability`: the keys of
 * each object in UTF-8 byte order, no white space, and the scalars as
 * `Jason.encode/1` writes them. The writer keeps its own stack.
 */
export const canonicalJson = (root: Tree): string => {
  const output: Array<string> = [];
  const stack: Array<Step> = [{ kind: "value", value: root }];
  for (let step = stack.pop(); step !== undefined; step = stack.pop()) {
    if (step.kind === "text") {
      output.push(step.text);
      continue;
    }
    const steps = containerSteps(step.value);
    if (steps === undefined) {
      output.push(encodeScalar(step.value));
    } else {
      for (let index = steps.length - 1; index >= 0; index -= 1) {
        const next = steps[index];
        if (next !== undefined) {
          stack.push(next);
        }
      }
    }
  }
  return Arr.join(output, "");
};

/** SHA-256 of the UTF-8 bytes of a text. */
export const sha256 = (value: string): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
    (digest) => new Uint8Array(digest),
  );
