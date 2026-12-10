/**
 * The handlers of the owner outcome imports, timeline, interventions and
 * discoverability observations. They need a verified site with a current
 * proof (`:outcome_auth`).
 */
import type { StoredBatch } from "@isagentready/db/Discoverability";
import type { QueryError } from "@isagentready/db/Errors";
import type {
  DiscoverabilityObservationRow,
  MonitoredSiteRow,
  OutcomeImportBatchRow,
  OutcomeInterventionRow,
} from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { deleteObservationBatch, importObservations } from "@isagentready/discoverability/Imports";
import { probeSetManifest } from "@isagentready/discoverability/Manifest";
import { maxBodyBytes } from "@isagentready/discoverability/Payload";
import { envelopeMaxBytes } from "@isagentready/outcomes/envelope";
import {
  createIntervention,
  deleteImport,
  deleteIntervention,
  importCrawlerLog,
  importSearchConsole,
} from "@isagentready/outcomes/imports";
import { forSite } from "@isagentready/outcomes/timeline";
import { downcase } from "@isagentready/scanner/elixir";
import { formatIsoDate, parseIsoDate, parseIsoDateTime } from "@isagentready/scanner/iso8601";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { isoMicros } from "../../scans/time.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { isJsonMediaType, mediaType, readBody, readParams } from "../frame/body.ts";
import { authorizeMonitoringSite, bearerToken } from "../frame/monitoringAuth.ts";
import { errorFormat } from "../frame/negotiation.ts";
import { endpointError, jsonResponse, problem, requestPath } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";

/** `CsvLimits.crawler_log_max_bytes/0`. */
const CRAWLER_LOG_MAX_BYTES = 25 * 1024 * 1024;

/** The path where an owner imports observations of the probe set. */
const IMPORT_PATH = "/api/v1/monitoring/sites/{site_id}/discoverability-observations";

/** Authorizes a verified, unexpired monitored site before it runs an owner handler. */
const withVerifiedSite = <E, R>(
  siteId: string,
  run: (input: {
    readonly site: MonitoredSiteRow;
    readonly request: HttpServerRequest.HttpServerRequest;
    readonly path: string;
  }) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = requestPath(request.url);
    const site = yield* authorizeMonitoringSite(
      siteId,
      bearerToken(request.headers["authorization"]),
      "verified",
    );
    if (Option.isNone(site)) {
      return problem(path, 404, "not_found");
    }
    return yield* run({ site: site.value, request, path });
  });

const lastQueryValue = (url: Option.Option<URL>, key: string): string | undefined =>
  Option.match(url, {
    onNone: () => undefined,
    onSome: (parsed) => Option.getOrUndefined(Arr.last(parsed.searchParams.getAll(key))),
  });

const trimLeading = (value: string, prefix: string): string => {
  let result = value;
  while (Str.startsWith(prefix)(result)) {
    result = Str.slice(prefix.length)(result);
  }
  return result;
};

/** `OutcomeImportController.normalize_property/1`. */
const normalizeProperty = (property: string): string => {
  const withoutScheme = trimLeading(
    trimLeading(downcase(Str.trim(property)), "https://"),
    "http://",
  );
  const withoutTrailingSlash = Str.replace(/\/+$/u, "")(withoutScheme);
  return trimLeading(withoutTrailingSlash, "www.");
};

const provenanceOf = (sourceType: OutcomeImportBatchRow["source_type"]): string => {
  switch (sourceType) {
    case "search_console":
      return "owner_uploaded_search_console_csv";
    case "crawler_log":
      return "owner_uploaded_canonical_crawler_log";
    default: {
      const exhaustive: never = sourceType;
      return exhaustive;
    }
  }
};

/** `OutcomeImportController.import_response/2`. */
const importResponse = (batch: OutcomeImportBatchRow): HttpServerResponse.HttpServerResponse =>
  jsonResponse({
    id: batch.id,
    source_type: batch.source_type,
    status: batch.status,
    schema_version: batch.schema_version,
    source_date_from: batch.source_date_from,
    source_date_to: batch.source_date_to,
    source_timezone: batch.source_timezone,
    source_scope: batch.source_scope,
    accepted_rows: batch.accepted_rows,
    rejected_rows: batch.rejected_rows,
    unverified_rows: batch.unverified_rows,
    provenance: provenanceOf(batch.source_type),
    retention_expires_at: isoMicros(batch.retention_expires_at),
  });

