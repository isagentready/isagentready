/**
 * Shared fixtures of the extended protocol module tests.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../../src/json.ts";

/** A checkpoint with the given fields. The Elixir tests pass partial maps. */
export const checkpointWith = (
  fields: Partial<Checkpoint> & Pick<Checkpoint, "id">,
): Checkpoint => ({
  name: "",
  status: "skip",
  score: 0,
  max_score: 0,
  details: "",
  ...fields,
});

/** All keys and scalar values of a JSON value, joined, to search evidence for leaked text. */
export const textOf = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return "";
  }
  if (isJsonArray(value)) {
    return Arr.join(
      Arr.map(value, (item) => textOf(item)),
      " ",
    );
  }
  if (isJsonObject(value)) {
    return Arr.join(
      Arr.map(Rec.toEntries(value), ([key, item]) => `${key} ${textOf(item)}`),
      " ",
    );
  }
  return String(value);
};
