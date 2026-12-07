/** JSON text of a test value, without `JSON.stringify`. */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const encode = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** The JSON text of a value, or the empty text when the value has no JSON form. */
export const jsonText = (value: unknown): string => Result.getOrElse(encode(value), () => "");

/** The UTF-8 bytes of the JSON text of a value. */
export const jsonSize = (value: unknown): number =>
  new TextEncoder().encode(jsonText(value)).length;
