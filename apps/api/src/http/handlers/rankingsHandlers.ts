/**
 * The compact rankings of API v2. Port of `Api.V2.RankingsController`.
 *
 * The page, the filters and the order come from closed lists: an unknown
 * value means the default, as in Phoenix. The query itself is
 * `Rankings.summaries` of `packages/db`.
 *
 * `GET /api/v1/rankings` returns the legacy shape of `serialize_scan/2`
 * for each scan, with the ranking headline and the v1 profiles of the
 * ranking projection. The categories and checkpoints come from the R2
 * document of each scan: at most 100 reads per page, 10 at a time.
 */
import {
  GRADE_RANGES,
  type GradeRange,
  type RankingOptions,
  type RankingSort,
  Rankings,
  type RankingSummary,
} from "@isagentready/db/Rankings";
import { legacyScan } from "@isagentready/report/v1";
import { categorySlugToId, industrySlugToName } from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { loadDocument, projectionBuilder } from "../../reports/builder.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { parsePositiveInt, type QueryParams, queryParams } from "../frame/params.ts";
import { jsonResponse, problem, requestPath } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";
import { currentColourBands } from "@isagentready/scanner/score-colours";

/** The score colours of the ranking: the colours of the current methodology version. */
const currentColours = currentColourBands;

const PROFILES = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
] as const;
type ProfileId = (typeof PROFILES)[number];

const SORTS: ReadonlyArray<RankingSort> = ["score_desc", "score_asc", "domain", "newest"];
const GRADE_RANGE_NAMES: ReadonlyArray<string> = Record.keys(GRADE_RANGES);

const isProfile = (value: string): value is ProfileId => Arr.contains(PROFILES, value);
const isSort = (value: string): value is RankingSort => Arr.contains(SORTS, value);
const isGradeRange = (value: string): value is GradeRange => Arr.contains(GRADE_RANGE_NAMES, value);

/**
 * `ranking_options/1` and the order rules of `rankings_order/3`: an unknown
 * category sorts by score, an unknown sort or grade range is the default.
 */
export const rankingOptions = (params: QueryParams): RankingOptions => {
  const category = params.text("category");
  const categoryId = category === undefined || category === "" ? null : categorySlugToId(category);
  const sort = params.text("sort") ?? "score_desc";
  const unknownCategory = categoryId === null && category !== undefined && category !== "";
  const gradeRange = params.text("grade_range");
  const industry = params.text("industry");
  const search = params.text("search");
  return {
    colours: currentColours,
    page: parsePositiveInt(params.text("page"), 1),
    perPage: Math.min(parsePositiveInt(params.text("per_page"), 25), 100),
    ...(categoryId === null ? {} : { category: categoryId }),
    sort: unknownCategory || !isSort(sort) ? "score_desc" : sort,
    ...(gradeRange !== undefined && isGradeRange(gradeRange) ? { gradeRange } : {}),
    ...(search === undefined ? {} : { search }),
    ...(industry === undefined || industry === ""
      ? {}
      : Option.match(Option.fromNullishOr(industrySlugToName(industry)), {
          onNone: () => ({}),
          onSome: (name) => ({ industry: name }),
        })),
  };
};

/** `compact_profile/2`: the score and the applicability of one stored profile, or `null`. */
const compactProfile = (results: unknown, profile: ProfileId): unknown => {
  if (!Predicate.isObject(results)) {
    return null;
  }
  const result = results[profile];
  if (!Predicate.isObject(result)) {
    return null;
  }
  // A profile of methodology 2027-01 has `state`; the published shape has a boolean `applicable`.
  const applicable =
    typeof result["applicable"] === "boolean"
      ? result["applicable"]
      : typeof result["state"] === "string"
        ? result["state"] === "scored"
        : null;
  return { id: profile, score: result["score"] ?? null, applicable };
};

const iso = (millis: number | null): string | null =>
  millis === null ? null : DateTime.formatIso(DateTime.makeUnsafe(millis));

const requestParams = Effect.map(
  Effect.service(HttpServerRequest.HttpServerRequest),
  (request) =>
    [
      requestPath(request.url),
      queryParams(
        Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("http://localhost/")),
      ),
    ] as const,
);

const searchProblem = (path: string) =>
  problem(path, 400, "bad_request", { detail: "search must be a string" });

/** The document reads of one page run 10 at a time. */
const DOCUMENT_CONCURRENCY = 10;

/**
 * The legacy shape of one ranked scan. A scan whose document is missing or
 * unreadable is left out of the page and logged; the other entries stay.
 */
const rankedEntry = (entry: RankingSummary) =>
  Effect.gen(function* () {
    if (entry.document_sha256 === null) {
      return Option.none();
    }
    const loaded = yield* loadDocument(entry.id, entry.document_sha256);
    return Option.some(
      legacyScan(
        projectionBuilder,
        {
          ...loaded.scan,
          overall_score: entry.ranking_overall_score,
          letter_grade: entry.ranking_letter_grade,
          profile_results: entry.ranking_v1_profile_results,
        },
        entry.domain,
        loaded.timing,
      ),
    );
  }).pipe(
    Effect.catchTag("@isagentready/db/ScanDocumentError", (error) =>
      Effect.as(
        Effect.logError("Ranked scan without a readable document").pipe(
          Effect.annotateLogs({ scan: entry.id, reason: error.reason }),
        ),
        Option.none(),
      ),
    ),
  );

/**
 * `rankings/2` of `Api.V1.ScanController`. `legacyScan` reads no benchmark
 * rates, so the page uses the builder without them.
 */
const fullRankings = Effect.gen(function* () {
  const [path, params] = yield* requestParams;
  if (params.param("search")._tag === "Structured") {
    return searchProblem(path);
  }
  const rankings = yield* Rankings;
  const page = yield* rankings.summaries(rankingOptions(params));
  const entries = yield* Effect.forEach(page.entries, rankedEntry, {
    concurrency: DOCUMENT_CONCURRENCY,
  });
  return jsonResponse({
    entries: Arr.getSomes(entries),
    total: page.total,
    page: page.page,
    per_page: page.perPage,
    total_pages: page.totalPages,
  });
});

const compactRankings = Effect.gen(function* () {
  const [path, params] = yield* requestParams;
  if (params.param("search")._tag === "Structured") {
    return searchProblem(path);
  }
  const requested = params.param("profile");
  const profile = requested._tag === "Absent" ? "ai_search_visibility" : params.text("profile");
  if (profile === undefined || !isProfile(profile)) {
    return problem(path, 400, "invalid_profile", {
      detail: `profile must be one of: ${Arr.join(PROFILES, ", ")}`,
    });
  }
  const rankings = yield* Rankings;
  const page = yield* rankings.summaries(rankingOptions(params));
  return jsonResponse({
    entries: Arr.map(page.entries, (entry) => ({
      domain: entry.domain,
      overall_score: entry.ranking_overall_score,
      letter_grade: entry.ranking_letter_grade,
      profile: compactProfile(entry.ranking_profile_results, profile),
      methodology_version: entry.methodology_version ?? "legacy",
      completed_at: iso(entry.completed_at),
    })),
    total: page.total,
    page: page.page,
    per_page: page.perPage,
    total_pages: page.totalPages,
  });
});

export const rankingsHandlers: GroupLayer<"rankings"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "rankings",
  (group) =>
    group
      .handle("getRankings", () => Effect.orDie(fullRankings))
      .handle("getCompactRankings", () => Effect.orDie(compactRankings)),
);
