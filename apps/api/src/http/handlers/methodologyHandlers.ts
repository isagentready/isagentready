/**
 * The methodology and checkpoint endpoints of API v2. Port of
 * `Api.V2.MethodologyController` and `Api.V2.CheckpointController`.
 *
 * The documents come from the checkpoint catalog of `packages/scanner`. The
 * aggregate rates of each checkpoint come from the latest published
 * benchmark snapshot (`Benchmarks.latestPublishedReport`). Phoenix keeps the
 * rates for 10 minutes in ETS; the Worker reads them once per request.
 */
import { isKnownVersion } from "@isagentready/scanner/checkpoint-catalog";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import {
  changelogWith202701,
  definitions202701,
  methodology202701Document,
  scoring202701,
  versionsWith202701,
} from "@isagentready/scanner/checkpoint-catalog-2027-01";
import { methodology202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { checkpointCatalog as catalog } from "../../reports/builder.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { inspectString } from "../frame/inspect.ts";
import { type QueryParams, queryParams } from "../frame/params.ts";
import { jsonResponse, problem, requestPath } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";

/** A dated version never changes: a CDN keeps it for a day. */
const VERSIONED_CACHE = "public, max-age=3600, s-maxage=86400";
/** The current version and the changelog change when a version ships. */
const CURRENT_CACHE = "public, max-age=300, s-maxage=300";
const CHECKPOINT_CACHE = "public, max-age=600, s-maxage=3600";

const FILTERS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["stage", ["find", "read", "act"]],
  ["strength", ["MUST", "SHOULD", "MAY"]],
];

const request = Effect.service(HttpServerRequest.HttpServerRequest);

const paramsOf = (incoming: HttpServerRequest.HttpServerRequest): QueryParams =>
  queryParams(
    Option.getOrElse(HttpServerRequest.toURL(incoming), () => new URL("http://localhost/")),
  );

export const unknownVersion = (path: string): HttpServerResponse.HttpServerResponse =>
  problem(path, 404, "unknown_methodology_version", {
    detail: `Supported versions: ${Arr.join(versionsWith202701, ", ")}`,
  });

/** `show/2` of the methodology controller. A version in the path or in the query is dated. */
const showMethodology = (pathVersion: string | undefined) =>
  Effect.gen(function* () {
    const incoming = yield* request;
    const query = paramsOf(incoming);
    // A structured `version[]` is a version that no catalog knows, as in Phoenix.
    if (pathVersion === undefined && query.param("version")._tag === "Structured") {
      return unknownVersion(requestPath(incoming.url));
    }
    const version = pathVersion ?? query.text("version");
    const base = yield* catalog;
    const document =
      (version ?? methodologyVersion) === methodology202701
        ? Result.succeed(methodology202701Document(base))
        : base.methodology(version ?? null);
    return Result.match(document, {
      onFailure: () => unknownVersion(requestPath(incoming.url)),
      onSuccess: (body) =>
        jsonResponse(body, {
          headers: { "cache-control": version === undefined ? CURRENT_CACHE : VERSIONED_CACHE },
        }),
    });
  });

const scoring = (version: string) =>
  Effect.gen(function* () {
    const incoming = yield* request;
    const base = yield* catalog;
    const document =
      version === methodology202701 ? Result.succeed(scoring202701(base)) : base.scoring(version);
    return Result.match(document, {
      onFailure: () => unknownVersion(requestPath(incoming.url)),
      onSuccess: (body) => jsonResponse(body, { headers: { "cache-control": VERSIONED_CACHE } }),
    });
  });

const changelogResponse = jsonResponse(
  { current_version: methodologyVersion, versions: changelogWith202701() },
  { headers: { "cache-control": CURRENT_CACHE } },
);

/** `version/1` of the checkpoint controller: a string version must be known. */
const versionOf = (params: QueryParams): Result.Result<string, "unknown_version"> => {
  const version = params.text("version");
  if (version === undefined) {
    return Result.succeed(methodologyVersion);
  }
  return version === methodology202701 || isKnownVersion(version)
    ? Result.succeed(version)
    : Result.fail("unknown_version");
};

/** `validate_filters/1`: the first filter whose value is not a non-empty allowed string. */
const invalidFilter = (
  params: QueryParams,
): Option.Option<readonly [string, ReadonlyArray<string>]> =>
  Arr.findFirst(FILTERS, ([name, allowed]) => {
    const value = params.param(name);
    return value._tag === "Structured" || (value._tag === "Text" && !allowed.includes(value.value));
  });

