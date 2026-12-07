/**
 * Port of `Isagentready.Scanning.CheckpointCatalog.Result`: a definition plus
 * the outcome of one scan checkpoint.
 *
 * The checkpoint can be a checker result or a stored JSON map. `reason_code`
 * and `observed` are optional. Their defaults are `"unspecified"` and `{}`.
 */
import * as Schema from "effect/Schema";
import { Bindings } from "../checkpoint.ts";
import { type Fields, fieldOf, isFields } from "../fields.ts";
import { interpolate } from "../messages.ts";
import type { Aggregate } from "./aggregate.ts";
import type { Definition } from "./definition.ts";

/** The failure part of a result, for a `fail` or `partial` status. */
export interface ResultFailure {
  readonly reason_code: unknown;
  readonly message: string | null;
  readonly observed: unknown;
  readonly expected: string | null;
}

/** The result shape: the definition and the outcome. */
export interface CheckpointResult extends Definition {
  readonly status: string;
  readonly score: unknown;
  readonly max_score: unknown;
  readonly applicable: boolean;
  readonly failure: ResultFailure | null;
  readonly score_impact: unknown;
  readonly priority: unknown;
  readonly aggregate: Aggregate | null;
}

/** `value || default` in Elixir: `nil` and `false` take the default. */
const orDefault = (value: unknown, fallback: unknown): unknown =>
  value === null || value === false ? fallback : value;

/** `field/2`: the value of the key, `null` when absent or `nil`. */
const field = fieldOf;

const isBindings = Schema.is(Bindings);

/**
 * The failure message: `details` with its bindings filled in. The port fills
 * all placeholders in one pass, so a binding value is never read as a
 * template (see `messages.ts`).
 */
const failureMessage = (checkpoint: Fields): string | null => {
  const details = field(checkpoint, "details");
  if (typeof details !== "string") {
    return null;
  }
  const bindings = orDefault(field(checkpoint, "details_bindings"), {});
  return isBindings(bindings) ? interpolate(details, bindings) : details;
};

/** `to_status/1`: a string status, else `"skip"`. */
const statusOf = (status: unknown): string => (typeof status === "string" ? status : "skip");

/** `build/3`: merges the scan outcome into a definition. */
export const buildResult = (
  definition: Definition,
  checkpoint: unknown,
  aggregate: Aggregate | null,
): CheckpointResult => {
  const record: Fields = isFields(checkpoint) ? checkpoint : {};
  const status = statusOf(field(record, "status"));
  const score = orDefault(field(record, "score"), 0);
  const maxScore = orDefault(field(record, "max_score"), 0);
  const failing = status === "fail" || status === "partial";
  return {
    ...definition,
    status,
    score,
    max_score: maxScore,
    applicable: status !== "skip" && typeof maxScore === "number" && maxScore > 0,
    failure: failing
      ? {
          reason_code: orDefault(field(record, "reason_code"), "unspecified"),
          message: failureMessage(record),
          observed: orDefault(field(record, "observed"), {}),
          expected: definition.expected ?? null,
        }
      : null,
    score_impact: field(record, "score_impact"),
    priority: field(record, "priority"),
    aggregate,
  };
};