/** Checks content-type, reads the raw upload capped at `maxBytes`, and rejects NUL bytes. */
const readOutcomeBody = (
  request: HttpServerRequest.HttpServerRequest,
  maxBytes: number,
  allowedTypes: ReadonlyArray<string>,
  path: string,
): Effect.Effect<Result.Result<Uint8Array, HttpServerResponse.HttpServerResponse>> =>
  Arr.some(allowedTypes, (allowed) => allowed === mediaType(request))
    ? Effect.map(readBody(request, maxBytes).pipe(Effect.result), (read) => {
        if (Result.isFailure(read)) {
          return Result.fail(problem(path, 422, "file_too_large"));
        }
        return read.success.includes(0)
          ? Result.fail(problem(path, 422, "invalid_encoding"))
          : Result.succeed(read.success);
      })
    : Effect.succeed(Result.fail(problem(path, 422, "unsupported_media_type")));

type OutcomeImportError =
  | { readonly _tag: "@isagentready/outcomes/OutcomeNotFound" }
  | { readonly _tag: "@isagentready/outcomes/CrawlerSourcesUnavailable" }
  | { readonly _tag: "@isagentready/outcomes/ImportRefused"; readonly reason: string }
  | QueryError;

const handleOutcomeImportResult = (
  imported: Result.Result<OutcomeImportBatchRow, OutcomeImportError>,
  path: string,
): Effect.Effect<HttpServerResponse.HttpServerResponse, QueryError> => {
  if (Result.isSuccess(imported)) {
    return Effect.succeed(importResponse(imported.success));
  }
  const failure = imported.failure;
  switch (failure._tag) {
    case "@isagentready/outcomes/OutcomeNotFound":
      return Effect.succeed(problem(path, 404, "not_found"));
    case "@isagentready/outcomes/CrawlerSourcesUnavailable":
      return Effect.succeed(problem(path, 503, "crawler_sources_unavailable"));
    case "@isagentready/outcomes/ImportRefused":
      return Effect.succeed(problem(path, 422, failure.reason));
    case "@isagentready/db/DatabaseError":
    case "@isagentready/db/LimitExceeded":
      return failure;
    default: {
      const exhaustive: never = failure;
      return exhaustive;
    }
  }
};

type NotFoundError =
  | { readonly _tag: "@isagentready/outcomes/OutcomeNotFound" }
  | { readonly _tag: "@isagentready/discoverability/DiscoverabilityNotFound" }
  | QueryError;

const deleteOwned = <R>(
  siteId: string,
  remove: (verifiedSiteId: string) => Effect.Effect<void, NotFoundError, R>,
) =>
  withVerifiedSite(siteId, ({ site, path }) =>
    Effect.gen(function* () {
      const deleted = yield* remove(site.id).pipe(Effect.result);
      if (Result.isSuccess(deleted)) {
        return HttpServerResponse.empty({ status: 204 });
      }
      const failure = deleted.failure;
      switch (failure._tag) {
        case "@isagentready/outcomes/OutcomeNotFound":
        case "@isagentready/discoverability/DiscoverabilityNotFound":
          return problem(path, 404, "not_found");
        case "@isagentready/db/DatabaseError":
        case "@isagentready/db/LimitExceeded":
          return yield* failure;
        default: {
          const exhaustive: never = failure;
          return exhaustive;
        }
      }
    }),
  );

const importSearchConsoleHandler = (siteId: string) =>
  withVerifiedSite(siteId, ({ site, request, path }) =>
    Effect.gen(function* () {
      const url = HttpServerRequest.toURL(request);
      const requestId = lastQueryValue(url, "request_id");
      const property = lastQueryValue(url, "property");
      if (requestId === undefined || property === undefined) {
        return problem(path, 422, "missing_required_parameter");
      }
      const body = yield* readOutcomeBody(
        request,
        envelopeMaxBytes,
        ["application/octet-stream"],
        path,
      );
      if (Result.isFailure(body)) {
        return body.failure;
      }
      const imported = yield* importSearchConsole({
        siteId: site.id,
        requestId,
        property: normalizeProperty(property),
        envelope: body.success,
      }).pipe(Effect.result);
      return yield* handleOutcomeImportResult(imported, path);
    }),
  );

