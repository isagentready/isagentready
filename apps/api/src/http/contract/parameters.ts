/**
 * Parameter documentation that several operations of the contract share.
 */
import * as Schema from "effect/Schema";
import type { ParameterDoc } from "./operation.ts";

/** A path parameter that holds a UUID, such as `site_id` or `batch_id`. */
export const uuidPath = (name: string): ParameterDoc => ({
  name,
  in: "path",
  required: true,
  schema: Schema.String.annotate({ format: "uuid" }),
});

/** `page` and `per_page` of the ranking endpoints. */
export const pageParameters: ReadonlyArray<ParameterDoc> = [
  {
    name: "page",
    in: "query",
    schema: Schema.Int.annotate({ default: 1 }).check(Schema.isGreaterThanOrEqualTo(1)),
  },
  {
    name: "per_page",
    in: "query",
    schema: Schema.Int.annotate({ default: 25 }).check(
      Schema.isBetween({ minimum: 1, maximum: 100 }),
    ),
  },
];

/** The filter values of the ranking endpoints. */
export const GradeRange = Schema.Literals(["high", "mid", "low"]);
export const RankingCategory = Schema.Literals([
  "discovery",
  "search",
  "semantics",
  "protocols",
  "security",
]);
export const Industry = Schema.Literals([
  "e-commerce",
  "news",
  "tech",
  "education",
  "government",
  "finance",
  "telecom",
  "travel",
  "logistics",
  "weather",
  "real-estate",
  "health",
  "energy",
  "food",
  "sports",
  "jobs",
  "culture",
  "entertainment",
  "insurance",
  "utilities",
]);
export const RankingSort = Schema.Literals([
  "score_desc",
  "score_asc",
  "domain",
  "newest",
]).annotate({ default: "score_desc" });