const listCheckpoints = Effect.gen(function* () {
  const incoming = yield* request;
  const path = requestPath(incoming.url);
  const params = paramsOf(incoming);
  const version = versionOf(params);
  if (Result.isFailure(version)) {
    return unknownVersion(path);
  }
  const invalid = invalidFilter(params);
  if (Option.isSome(invalid)) {
    const [name, allowed] = invalid.value;
    return problem(path, 400, "invalid_filter", {
      detail: `${name} must be one of: ${Arr.join(allowed, ", ")}`,
    });
  }
  const current = yield* catalog;
  const filter = {
    stage: params.text("stage") ?? null,
    strength: params.text("strength") ?? null,
    category: params.text("category") ?? null,
    ar: params.text("ar") ?? null,
    includeRetired: ["true", "1"].includes(params.text("include_retired") ?? ""),
  };
  const definitions =
    version.success === methodology202701
      ? Arr.filter(
          definitions202701(current, filter.includeRetired),
          (definition) =>
            (filter.stage === null || definition.stage === filter.stage) &&
            (filter.strength === null || definition.strength === filter.strength) &&
            (filter.category === null || definition.category === filter.category) &&
            (filter.ar === null || Arr.contains(definition.ar_practice_ids, filter.ar)),
        )
      : current.list({ version: version.success, ...filter });
  return jsonResponse(
    {
      methodology_version: version.success,
      count: definitions.length,
      checkpoints: Arr.map(definitions, (definition) => ({
        ...definition,
        aggregate: current.aggregate(definition.id),
      })),
    },
    { headers: { "cache-control": CHECKPOINT_CACHE } },
  );
});

/** The `404` of an unknown checkpoint id. `quoted` is the id as Elixir `inspect/1` shows it. */
export const checkpointNotFound = (
  path: string,
  quoted: string,
): HttpServerResponse.HttpServerResponse =>
  problem(path, 404, "checkpoint_not_found", { detail: `No checkpoint has the id ${quoted}` });

const getCheckpoint = (id: string) =>
  Effect.gen(function* () {
    const incoming = yield* request;
    const path = requestPath(incoming.url);
    const version = versionOf(paramsOf(incoming));
    if (Result.isFailure(version)) {
      return unknownVersion(path);
    }
    const current = yield* catalog;
    const found =
      version.success === methodology202701
        ? Arr.findFirst(
            definitions202701(current, true),
            (definition) => definition.id === id || definition.legacy_id === id,
          )
        : undefined;
    if (found !== undefined && found._tag === "Some") {
      return jsonResponse(
        { ...found.value, aggregate: current.aggregate(found.value.id) },
        { headers: { "cache-control": CHECKPOINT_CACHE } },
      );
    }
    return Result.match(
      current.lookup(id, version.success === methodology202701 ? null : version.success),
      {
        onSuccess: (definition) =>
          jsonResponse(
            { ...definition, aggregate: current.aggregate(definition.id) },
            { headers: { "cache-control": CHECKPOINT_CACHE } },
          ),
        onFailure: (error) => {
          switch (error.reason) {
            case "unknown_version":
              return unknownVersion(path);
            case "not_found":
              return checkpointNotFound(path, inspectString(id));
            case "not_in_version":
              return problem(path, 404, "checkpoint_not_in_version", {
                detail: `The checkpoint ${inspectString(id)} is not part of the requested version`,
              });
            default: {
              const exhaustive: never = error.reason;
              return exhaustive;
            }
          }
        },
      },
    );
  });

export const methodologyHandlers: GroupLayer<"methodology"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "methodology",
  (group) =>
    group
      .handle("listCheckpoints", () => Effect.orDie(listCheckpoints))
      .handle("getCheckpoint", ({ params }) => Effect.orDie(getCheckpoint(params.id)))
      .handle("getMethodology", () => Effect.orDie(showMethodology(undefined)))
      .handle("getMethodologyChangelog", () => Effect.succeed(changelogResponse))
      .handle("getMethodologyVersion", ({ params }) =>
        Effect.orDie(showMethodology(params.version)),
      )
      .handle("getScoringPolicy", ({ params }) => Effect.orDie(scoring(params.version))),
);
