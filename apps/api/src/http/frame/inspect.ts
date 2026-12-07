/**
 * Elixir `inspect/1` of a binary, for the problem details that quote a
 * value of the request. Port of `Inspect.BitString` with the default
 * options, `String.printable?/2` and `Code.Identifier.escape/4` of Elixir
 * 1.20:
 * - a printable UTF-8 string is quoted, with `"`, `\`, `#{` and the control
 *   escapes (`\n`, `\t`, ...) escaped, and the confusing invisible
 *   characters as `\uXXXX`;
 * - after 4096 characters, the rest is `" <> ...`;
 * - any other binary is the list of its bytes: `<<255>>`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** `printable_limit` of `Inspect.Opts`. */
const PRINTABLE_LIMIT = 4096;

const CONTROL_ESCAPES: ReadonlyMap<number, string> = new Map([
  [0x07, "\\a"],
  [0x08, "\\b"],
  [0x7f, "\\d"],
  [0x1b, "\\e"],
  [0x0c, "\\f"],
  [0x0a, "\\n"],
  [0x0d, "\\r"],
  [0x09, "\\t"],
  [0x0b, "\\v"],
]);

const CONFUSING_POINTS: ReadonlyArray<number> = [
  0xfeff, 0x061c, 0x200e, 0x200f, 0x200c, 0x200d, 0x034f, 0x00a0, 0x200b, 0x2060, 0x2028, 0x2029,
  0x205f,
];

const CONFUSING_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x2061, 0x2064],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfff9, 0xfffc],
  [0x2000, 0x200a],
];

const PRINTABLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x7e],
  [0xa0, 0xd7ff],
  [0xe000, 0xfffd],
  [0x10000, 0x10ffff],
];

const inRanges = (ranges: ReadonlyArray<readonly [number, number]>, point: number): boolean =>
  Arr.some(ranges, ([low, high]) => point >= low && point <= high);

/** `recur_printable?/2` for one code point. */
const isPrintable = (point: number): boolean =>
  CONTROL_ESCAPES.has(point) || inRanges(PRINTABLE_RANGES, point);

/** The characters that `escape_char/2` shows as `\uXXXX`. */
const isConfusing = (point: number): boolean =>
  CONFUSING_POINTS.includes(point) || inRanges(CONFUSING_RANGES, point);

const pointOf = (character: string): number =>
  Option.getOrElse(Str.codePointAt(0)(character), () => 0);

/** One character of `Code.Identifier.escape/4` with `"` as the quote. */
const escapeOne = (character: string): string => {
  const point = pointOf(character);
  if (character === '"' || character === "\\") {
    return `\\${character}`;
  }
  const control = CONTROL_ESCAPES.get(point);
  if (control !== undefined) {
    return control;
  }
  return isConfusing(point)
    ? `\\u${Str.padStart(4, "0")(Str.toUpperCase(point.toString(16)))}`
    : character;
};

/** The UTF-8 text of the bytes, or `None` for an invalid sequence. A BOM stays. */
const utf8 = Option.liftThrowable((bytes: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
);

/** `escape/5`: each step takes one character, or `#{` as one step. */
const escapeText = (
  characters: ReadonlyArray<string>,
): { readonly body: string; readonly truncated: boolean } => {
  let body = "";
  let index = 0;
  for (let count = PRINTABLE_LIMIT; index < characters.length; count -= 1) {
    if (count === 0) {
      return { body, truncated: true };
    }
    const character = characters[index] ?? "";
    if (character === "#" && characters[index + 1] === "{") {
      body += "\\#{";
      index += 2;
    } else {
      body += escapeOne(character);
      index += 1;
    }
  }
  return { body, truncated: false };
};

/** `inspect/1` of a binary. */
export const inspectBinary = (bytes: Uint8Array): string => {
  const characters = Option.map(utf8(bytes), (text) => Arr.fromIterable(text));
  const printable = Option.filter(characters, (all) =>
    Arr.every(Arr.take(all, PRINTABLE_LIMIT), (character) => isPrintable(pointOf(character))),
  );
  return Option.match(printable, {
    onNone: () => `<<${Arr.join(Arr.map(Arr.fromIterable(bytes), String), ", ")}>>`,
    onSome: (all) => {
      const { body, truncated } = escapeText(all);
      return truncated ? `"${body}" <> ...` : `"${body}"`;
    },
  });
};

/** `inspect/1` of a string. */
export const inspectString = (text: string): string =>
  inspectBinary(new TextEncoder().encode(text));
