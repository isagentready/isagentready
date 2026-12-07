import * as Str from "effect/String";

/**
 * The schema annotations that pass into the JSON Schema of the contract:
 * each `x-` extension, and three keywords that Effect does not produce.
 */
const PASSED_KEYWORDS: ReadonlySet<string> = new Set([
  "deprecated",
  "uniqueItems",
  "maxProperties",
]);

export const includeAnnotationKey = (key: string): boolean =>
  Str.startsWith("x-")(key) || PASSED_KEYWORDS.has(key);
