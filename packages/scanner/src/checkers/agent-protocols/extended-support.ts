/**
 * Helpers of the extended protocol modules (4.11 to 4.16 and 4.21 to 4.30)
 * that `support.ts` does not have. `Discovery.ResourceLinks` and
 * `Discovery.HttpStatus.retry_after_valid?/1` have one port, in
 * `checkers/discovery`.
 */
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { isJsonObject, type JsonValue } from "../../json.ts";
import { mergeUri, parseUri, uriToString } from "../../uri.ts";
import type { JsonObject } from "./module.ts";

// ── JSON values ──────────────────────────────────────────────────────────

/** `Map.get(json, key)` on a decoded JSON value: an own member only, else `undefined`. */
export const field = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  isJsonObject(value) && Rec.has<string, JsonValue>(value, key) ? value[key] : undefined;

/** `is_nil/1` on a JSON member: JSON `null` and an absent member are both `nil`. */
export const isNil = (value: JsonValue | undefined): value is null | undefined =>
  value === null || value === undefined;

/** A non-empty JSON object (`is_map(json) and map_size(json) > 0`). */
export const isNonEmptyObject = (value: JsonValue | undefined): value is JsonObject =>
  isJsonObject(value) && !Rec.isEmptyRecord(value);

/** `status in low..high`: an integer in the range. */
export const isStatusIn = (status: unknown, low: number, high: number): boolean =>
  typeof status === "number" && Number.isInteger(status) && status >= low && status <= high;

// ── URLs ─────────────────────────────────────────────────────────────────

/**
 * `URI.merge(base, rel) |> URI.to_string()` for two strings, which Elixir
 * parses with `URI.parse/1`. `undefined` where Elixir raises.
 */
export const mergeUrlStrings = (base: string, rel: string): string | undefined => {
  const merged = mergeUri(parseUri(base), parseUri(rel));
  return merged === undefined ? undefined : uriToString(merged);
};

// ── Number text ──────────────────────────────────────────────────────

const twoTo53 = 2 ** 53;

/**
 * `to_string/1` of an Elixir float (`:erlang.float_to_binary(f, [:short])`):
 * the shorter of the plain and the scientific form, the plain form on a tie,
 * and the scientific form from 2^53 up (measured on Elixir 1.20).
 */
export const elixirFloatText = (value: number): string => {
  const [mantissa, exponent = "0"] = Str.split(value.toExponential(), "e");
  const scientific = `${Str.includes(mantissa, ".") ? mantissa : `${mantissa}.0`}e${Str.replace(exponent, "+", "")}`;
  const plainText = String(value);
  const plain = Str.includes(plainText, "e")
    ? undefined
    : Number.isInteger(value)
      ? `${plainText}.0`
      : plainText;
  return plain === undefined || Math.abs(value) >= twoTo53 || scientific.length < plain.length
    ? scientific
    : plain;
};
