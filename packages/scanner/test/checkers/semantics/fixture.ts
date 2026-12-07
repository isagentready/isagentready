/**
 * Reads `elixir-results.json`, the output of `oracle.exs`: the Elixir result
 * of the semantics checker for each page of the Elixir tests and of
 * `extra-cases.json`. A message value of a checkpoint is `{"$text": index}`
 * into the `texts` list.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../../../src/json.ts";
import resultsText from "./elixir-results.json?raw";

interface OracleCase {
  readonly name: string;
  readonly html: string;
  readonly score: JsonValue;
  readonly maxScore: JsonValue;
  readonly checkpoints: ReadonlyArray<Readonly<Record<string, JsonValue>>>;
}

const decoded = decodeJson(resultsText);
const file = Result.isSuccess(decoded) && isJsonObject(decoded.success) ? decoded.success : {};
const texts = isJsonArray(file["texts"]) ? file["texts"] : [];

const expand = (value: JsonValue): JsonValue => {
  const index = isJsonObject(value) ? value["$text"] : undefined;
  return typeof index === "number" ? (texts[index] ?? null) : value;
};

const caseOf = (entry: JsonValue): ReadonlyArray<OracleCase> => {
  if (!isJsonObject(entry) || !isJsonObject(entry["result"])) {
    return [];
  }
  const { name, html } = entry;
  const result = entry["result"];
  const checkpoints = isJsonArray(result["checkpoints"]) ? result["checkpoints"] : [];
  return typeof name === "string" && typeof html === "string"
    ? [
        {
          name,
          html,
          score: result["score"] ?? null,
          maxScore: result["max_score"] ?? null,
          checkpoints: Arr.flatMap(checkpoints, (checkpoint) =>
            isJsonObject(checkpoint) ? [Rec.map(checkpoint, expand)] : [],
          ),
        },
      ]
    : [];
};

/** The oracle cases with the message values put back. */
export const oracleCases: ReadonlyArray<OracleCase> = Arr.flatMap(
  isJsonArray(file["cases"]) ? file["cases"] : [],
  caseOf,
);
