/**
 * Helpers for JSON-LD entities of a scanned page.
 *
 * Every value comes from the page, so the helpers read only own properties
 * and use iteration, not recursion: a deep document cannot overflow the
 * call stack, and a key such as `constructor` or `__proto__` is an ordinary
 * key.
 */
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import { trim } from "../../elixir.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";

export type JsonObject = Readonly<Record<string, JsonValue>>;

/** `Map.get(map, key)`: the own value of a key, or `undefined`. */
export const prop = (entity: JsonObject, key: string): JsonValue | undefined =>
  Rec.has(entity, key) ? entity[key] : undefined;

/** `get_types/1`: the string values of `@type`. */
export const getTypes = (entity: JsonValue | undefined): ReadonlyArray<string> => {
  if (!isJsonObject(entity)) {
    return [];
  }
  const type = prop(entity, "@type");
  if (typeof type === "string") {
    return [type];
  }
  return isJsonArray(type)
    ? Arr.filter(type, (item): item is string => typeof item === "string")
    : [];
};

/** `has_prop?/2`: the key exists and its value is not `null`. */
export const hasProp = (entity: JsonValue | undefined, key: string): boolean => {
  if (!isJsonObject(entity)) {
    return false;
  }
  const value = prop(entity, key);
  return value !== undefined && value !== null;
};

/** `usable_text?/1`: a string with a character that is not whitespace. */
export const usableText = (value: JsonValue | undefined): boolean =>
  typeof value === "string" && trim(value) !== "";

/** `usable_schema_value?/1`. */
// Each required property of a primary type is `name`, `headline` or
// `address`, so no input reaches this rule today, in Elixir either. It stays
// for a change of the required properties.
export const usableSchemaValue = (value: JsonValue | undefined): boolean => {
  if (typeof value === "string") {
    return usableText(value);
  }
  if (isJsonArray(value)) {
    return value.length > 0;
  }
  if (isJsonObject(value)) {
    return objectSize(value) > 0;
  }
  return value !== undefined && value !== null;
};

/** `Enum.uniq/1` for strings, in first-occurrence order. */
export const uniq = (values: ReadonlyArray<string>): ReadonlyArray<string> => [...new Set(values)];

/** The size of a JSON object (`map_size/1`). */
export const objectSize = (entity: JsonObject): number => Rec.keys(entity).length;

/** A string with its length in front: two different strings never give the same text. */
const quoted = (value: string): string => `"${value.length}:${value}`;

type EncodeTask = { readonly kind: "value"; readonly value: JsonValue } | string;

const valueTask = (value: JsonValue): EncodeTask => ({ kind: "value", value });

/** The tasks of one value: the text of a scalar, or the parts of a list or a map. */
const expand = (value: JsonValue): ReadonlyArray<EncodeTask> => {
  if (isJsonArray(value)) {
    return [
      "[",
      ...Arr.flatMap(value, (item, index) =>
        index === 0 ? [valueTask(item)] : [",", valueTask(item)],
      ),
      "]",
    ];
  }
  if (isJsonObject(value)) {
    const names: ReadonlyArray<string> = Rec.keys<string, JsonValue>(value);
    const keys: ReadonlyArray<string> = Arr.sort(names, Order.String);
    return [
      "{",
      ...Arr.flatMap(keys, (key: string, index: number): ReadonlyArray<EncodeTask> => [
        `${index === 0 ? "" : ","}${quoted(key)}:`,
        valueTask(prop(value, key) ?? null),
      ]),
      "}",
    ];
  }
  if (typeof value === "number") {
    // Elixir `1 == 1.0` holds, and `-0.0 == 0`. A JavaScript number has one form for each.
    return [Object.is(value, -0) ? "0" : String(value)];
  }
  return [typeof value === "string" ? quoted(value) : String(value)];
};

/**
 * A text that is equal for two JSON values exactly when Elixir `==` holds
 * for their decoded terms. Object keys are sorted, so the key order does
 * not matter. The encoder uses its own stack, so a deep value cannot
 * overflow the call stack.
 */
export const canonicalKey = (value: JsonValue): string => {
  const parts: Array<string> = [];
  const stack: Array<EncodeTask> = [valueTask(value)];
  while (stack.length > 0) {
    const task = stack.pop() ?? "";
    if (typeof task === "string") {
      parts.push(task);
    } else {
      // A loop in place of a spread: a large list can exceed the argument limit of a call.
      const tasks = expand(task.value);
      for (let index = tasks.length - 1; index >= 0; index -= 1) {
        stack.push(tasks[index] ?? "");
      }
    }
  }
  return Arr.join(parts, "");
};
