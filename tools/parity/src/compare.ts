/**
 * The field-by-field comparison of a TypeScript scan result with the
 * recorded Elixir result. Both are JSON values. The key order of an object
 * is not significant. A list of categories matches by `category`, a list of
 * checkpoints or checks by `id`, any other list by position.
 */
import { isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";

/** One field that differs. */
export interface Difference {
  /** The place of the field: `overall_score`, `categories.discovery`, `checkpoint 1.2`, `training te.3`, `profiles.ai_search_visibility`. */
  readonly scope: string;
  /** The checkpoint or check id, or `null` for a field outside a checkpoint. */
  readonly id: string | null;
  /** The first key under the scope, for example `status` or `observed`. */
  readonly field: string;
  /** The full path of the value inside the field, for example `observed.content_type`. */
  readonly path: string;
  readonly elixir: JsonValue | undefined;
  readonly port: JsonValue | undefined;
}

const keysOf = (value: { readonly [key: string]: JsonValue }): ReadonlyArray<string> =>
  Rec.keys(value);

const keyOf = (value: JsonValue, key: string): string | undefined => {
  const found = isJsonObject(value) ? value[key] : undefined;
  return typeof found === "string" ? found : undefined;
};

/** The key by which the items of a list match: `category` or `id`, when each item has it. */
const matchKey = (
  left: ReadonlyArray<JsonValue>,
  right: ReadonlyArray<JsonValue>,
): string | undefined =>
  Arr.findFirst(["category", "id"], (key) =>
    Arr.every([...left, ...right], (item) => keyOf(item, key) !== undefined),
  ).pipe((found) => (found._tag === "Some" ? found.value : undefined));

interface Place {
  readonly scope: string;
  readonly id: string | null;
  readonly field: string | null;
  readonly path: ReadonlyArray<string>;
}

const describe = (place: Place, elixir: JsonValue | undefined, port: JsonValue | undefined) => ({
  scope: place.scope,
  id: place.id,
  field: place.field ?? (place.path.length === 0 ? "value" : Arr.join(place.path, ".")),
  path: Arr.join(place.path, "."),
  elixir,
  port,
});

const isEqual = (left: JsonValue | undefined, right: JsonValue | undefined): boolean => {
  if (isJsonArray(left) && isJsonArray(right)) {
    return (
      left.length === right.length && Arr.every(left, (item, index) => isEqual(item, right[index]))
    );
  }
  if (isJsonObject(left) && isJsonObject(right)) {
    const keys = new Set([...keysOf(left), ...keysOf(right)]);
    return Arr.every([...keys], (key) => isEqual(left[key], right[key]));
  }
  return left === right;
};

/** The place of an item of a list that matches by `key`. */
const itemPlace = (place: Place, key: string, name: string): Place => {
  if (key === "category") {
    return { scope: `categories.${name}`, id: null, field: null, path: [] };
  }
  const training = place.scope === "training_exposure";
  return {
    scope: training ? `training ${name}` : `checkpoint ${name}`,
    id: name,
    field: null,
    path: [],
  };
};

const child = (place: Place, key: string): Place => ({
  ...place,
  field: place.field ?? key,
  path: [...place.path, key],
});

/** The item of `list` whose `key` is `name`. */
const itemNamed = (
  list: ReadonlyArray<JsonValue>,
  key: string,
  name: string,
): JsonValue | undefined =>
  Arr.findFirst(list, (item) => keyOf(item, key) === name).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

type Walk = (
  place: Place,
  elixir: JsonValue | undefined,
  port: JsonValue | undefined,
  out: Array<Difference>,
) => void;

const walkObject = (
  place: Place,
  elixir: { readonly [key: string]: JsonValue },
  port: { readonly [key: string]: JsonValue },
  out: Array<Difference>,
  walk: Walk,
): void => {
  const keys = new Set([...keysOf(elixir), ...keysOf(port)]);
  for (const key of [...keys].sort()) {
    const next =
      place.scope === "" ? { scope: key, id: null, field: null, path: [] } : child(place, key);
    walk(next, elixir[key], port[key], out);
  }
};

/** Walks the items of two lists that match by `key`. */
const walkNamedItems = (
  place: Place,
  key: string,
  elixir: ReadonlyArray<JsonValue>,
  port: ReadonlyArray<JsonValue>,
  out: Array<Difference>,
  walk: Walk,
): void => {
  const names = new Set(Arr.map([...elixir, ...port], (item) => keyOf(item, key) ?? ""));
  for (const name of names) {
    walk(
      itemPlace(place, key, name),
      itemNamed(elixir, key, name),
      itemNamed(port, key, name),
      out,
    );
  }
};

/** The key by which two lists at `place` match by name, or `undefined` for a positional pair. */
const namedListKey = (
  place: Place,
  elixir: JsonValue | undefined,
  port: JsonValue | undefined,
): string | undefined =>
  isJsonArray(elixir) && isJsonArray(port) && place.path.length <= 1
    ? matchKey(elixir, port)
    : undefined;

const asList = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  isJsonArray(value) ? value : [];

/** Each field of `port` that differs from `elixir`. */
const walk: Walk = (place, elixir, port, out) => {
  if (isEqual(elixir, port)) {
    return;
  }
  if (isJsonObject(elixir) && isJsonObject(port)) {
    walkObject(place, elixir, port, out, walk);
    return;
  }
  const key = namedListKey(place, elixir, port);
  if (key === undefined) {
    out.push(describe(place, elixir, port));
  } else {
    walkNamedItems(place, key, asList(elixir), asList(port), out, walk);
  }
};

/** Each field that differs between the recorded Elixir result and the port result. */
export const compareResults = (elixir: JsonValue, port: JsonValue): ReadonlyArray<Difference> => {
  const out: Array<Difference> = [];
  walk({ scope: "", id: null, field: null, path: [] }, elixir, port, out);
  return out;
};

/** A JSON value as text with the object keys in order, so the key order of the encoder does not count. */
export const canonicalJson = (value: JsonValue): string => {
  if (isJsonArray(value)) {
    return `[${Arr.join(Arr.map(value, canonicalJson), ",")}]`;
  }
  if (isJsonObject(value)) {
    const keys = Arr.sort(keysOf(value), (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return `{${Arr.join(
      Arr.map(keys, (key) => `${canonicalJson(key)}:${canonicalJson(value[key] ?? null)}`),
      ",",
    )}}`;
  }
  return typeof value === "string"
    ? `"${Str.replace(Str.replace(value, /\\/g, "\\\\"), /"/g, '\\"')}"`
    : String(value);
};