const importCrawlerLogHandler = (siteId: string) =>
  withVerifiedSite(siteId, ({ site, request, path }) =>
    Effect.gen(function* () {
      const requestId = lastQueryValue(HttpServerRequest.toURL(request), "request_id");
      if (requestId === undefined) {
        return problem(path, 422, "missing_required_parameter");
      }
      const body = yield* readOutcomeBody(
        request,
        CRAWLER_LOG_MAX_BYTES,
        ["text/csv", "application/octet-stream"],
        path,
      );
      if (Result.isFailure(body)) {
        return body.failure;
      }
      const bytes = body.success;
      const imported = yield* importCrawlerLog({
        siteId: site.id,
        requestId,
        log: { size: bytes.length, chunks: Stream.make(bytes) },
      }).pipe(Effect.result);
      return yield* handleOutcomeImportResult(imported, path);
    }),
  );

const deleteOutcomeImportHandler = (siteId: string, batchId: string) =>
  deleteOwned(siteId, (verifiedId) => deleteImport(verifiedId, batchId));

const parseTimelineDate = (parsed: URL, key: string): string | undefined => {
  if (parsed.searchParams.has(`${key}[]`)) {
    return "0000-00-00";
  }
  const value = Option.getOrUndefined(Arr.last(parsed.searchParams.getAll(key)));
  if (value === undefined) {
    return undefined;
  }
  const date = parseIsoDate(value);
  return date.ok && date.date.year >= 0 ? formatIsoDate(date.date) : "0000-00-00";
};

const clampBatchId = (value: string): string => (value.length <= 36 ? value : "invalid");

const parseBatchIds = (parsed: URL): ReadonlyArray<string> | undefined => {
  const list = parsed.searchParams.getAll("batch_ids[]");
  if (list.length > 0) {
    return Arr.map(Arr.take(list, 10), clampBatchId);
  }
  const raw = Option.getOrUndefined(Arr.last(parsed.searchParams.getAll("batch_ids")));
  if (raw === undefined) {
    return undefined;
  }
  const items = Arr.filter(Str.split(raw, ","), (part) => part !== "");
  return Arr.map(Arr.take(items, 10), clampBatchId);
};

const timelineOptions = (url: Option.Option<URL>): Readonly<Record<string, unknown>> =>
  Option.match(url, {
    onNone: () => ({}),
    onSome: (parsed) => {
      const dateFrom = parseTimelineDate(parsed, "date_from");
      const dateTo = parseTimelineDate(parsed, "date_to");
      const batchIds = parseBatchIds(parsed);
      return {
        ...(dateFrom === undefined ? {} : { dateFrom }),
        ...(dateTo === undefined ? {} : { dateTo }),
        ...(batchIds === undefined ? {} : { batchIds }),
      };
    },
  });

const getOutcomeTimelineHandler = (siteId: string) =>
  withVerifiedSite(siteId, ({ site, request, path }) =>
    Effect.gen(function* () {
      const options = timelineOptions(HttpServerRequest.toURL(request));
      const result = yield* forSite(
        {
          kind: "management_token",
          siteId: site.id,
          tokenDigest: site.management_token_digest,
        },
        options,
      ).pipe(Effect.result);
      if (Result.isSuccess(result)) {
        return jsonResponse(result.success);
      }
      const failure = result.failure;
      switch (failure._tag) {
        case "@isagentready/outcomes/OutcomeNotFound":
          return problem(path, 404, "not_found");
        case "@isagentready/outcomes/TimelineRefused":
          return problem(path, 422, failure.reason);
        case "@isagentready/db/DatabaseError":
        case "@isagentready/db/LimitExceeded":
        case "@isagentready/db/ScanDocumentError":
          return yield* failure;
        default: {
          const exhaustive: never = failure;
          return exhaustive;
        }
      }
    }),
  );

const parseOccurredAt = (value: unknown): number | null => {
  if (!Predicate.isString(value)) {
    return null;
  }
  const parsed = parseIsoDateTime(value);
  if (!parsed.ok) {
    return null;
  }
  const micros = parsed.instant.micros;
  const millis = Number(micros >= 0n ? micros / 1000n : (micros - 999n) / 1000n);
  return Number.isSafeInteger(millis) && Option.isSome(DateTime.make(millis)) ? millis : null;
};

