/**
 * Encodes a config the same way as Jason encodes an Elixir map with atom keys: the keys of each
 * object are in sorted order. The chart container then carries the same `data-config` as in Phoenix.
 */

type JsonObject = { readonly [key: string]: Json | undefined };
type Json = string | number | boolean | null | ReadonlyArray<Json> | JsonObject;

const isList = (value: Json): value is ReadonlyArray<Json> => Array.isArray(value);

const isObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sortKeys = (value: Json): Json => {
  if (isList(value)) {
    return value.map(sortKeys);
  }
  if (!isObject(value)) {
    return value;
  }
  const sorted: Record<string, Json> = {};
  for (const key of Object.keys(value).toSorted()) {
    const item = value[key];
    if (item !== undefined) {
      sorted[key] = sortKeys(item);
    }
  }
  return sorted;
};

export const encodeConfig = (value: Json): string => JSON.stringify(sortKeys(value));

export type { Json };
