/**
 * JSON text for request bodies, digests and size limits.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const JsonCodec = Schema.fromJsonString(Schema.Unknown);
const encodeUnknown = Schema.encodeEffect(JsonCodec);
const decodeUnknown = Schema.decodeUnknownEffect(JsonCodec);

/**
 * The compact JSON text of a value that the domain built. The value holds
 * only JSON types, so the encoding cannot fail.
 */
export const jsonText = (value: unknown): Effect.Effect<string> =>
  Effect.orDie(encodeUnknown(value));

/** The decoded value of a JSON text, or `undefined` for text that is not JSON. */
export const parseJson = (text: string): Effect.Effect<unknown> =>
  Effect.orElseSucceed(decodeUnknown(text), () => undefined);

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/**
 * The JSON text of one string, as Jason encodes it: `"` and `\` escaped,
 * control characters as short escapes or `\u00XX`, other characters as they
 * are.
 */
export const jsonString = (text: string): string => {
  let result = '"';
  for (const character of text) {
    const short = SHORT_ESCAPES[character];
    const code = Option.getOrElse(Str.codePointAt(0)(character), () => 0);
    result +=
      short ??
      (code < 0x20 ? `\\u${Str.padStart(Str.toUpperCase(code.toString(16)), 4, "0")}` : character);
  }
  return `${result}"`;
};
