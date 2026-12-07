/**
 * Owner imports and deletes of discoverability observations. Port of
 * `Isagentready.Discoverability.import/2`, `delete_batch/2` and
 * `probe_set_manifest/0`.
 */
import { Discoverability, type StoredBatch } from "@isagentready/db/Discoverability";
import type { QueryError } from "@isagentready/db/Errors";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { sha256 } from "./Canonical.ts";
import { DiscoverabilityNotFound, ImportConflict, ImportRefused } from "./Errors.ts";
import { castUuid, checkParams, parseBody, type NormalizedImport } from "./Payload.ts";
import { PROBE_SET_HASH, PROBE_SET_VERSION, PROBES } from "./ProbeSets.ts";

/** The bytes of the probe set hash that each batch stores. */
const probeSetHash = Result.getOrElse(Hex.decode(PROBE_SET_HASH), () => new Uint8Array(0));

/** The snapshot of the probe set that each batch stores. Port of `ProbeSets.current().snapshot`. */
const probeSetSnapshot = { version: PROBE_SET_VERSION, probes: PROBES };

/** The result of an import: a new batch, or the batch of an earlier equal import. */
export interface ImportedBatch {
  readonly created: boolean;
  readonly stored: StoredBatch;
}

/** `div(micros, 1000)` rounded down: the data layer stores milliseconds. */
const millisOf = (micros: bigint): number => {
  const quotient = micros / 1000n;
  return Number(micros % 1000n < 0n ? quotient - 1n : quotient);
};

/** The data layer form of a normalized import. */
const persistInput = (siteId: string, normalized: NormalizedImport) =>
  Effect.gen(function* () {
    const observations = yield* Effect.forEach(normalized.observations, (observation) =>
      Effect.map(sha256(observation.probe.prompt), (promptSha256) => ({
        provider: normalized.provider,
        model: normalized.model,
        locale: normalized.locale,
        probeKey: observation.probe.key,
        promptSha256,
        status: observation.status,
        position: observation.position,
        citationUrl: observation.citationUrl,
        answerSummary: observation.answerSummary,
        evidenceSource: observation.evidenceSource,
        evidence: observation.evidence,
        observedAt: millisOf(observation.observedAtMicros),
      })),
    );
    const [first, ...rest] = observations;
    return {
      monitoredSiteId: siteId,
      requestId: normalized.requestId,
      probeSetVersion: PROBE_SET_VERSION,
      probeSetHash,
      probeSetSnapshot,
      contentSha256: yield* sha256(normalized.contentJson),
      provider: normalized.provider,
      model: normalized.model,
      locale: normalized.locale,
      provenanceJson: normalized.provenanceJson,
      observations: Arr.prepend(rest, first),
    };
  });

/**
 * Validates every observation, then stores the batch in one atomic write.
 * Port of `import/2`. The site must be verified with a current ownership,
 * both before the checks and in the write itself. An import with the same
 * request id and content, or with the same content, returns the first batch.
 * The same request id with other content fails with `ImportConflict`.
 *
 * Trigger: `POST /api/v1/monitoring/sites/:site_id/discoverability-observations`
 * with the raw request body. A retry is safe: the request id makes it idempotent.
 */
export const importObservations = (
  siteId: string,
  body: Uint8Array,
): Effect.Effect<
  ImportedBatch,
  DiscoverabilityNotFound | ImportRefused | ImportConflict | QueryError,
  Discoverability
> =>
  Effect.gen(function* () {
    const discoverability = yield* Discoverability;
    const payload = parseBody(body);
    if (Result.isFailure(payload)) {
      return yield* new ImportRefused({ reason: payload.failure });
    }
    const site = castUuid(siteId);
    if (site === undefined) {
      return yield* new DiscoverabilityNotFound();
    }
    const domain = yield* discoverability.verifiedDomain(site);
    if (Option.isNone(domain)) {
      return yield* new DiscoverabilityNotFound();
    }
    const now = yield* Clock.currentTimeMillis;
    const checked = checkParams(payload.success, domain.value, BigInt(now) * 1000n);
    if (Result.isFailure(checked)) {
      return yield* new ImportRefused({ reason: checked.failure });
    }
    const result = yield* discoverability.persist(yield* persistInput(site, checked.success));
    switch (result._tag) {
      case "Created":
        return { created: true, stored: result.stored };
      case "Replayed":
        return { created: false, stored: result.stored };
      case "Conflict":
        return yield* new ImportConflict();
      case "NotFound":
        return yield* new DiscoverabilityNotFound();
    }
  });

/**
 * Deletes one batch of the site and its observations. Port of `delete_batch/2`:
 * an unknown batch, a batch of another site, an id that is not a UUID and a
 * site that is not verified all give `DiscoverabilityNotFound`.
 *
 * Trigger: `DELETE /api/v1/monitoring/sites/:site_id/discoverability-observations/:batch_id`.
 * A retry after a success gives `DiscoverabilityNotFound`.
 */
export const deleteObservationBatch = (
  siteId: string,
  batchId: string,
): Effect.Effect<void, DiscoverabilityNotFound | QueryError, Discoverability> =>
  Effect.gen(function* () {
    const site = castUuid(siteId);
    const batch = castUuid(batchId);
    const deleted =
      site !== undefined &&
      batch !== undefined &&
      (yield* (yield* Discoverability).deleteBatch(site, batch));
    if (!deleted) {
      return yield* new DiscoverabilityNotFound();
    }
  });
