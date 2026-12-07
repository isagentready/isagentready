/**
 * Reads of stored JSON values with the Elixir rules that the report needs,
 * and the coercions that keep each output value inside the contract.
 */
import { type Fields, isFields, valueOr } from "@isagentready/scanner/fields";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { jsonText } from "./text.ts";

export type { Fields } from "@isagentready/scanner/fields";
export { fieldOf, isFields, valueOr } from "@isagentready/scanner/fields";

/** A map value, else the empty map. */
export const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

/** `List.wrap/1` of a stored value: `nil` gives `[]`, a list stays, another value becomes a one-item list. */
export const wrapList = (value: unknown): ReadonlyArray<unknown> =>
  value === null || value === undefined ? [] : Arr.isArray(value) ? value : [value];

/** An integer, else `null`. */
export const integerOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

/** A non-negative integer, else `null`. */
export const countOrNull = (value: unknown): number | null => {
  const integer = integerOrNull(value);
  return integer !== null && integer >= 0 ? integer : null;
};

/** A string, else `null`. */
export const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** A boolean, else `null`. */
export const booleanOrNull = (value: unknown): boolean | null =>
  typeof value === "boolean" ? value : null;

/** A list of strings: other items drop out. */
export const stringsOf = (value: unknown): ReadonlyArray<string> =>
  Arr.filter(wrapList(value), (item): item is string => typeof item === "string");

/**
 * `value > 0` with the Erlang term order: a number compares by value, and
 * every other term (`nil`, a string, a map) is greater than a number.
 */
export const greaterThanZero = (value: unknown): boolean =>
  typeof value === "number" ? value > 0 : value !== undefined;

/** `Map.get(map, key, default)` with a typed fallback for a missing key. */
export const keyOr = (map: unknown, key: string, fallback: unknown): unknown =>
  valueOr(map, key, fallback);

/** The value at a key when the key exists, else `undefined`. */
export const presentKey = (map: Fields, key: string): unknown =>
  Rec.has(map, key) ? map[key] : undefined;

/** A structural key for a JSON value: equal values give equal keys. */
export const jsonKey = (value: unknown): string => {
  if (Arr.isArray(value)) {
    return `[${Arr.join(Arr.map(value, jsonKey), ",")}]`;
  }
  if (isFields(value)) {
    const keys = [...Rec.keys(value)].sort();
    return `{${Arr.join(
      Arr.map(keys, (key) => `${jsonText(key)}:${jsonKey(value[key])}`),
      ",",
    )}}`;
  }
  return jsonText(value);
};

/** Byte order of two strings, as Elixir compares binaries. */
export const compareStrings = (left: string, right: string): -1 | 0 | 1 =>
  left < right ? -1 : left > right ? 1 : 0;
