/**
 * One bound on the stored scan, before the page, the Markdown export and the
 * prompt export read it. A scan from the current scanner is already within
 * the limits of `@isagentready/scanner/site-values`. A stored document from
 * an older scanner, or a document that breaks the rules, gets the same
 * limits here:
 *
 * - The site fields of each checkpoint (`details_bindings`,
 *   `recommendation_bindings`, `observed`) share the budget of
 *   `limitCheckpoint`. `waf_info` and `training_exposure` get `limitJson`.
 * - The stored texts (`details`, `recommendation`, `why`, `code_example`)
 *   are cut at the limits of the page (`text.ts`). The longest catalog text
 *   has 511 code points, so the cut never changes a catalog text and its
 *   translation.
 */
import type {
  StoredCategory,
  StoredCheckpoint,
  StoredScan,
} from "@isagentready/report/stored-scan";
import { limitCheckpoint, limitJson } from "@isagentready/scanner/site-values";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { limits } from "./text.ts";

const decodeJson = Schema.decodeUnknownOption(Schema.Json);
const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

/** The ellipsis that ends a cut text. */
const ellipsis = "…";

/** Cuts a text at `max` code points. Unlike `boundedText`, it keeps each character as it is. */
const cut = (value: string, max: number): string => {
  const points = Arr.fromIterable(value);
  return points.length <= max ? value : `${Arr.join(Arr.take(points, max), "")}${ellipsis}`;
};

const cutNullable = (value: string | null, max: number): string | null =>
  value === null ? null : cut(value, max);

/** A JSON value within `limitJson`. A value that is not JSON stays as it is: the report drops it. */
const limitedJson = (value: unknown): unknown =>
  Option.match(decodeJson(value), { onNone: () => value, onSome: limitJson });

const boundCheckpoint = (checkpoint: StoredCheckpoint): StoredCheckpoint => {
  const details = Option.getOrUndefined(decodeFields(checkpoint.details_bindings));
  const recommendation = Option.getOrUndefined(decodeFields(checkpoint.recommendation_bindings));
  const observed = Option.getOrUndefined(decodeJson(checkpoint.observed));
  const limited = limitCheckpoint({
    details_bindings: details,
    recommendation_bindings: recommendation,
    observed,
  });
  return {
    ...checkpoint,
    ...(details === undefined ? {} : { details_bindings: limited.details_bindings }),
    ...(recommendation === undefined
      ? {}
      : { recommendation_bindings: limited.recommendation_bindings }),
    ...(observed === undefined ? {} : { observed: limited.observed }),
    ...(checkpoint.details === undefined
      ? {}
      : { details: cutNullable(checkpoint.details, limits.details) }),
    ...(checkpoint.recommendation === undefined
      ? {}
      : { recommendation: cutNullable(checkpoint.recommendation, limits.recommendation) }),
    ...(checkpoint.why === undefined ? {} : { why: cutNullable(checkpoint.why, limits.why) }),
    ...(checkpoint.code_example === undefined
      ? {}
      : { code_example: cutNullable(checkpoint.code_example, limits.codeExample) }),
  };
};

const boundCategory = (category: StoredCategory): StoredCategory => ({
  ...category,
  checkpoints: Arr.map(category.checkpoints, boundCheckpoint),
});

/** The stored scan within the limits of the scanner and the page. */
export const boundStoredScan = (scan: StoredScan): StoredScan => ({
  ...scan,
  categories: Arr.map(scan.categories, boundCategory),
  ...(scan.waf_info === undefined ? {} : { waf_info: limitedJson(scan.waf_info) }),
  ...(scan.training_exposure === undefined
    ? {}
    : { training_exposure: limitedJson(scan.training_exposure) }),
});