const textParam = (params: Readonly<Record<string, unknown>>, key: string): string => {
  const value = params[key];
  return Predicate.isString(value) ? value : "";
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const relatedScanAllowed = (
  websiteId: string,
  rawRelated: unknown,
): Effect.Effect<boolean, QueryError, Scanning> =>
  Effect.gen(function* () {
    if (rawRelated === undefined || rawRelated === null) {
      return true;
    }
    if (!Predicate.isString(rawRelated) || !UUID_PATTERN.test(rawRelated)) {
      return false;
    }
    const scan = yield* (yield* Scanning).getScan(Str.toLowerCase(rawRelated));
    return Option.isSome(scan) && scan.value.website_id === websiteId;
  });

const parseInterventionInput = (
  params: Readonly<Record<string, unknown>>,
  path: string,
): Result.Result<
  {
    readonly requestId: string;
    readonly occurredAt: number;
    readonly kind: string;
    readonly title: string;
    readonly relatedScanId: string | null;
  },
  HttpServerResponse.HttpServerResponse
> => {
  const occurredAt = parseOccurredAt(params["occurred_at"]);
  if (occurredAt === null) {
    return Result.fail(
      problem(path, 422, "invalid_intervention", {
        extra: { details: { occurred_at: ["can't be blank"] } },
      }),
    );
  }
  const rawRelated = params["related_scan_id"];
  return Result.succeed({
    requestId: textParam(params, "request_id"),
    occurredAt,
    kind: textParam(params, "kind"),
    title: textParam(params, "title"),
    relatedScanId: Predicate.isString(rawRelated) ? rawRelated : null,
  });
};

type CreateInterventionError =
  | { readonly _tag: "@isagentready/outcomes/OutcomeNotFound" }
  | { readonly _tag: "@isagentready/outcomes/InvalidIntervention"; readonly field: string }
  | QueryError;

const handleInterventionResult = (
  created: Result.Result<OutcomeInterventionRow, CreateInterventionError>,
  path: string,
): Effect.Effect<HttpServerResponse.HttpServerResponse, QueryError> => {
  if (Result.isSuccess(created)) {
    const event = created.success;
    return Effect.succeed(
      jsonResponse(
        {
          id: event.id,
          occurred_at: isoMicros(event.occurred_at),
          kind: event.kind,
          title: event.title,
          related_scan_id: event.related_scan_id,
          label: "intervention",
        },
        { status: 201 },
      ),
    );
  }
  const failure = created.failure;
  switch (failure._tag) {
    case "@isagentready/outcomes/OutcomeNotFound":
      return Effect.succeed(problem(path, 404, "not_found"));
    case "@isagentready/outcomes/InvalidIntervention":
      return Effect.succeed(
        problem(path, 422, "invalid_intervention", {
          extra: { details: { [failure.field]: ["is invalid"] } },
        }),
      );
    case "@isagentready/db/DatabaseError":
    case "@isagentready/db/LimitExceeded":
      return failure;
    default: {
      const exhaustive: never = failure;
      return exhaustive;
    }
  }
};

const createOutcomeInterventionHandler = (siteId: string) =>
  withVerifiedSite(siteId, ({ site, path }) =>
    Effect.gen(function* () {
      const params = yield* readParams;
      if (!(yield* relatedScanAllowed(site.website_id, params["related_scan_id"]))) {
        return problem(path, 404, "not_found");
      }
      const input = parseInterventionInput(params, path);
      if (Result.isFailure(input)) {
        return input.failure;
      }
      const created = yield* createIntervention(site.id, input.success).pipe(Effect.result);
      return yield* handleInterventionResult(created, path);
    }),
  );

const deleteOutcomeInterventionHandler = (siteId: string, interventionId: string) =>
  deleteOwned(siteId, (verifiedId) => deleteIntervention(verifiedId, interventionId));

export const outcomesHandlers: GroupLayer<"outcomes"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "outcomes",
  (group) =>
    group
      .handle("importSearchConsoleOutcomes", ({ params }) =>
        Effect.orDie(importSearchConsoleHandler(params.site_id)),
      )
      .handle("importCrawlerLogOutcomes", ({ params }) =>
        Effect.orDie(importCrawlerLogHandler(params.site_id)),
      )
      .handle("deleteOutcomeImport", ({ params }) =>
        Effect.orDie(deleteOutcomeImportHandler(params.site_id, params.batch_id)),
      )
      .handle("getOutcomeTimeline", ({ params }) =>
        Effect.orDie(getOutcomeTimelineHandler(params.site_id)),
      )
      .handle("createOutcomeIntervention", ({ params }) =>
        Effect.orDie(createOutcomeInterventionHandler(params.site_id)),
      )
      .handle("deleteOutcomeIntervention", ({ params }) =>
        Effect.orDie(deleteOutcomeInterventionHandler(params.site_id, params.intervention_id)),
      ),
);

