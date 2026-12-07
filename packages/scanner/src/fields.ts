/**
 * Field reads on an input map that is a fresh checker result or a stored JSON
 * map. Elixir reads such a map with `Map.get/3`, so only own keys count: a key
 * of `Object.prototype` such as `constructor` is never a field.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";

export type Fields = Readonly<Record<string, unknown>>;

/** `is_map/1` on a decoded value. */
export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/**
 * `Map.get(map, key, default)`: the value of a present key (also `nil`), else
 * the default. A value that is not a map gives the default.
 */
export const valueOr = (value: unknown, key: string, fallback: unknown): unknown =>
  isFields(value) && Rec.has(value, key) ? (value[key] ?? null) : fallback;

/** `Map.get(map, key)`: the value, `null` when the key is absent. */
export const fieldOf = (value: unknown, key: string): unknown => valueOr(value, key, null);

/** A truthy value in Elixir: not `nil` and not `false`. */
export const isTruthy = (value: unknown): boolean =>
  value !== null && value !== undefined && value !== false;

/** `Map.get(map, key) || default`: `nil` and `false` give the default. */
export const truthyOr = (value: unknown, key: string, fallback: unknown): unknown => {
  const found = fieldOf(value, key);
  return isTruthy(found) ? found : fallback;
};

/** A list value, else the empty list. */
export const listOf = (value: unknown): ReadonlyArray<unknown> => (Arr.isArray(value) ? value : []);

/** A finite number, else 0 (`value || 0` where Elixir sums numbers). */
export const numberOrZero = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
