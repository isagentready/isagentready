/**
 * Size limits for values that a scanned site controls. A checker result keeps
 * such values in `observed`, `evidence`, `details_bindings`,
 * `recommendation_bindings` or `extra`. A value over a limit is cut, and the
 * truncation marker shows the cut.
 *
 * Each checker cuts a value with the limit of its kind (`limitText`,
 * `limitList`). The scanner then applies `limitCheckpoint` to each
 * checkpoint, so a value that a checker did not cut still has a bound.
 *
 * The Elixir checkers have no limits. The limits are a deliberate difference.
 * On the 33 276 checkpoints of the recorded golden set, the largest field is
 * 1.6 KB, the longest text 699 bytes, the longest list 16 items and the
 * deepest value 7 levels. No limit cuts a recorded value.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { byteSize } from "./elixir.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "./json.ts";
import { emptyRecord, setOwn } from "./record.ts";
import { truncateBytes } from "./text.ts";

/** The UTF-8 bytes of one text of each kind, without the marker, and the items of one list. */
export const siteValueLimits = {
  /** A URL, a path or a link target. */
  url: 2048,
  /** A free text: a header value, a description, a directive. */
  description: 1024,
  /** A short identifier: a type, a tool name, a media type, a version, an error code. */
  name: 256,
  /** An error text: a validation message, the reason of a fetch error. */
  errorText: 512,
  /** The items of one list, or the members of one object. */
  items: 50,
} as const;

export type SiteValueKind = Exclude<keyof typeof siteValueLimits, "items">;

/**
 * The limits of one checkpoint (or one training exposure check), over all of
 * its site fields together. `textBytes` counts the JSON bytes of each key
 * and each text, with quotes and escapes. With these limits the JSON of one
 * checkpoint stays under `checkpointJsonBytes`.
 */
export const structureLimits = {
  /** The depth of nested lists and objects. */
  depth: 8,
  /** The lists, objects and scalars of all site fields of one checkpoint. */
  nodes: 256,
  /** The JSON bytes of the keys and texts of all site fields of one checkpoint. */
  textBytes: 8192,
} as const;

/**
 * The bound on the JSON of one checkpoint: the site text, the nodes with
 * their punctuation and number digits, and the fixed text of the checker.
 * The bound holds when the keys of bindings and evidence are checker names:
 * at most `checkerKeyCount` keys of at most `checkerKeyBytes` bytes each. The
 * limit does not count these keys against the budget, so many keys could
 * pass the bound. The registry tests check both rules.
 */
export const checkpointJsonBytes = 24 * 1024;

/**
 * The bound on the JSON of one category result. The largest category (agent
 * protocols) has 30 checkpoints.
 */
export const categoryJsonBytes = 32 * checkpointJsonBytes;

/** The longest name that a checker uses as a key of bindings or evidence. */
export const checkerKeyBytes = 64;

/** The most checker names that one checkpoint uses as keys of bindings and evidence. */
export const checkerKeyCount = 32;

/** The marker at the end of a cut text, and the last item of a cut list or object. */
export const truncationMarker = "…[truncated]";

/** The text, cut to the limit of its kind, with the marker when it is longer. */
export const limitText = (value: string, kind: SiteValueKind): string => {
  const limit = siteValueLimits[kind];
  return byteSize(value) <= limit ? value : `${truncateBytes(value, limit)}${truncationMarker}`;
};

/** The first `items` texts, each cut to the limit of its kind, then the marker when the list is longer. */
export const limitList = (
  values: ReadonlyArray<string>,
  kind: SiteValueKind,
): ReadonlyArray<string> => {
  const kept = Arr.map(Arr.take(values, siteValueLimits.items), (value) => limitText(value, kind));
  return values.length > siteValueLimits.items ? [...kept, truncationMarker] : kept;
};

/** A JSON value from a site as a scalar: a text cut to its kind, a number or a boolean, else `null`. */
export const limitScalar = (
  value: JsonValue | undefined,
  kind: SiteValueKind,
): string | number | boolean | null => {
  if (typeof value === "string") {
    return limitText(value, kind);
  }
  return typeof value === "number" || typeof value === "boolean" ? value : null;
};

/** The budget of one checkpoint. The walk of each field takes from it. */
interface Budget {
  nodes: number;
  textBytes: number;
}

const newBudget = (): Budget => ({ nodes: 0, textBytes: 0 });

const shortEscapes: ReadonlySet<string> = new Set(['"', "\\", "\b", "\t", "\n", "\f", "\r"]);

/** The bytes that `JSON.stringify` adds to the UTF-8 bytes of one code point. */
const escapeBytes = (character: string): number => {
  if (shortEscapes.has(character)) {
    return 1;
  }
  if (character < " ") {
    return 5;
  }
  // A lone surrogate prints as `\udXXX`: 6 bytes in place of 3.
  return character.length === 1 && character >= "\ud800" && character <= "\udfff" ? 3 : 0;
};

/**
 * The JSON bytes of a text as `JSON.stringify` prints it: the quotes, the
 * UTF-8 bytes and the escapes. The walk calls it on a text of at most
 * `siteValueLimits.url` bytes.
 */
const jsonBytes = (value: string): number => {
  let size = 2 + byteSize(value);
  for (const character of value) {
    size += escapeBytes(character);
  }
  return size;
};

/**
 * A text within the text budget. The walk does not know the kind of a value,
 * so it applies the largest text limit (`url`). After the budget, a text is
 * the marker.
 */
const budgetText = (value: string, budget: Budget): string => {
  const limited = limitText(value, "url");
  const cost = jsonBytes(limited);
  if (budget.textBytes + cost > structureLimits.textBytes) {
    budget.textBytes = structureLimits.textBytes;
    return truncationMarker;
  }
  budget.textBytes += cost;
  return limited;
};

