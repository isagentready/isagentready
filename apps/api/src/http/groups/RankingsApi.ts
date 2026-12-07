/**
 * The rankings endpoints: v1 with full summaries, v2 compact with one
 * readiness profile. Port of `Api.V1.ScanController.rankings/2` and
 * `Api.V2.RankingsController`.
 */
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import { open } from "../contract/jsonSchema.ts";
import { operation, tag } from "../contract/operation.ts";
import {
  GradeRange,
  Industry,
  pageParameters,
  RankingCategory,
  RankingSort,
} from "../contract/parameters.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";
import { CompactRankingsPage, RankingSummary } from "../contract/schemas/Rankings.ts";

/** The readiness profiles of the compact rankings. */
const RankingProfile = Schema.Literals([
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
]);

export class RankingsGroup extends HttpApiGroup.make("rankings")
  .annotateMerge(tag("Rankings"))
  .add(
    HttpApiEndpoint.get("getRankings", "/api/v1/rankings", {
      success: open(
        Schema.Struct({
          entries: Schema.optionalKey(Schema.Array(RankingSummary)),
          total: Schema.optionalKey(
            Schema.Int.annotate({ description: "Total number of ranked websites" }),
          ),
          page: Schema.optionalKey(Schema.Int),
          per_page: Schema.optionalKey(Schema.Int),
          total_pages: Schema.optionalKey(Schema.Int),
        }),
      ),
      error: [problemStatus(400), problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "getRankings",
        summary: "Get measured stable-core coverage rankings",
        description:
          "Returns a paginated list of available measured stable-core coverage results under their stored methodology versions. Supports filtering by grade range, category, and search.",
        parameters: [
          ...pageParameters,
          {
            name: "grade_range",
            in: "query",
            description: "Filter by grade range",
            schema: GradeRange,
          },
          {
            name: "search",
            in: "query",
            description: "Search by domain name",
            schema: Schema.String,
          },
          {
            name: "category",
            in: "query",
            description: "Sort rankings by category score",
            schema: RankingCategory,
          },
          {
            name: "industry",
            in: "query",
            description: "Filter rankings by industry slug",
            schema: Industry,
          },
          { name: "sort", in: "query", description: "Sort order", schema: RankingSort },
        ],
        responses: {
          200: { description: "Paginated rankings" },
          400: { description: "Search must be a string" },
          429: { description: "Rate limit exceeded" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getCompactRankings", "/api/v2/rankings", {
      success: CompactRankingsPage,
      error: problemStatus(400),
    }).annotateMerge(
      operation({
        operationId: "getCompactRankings",
        summary: "Get compact measured stable-core coverage rankings",
        description:
          "Returns paginated measured stable-core coverage summaries and one selected readiness profile without category or checkpoint bodies.",
        parameters: [
          ...pageParameters,
          { name: "grade_range", in: "query", schema: GradeRange },
          { name: "search", in: "query", schema: Schema.String },
          {
            name: "category",
            in: "query",
            description: "Sort by an overall category score. This does not sort by profile score.",
            schema: RankingCategory,
          },
          { name: "industry", in: "query", schema: Industry },
          { name: "sort", in: "query", schema: RankingSort },
          {
            name: "profile",
            in: "query",
            schema: RankingProfile.annotate({ default: "ai_search_visibility" }),
          },
        ],
        responses: {
          200: { description: "Compact paginated rankings" },
          400: { description: "Unknown profile identifier or non-string search" },
        },
      }),
    ),
  ) {}