/** `Enum.sort_by(&{&1.observed_at, &1.probe_key, &1.id})` of `DiscoverabilityObservationController`. */
const observationOrder: Order.Order<DiscoverabilityObservationRow> = Order.combineAll([
  Order.mapInput(Order.Number, (row: DiscoverabilityObservationRow) => row.observed_at),
  Order.mapInput(Order.String, (row: DiscoverabilityObservationRow) => row.probe_key),
  Order.mapInput(Order.String, (row: DiscoverabilityObservationRow) => row.id),
]);

/** `batch_response/1` of `DiscoverabilityObservationController`. */
const batchResponse = ({ batch, observations }: StoredBatch) => {
  const probeSetHash = Hex.encode(batch.probe_set_hash);
  return {
    id: batch.id,
    request_id: batch.request_id,
    schema_version: batch.schema_version,
    probe_set_version: batch.probe_set_version,
    probe_set_hash: probeSetHash,
    provider: batch.provider,
    model: batch.model,
    locale: batch.locale,
    provenance: batch.provenance,
    observation_count: batch.observation_count,
    experimental: true,
    included_in_score: false,
    causal_claim: false,
    inserted_at: isoMicros(batch.inserted_at),
    observations: Arr.map(Arr.sort(observations, observationOrder), (observation) => ({
      id: observation.id,
      batch_id: observation.batch_id,
      probe_set_version: batch.probe_set_version,
      probe_set_hash: probeSetHash,
      provider: observation.provider,
      model: observation.model,
      locale: observation.locale,
      probe_key: observation.probe_key,
      prompt_sha256: Hex.encode(observation.prompt_sha256),
      status: observation.status,
      position: observation.position,
      citation_url: observation.citation_url,
      answer_summary: observation.answer_summary,
      evidence_source: observation.evidence_source,
      evidence: observation.evidence,
      observed_at: isoMicros(observation.observed_at),
      provenance: observation.provenance,
      experimental: true,
      included_in_score: false,
      causal_claim: false,
      label: "observation",
    })),
  };
};

const readDiscoverabilityBody = (
  request: HttpServerRequest.HttpServerRequest,
  wantsJson: boolean,
): Effect.Effect<Result.Result<Uint8Array, HttpServerResponse.HttpServerResponse>> =>
  isJsonMediaType(request)
    ? Effect.map(readBody(request, maxBodyBytes).pipe(Effect.result), (read) =>
        Result.mapError(read, () => endpointError(413, "Request Entity Too Large", wantsJson)),
      )
    : Effect.succeed(Result.succeed(new Uint8Array()));

const importDiscoverability = (siteId: string) =>
  withVerifiedSite(siteId, ({ site, request, path }) =>
    Effect.gen(function* () {
      const wantsJson = errorFormat(request.headers["accept"]) === "json";
      const body = yield* readDiscoverabilityBody(request, wantsJson);
      if (Result.isFailure(body)) {
        return body.failure;
      }
      const imported = yield* importObservations(site.id, body.success).pipe(Effect.result);
      if (Result.isSuccess(imported)) {
        return jsonResponse(batchResponse(imported.success.stored), { status: 201 });
      }
      const failure = imported.failure;
      switch (failure._tag) {
        case "@isagentready/discoverability/DiscoverabilityNotFound":
          return problem(path, 404, "not_found");
        case "@isagentready/discoverability/ImportConflict":
          return problem(path, 409, "import_conflict");
        case "@isagentready/discoverability/ImportRefused":
          return failure.reason === "invalid_json"
            ? endpointError(400, "Bad Request", wantsJson)
            : problem(path, 422, failure.reason);
        case "@isagentready/db/DatabaseError":
        case "@isagentready/db/LimitExceeded":
          return yield* failure;
        default: {
          const exhaustive: never = failure;
          return exhaustive;
        }
      }
    }),
  );

const deleteDiscoverability = (siteId: string, batchId: string) =>
  deleteOwned(siteId, (verifiedId) => deleteObservationBatch(verifiedId, batchId));

export const discoverabilityHandlers: GroupLayer<"discoverability"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "discoverability",
  (group) =>
    group
      .handle("getDiscoverabilityProbeSet", () =>
        // `DiscoverabilityProbeSetController.show/2`.
        Effect.succeed(jsonResponse({ ...probeSetManifest(), import_path: IMPORT_PATH })),
      )
      .handle("importDiscoverabilityObservations", ({ params }) =>
        Effect.orDie(importDiscoverability(params.site_id)),
      )
      .handle("deleteDiscoverabilityObservationBatch", ({ params }) =>
        Effect.orDie(deleteDiscoverability(params.site_id, params.batch_id)),
      ),
);