/** One step of the walk: a source value and the place for its limited copy. */
interface Step {
  readonly source: JsonValue;
  readonly depth: number;
  readonly place: (value: JsonValue) => void;
}

/** A list over the item limit keeps its first items, then the marker. */
const limitArray = (
  source: ReadonlyArray<JsonValue>,
  depth: number,
  steps: Array<Step>,
): Array<JsonValue> => {
  const kept = Math.min(source.length, siteValueLimits.items);
  const output: Array<JsonValue> = [];
  for (let index = 0; index < kept; index += 1) {
    output.push(null);
  }
  // The walk pops the last step first, so the steps go on the stack in reverse order.
  for (let index = kept - 1; index >= 0; index -= 1) {
    const item = source[index];
    if (item !== undefined) {
      steps.push({
        source: item,
        depth: depth + 1,
        place: (value) => {
          output[index] = value;
        },
      });
    }
  }
  if (source.length > kept) {
    output.push(truncationMarker);
  }
  return output;
};

/**
 * An object over the item limit keeps its first members, then a marker
 * member. With `checkerKeys`, the keys of the top object are names that the
 * checker chose (the keys of bindings and evidence). Such a key is cut to the
 * name limit but is never the marker, and it does not count against the text
 * budget, so a message keeps its placeholders.
 */
const limitObject = (
  source: { readonly [key: string]: JsonValue },
  depth: number,
  steps: Array<Step>,
  budget: Budget,
  checkerKeys: boolean,
): Record<string, JsonValue> => {
  const output = emptyRecord<JsonValue>();
  const entries = Rec.toEntries(source);
  const kept = Math.min(entries.length, siteValueLimits.items);
  const members: Array<Step> = [];
  for (let index = 0; index < kept; index += 1) {
    const entry = entries[index];
    if (entry !== undefined) {
      const key =
        checkerKeys && depth === 0
          ? limitText(entry[0], "name")
          : budgetText(limitText(entry[0], "name"), budget);
      setOwn(output, key, null);
      members.push({
        source: entry[1],
        depth: depth + 1,
        place: (value) => setOwn(output, key, value),
      });
    }
  }
  // The walk pops the last step first, so the members go on the stack in reverse order.
  steps.push(...Arr.reverse(members));
  if (entries.length > kept) {
    setOwn(output, truncationMarker, true);
  }
  return output;
};

/**
 * A copy of `value` within the limits, with the nodes and texts counted in
 * `budget`. The walk uses its own stack, so a deep value does not overflow
 * the call stack. A list or an object at the depth limit becomes the marker.
 * After the node limit, each value becomes the marker.
 */
const limitWithin = (value: JsonValue, budget: Budget, checkerKeys: boolean): JsonValue => {
  let result: JsonValue = null;
  const steps: Array<Step> = [
    {
      source: value,
      depth: 0,
      place: (limited) => {
        result = limited;
      },
    },
  ];
  for (let step = steps.pop(); step !== undefined; step = steps.pop()) {
    budget.nodes += 1;
    const { source, depth, place } = step;
    const container = isJsonArray(source) || isJsonObject(source);
    if (budget.nodes > structureLimits.nodes || (container && depth >= structureLimits.depth)) {
      place(truncationMarker);
    } else if (isJsonArray(source)) {
      place(limitArray(source, depth, steps));
    } else if (isJsonObject(source)) {
      place(limitObject(source, depth, steps, budget, checkerKeys));
    } else {
      place(typeof source === "string" ? budgetText(source, budget) : source);
    }
  }
  return result;
};

/** `value` within the limits of one checkpoint. */
export const limitJson = (value: JsonValue): JsonValue => limitWithin(value, newBudget(), false);

type Fields = { readonly [key: string]: JsonValue };

const limitFieldsWithin = (fields: Fields, budget: Budget): Fields => {
  const limited = limitWithin(fields, budget, true);
  return isJsonObject(limited) ? limited : {};
};

/** The site fields of a checkpoint, as they can appear on a checkpoint or a training check. */
interface SiteFields {
  readonly observed?: JsonValue | null | undefined;
  readonly evidence?: Fields | null | undefined;
  readonly details_bindings?: Fields | null | undefined;
  readonly recommendation_bindings?: Fields | null | undefined;
  readonly extra?: JsonValue | null | undefined;
}

/**
 * The value with each site field within the limits. The fields share one
 * budget. The bindings take from it first, so the values of a message stay
 * when a large `observed` value meets the limit. An absent or `null` field
 * stays as it is.
 */
export const limitCheckpoint = <A extends SiteFields>(value: A): A => {
  const budget = newBudget();
  const fields = (field: Fields | null | undefined): Fields | undefined =>
    field === undefined || field === null ? undefined : limitFieldsWithin(field, budget);
  const json = (field: JsonValue | null | undefined): JsonValue | undefined =>
    field === undefined || field === null ? undefined : limitWithin(field, budget, false);
  // The order of the calls is the order in which the fields take from the budget.
  const details = fields(value.details_bindings);
  const recommendation = fields(value.recommendation_bindings);
  const evidence = fields(value.evidence);
  const observed = json(value.observed);
  const extra = json(value.extra);
  return {
    ...value,
    ...(details === undefined ? {} : { details_bindings: details }),
    ...(recommendation === undefined ? {} : { recommendation_bindings: recommendation }),
    ...(evidence === undefined ? {} : { evidence }),
    ...(observed === undefined ? {} : { observed }),
    ...(extra === undefined ? {} : { extra }),
  };
};
