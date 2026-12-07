/** JSON text without exceptions: the codec of `Schema.fromJsonString`. */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const JsonText = Schema.fromJsonString(Schema.Unknown);

/** The JSON text of a value, or `None` when it has no JSON form. */
export const encodeJson: (value: unknown) => Option.Option<string> =
  Schema.encodeUnknownOption(JsonText);

/** The JSON text of a value; a value without a JSON form gives `fallback`. */
export const jsonText = (value: unknown, fallback = "null"): string =>
  Option.getOrElse(encodeJson(value), () => fallback);

/** The value of a JSON text, or `None`. */
export const decodeJson: (text: string) => Option.Option<unknown> =
  Schema.decodeUnknownOption(JsonText);
