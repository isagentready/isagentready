import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { QueryError } from "./Errors.ts";
import { DiscoverabilityObservationBatchRow, DiscoverabilityObservationRow } from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** One normalized observation. The caller validates the payload. */
export interface ObservationInput {
  readonly provider: string;
  readonly model: string;
  readonly locale: string;
  readonly probeKey: string;
  readonly promptSha256: Uint8Array;
  readonly status: DiscoverabilityObservationRow["status"];
  readonly position: number | null;
  readonly citationUrl: string | null;
  readonly answerSummary: string | null;
  readonly evidenceSource: string;
  readonly evidence: string | null;
  readonly observedAt: number;
}

/** One normalized import. Port of the result of `normalize_payload/2`. */
export interface DiscoverabilityImport {
  readonly monitoredSiteId: string;
  readonly requestId: string;
  readonly probeSetVersion: string;
  readonly probeSetHash: Uint8Array;
  readonly probeSetSnapshot: unknown;
  readonly contentSha256: Uint8Array;
  readonly provider: string;
  readonly model: string;
  readonly locale: string;
  /** The provenance as JSON text. The batch and each observation store it. */
  readonly provenanceJson: string;
  readonly observations: Arr.NonEmptyReadonlyArray<ObservationInput>;
}

/** A batch with its observations. */
export interface StoredBatch {
  readonly batch: DiscoverabilityObservationBatchRow;
  readonly observations: ReadonlyArray<DiscoverabilityObservationRow>;
}

/**
 * The outcome of an import. Port of `persist/2` and `replay/3`. `NotFound`:
 * the site was not verified, or its ownership had expired, at the write.
 */
export type ImportResult =
  | { readonly _tag: "Created"; readonly stored: StoredBatch }
  | { readonly _tag: "Replayed"; readonly stored: StoredBatch }
  | { readonly _tag: "Conflict" }
  | { readonly _tag: "NotFound" };

const Domain = Schema.Struct({ domain: Schema.String });

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  /**
   * The site is verified and its ownership has not expired at `now`. Each
   * write puts this condition in its own statement, so an ownership that ends
   * between the read and the write cannot slip through.
   */
  const verifiedAt = (siteId: string, now: number) =>
    sql`EXISTS (SELECT 1 FROM monitored_sites WHERE id = ${siteId} AND status = 'verified'
          AND ownership_expires_at > ${now})`;

  /**
   * The website domain of a verified site whose ownership has not expired.
   * Port of `current_verified_site/1` with `Outcomes.authorize_verified_site/1`.
   */
  const verifiedDomain = (siteId: string): Effect.Effect<Option.Option<string>, QueryError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.map(
        db.first(
          "discoverability.verifiedDomain",
          Domain,
          sql`SELECT w.domain FROM monitored_sites AS m JOIN websites AS w ON w.id = m.website_id
                WHERE m.id = ${siteId} AND ${verifiedAt(siteId, now)}`,
        ),
        Option.map((row) => row.domain),
      ),
    );

  const batchQuery = (siteId: string, requestId: string, contentSha256: Uint8Array) =>
    sql`SELECT * FROM discoverability_observation_batches WHERE monitored_site_id = ${siteId}
          AND (request_id = ${requestId} OR content_sha256 = ${contentSha256})
        ORDER BY request_id = ${requestId} DESC`;

  const observationsOf = (batchId: string) =>
    sql`SELECT * FROM discoverability_observations WHERE batch_id = ${batchId} ORDER BY probe_key`;

  const load = (
    batch: DiscoverabilityObservationBatchRow,
  ): Effect.Effect<StoredBatch, QueryError> =>
    Effect.map(
      db.all("discoverability.load", DiscoverabilityObservationRow, observationsOf(batch.id)),
      (observations) => ({ batch, observations }),
    );

  /**
   * The existing batch of a request or of the same content. A request id with
   * other content is a conflict. Port of `replay/3`.
   */
  const replay = (
    siteId: string,
    requestId: string,
    contentSha256: Uint8Array,
  ): Effect.Effect<Option.Option<ImportResult>, QueryError> =>
    Effect.gen(function* () {
      const batches = yield* db.all(
        "discoverability.replay",
        DiscoverabilityObservationBatchRow,
        batchQuery(siteId, requestId, contentSha256),
      );
      const byRequest = Arr.findFirst(batches, (batch) => batch.request_id === requestId);
      const sameContent = (batch: DiscoverabilityObservationBatchRow) =>
        Hex.encode(batch.content_sha256) === Hex.encode(contentSha256);
      if (Option.isSome(byRequest)) {
        return sameContent(byRequest.value)
          ? Option.some({ _tag: "Replayed", stored: yield* load(byRequest.value) } as const)
          : Option.some({ _tag: "Conflict" } as const);
      }
      const byContent = Arr.findFirst(batches, sameContent);
      return Option.isSome(byContent)
        ? Option.some({ _tag: "Replayed", stored: yield* load(byContent.value) } as const)
        : Option.none();
    });

  /**
   * Stores a batch and its observations in one batch. A replay returns the
   * first batch, and a race resolves through the unique indexes.
   * Port of `persist/2`, `persist_new/2` and `recover_race/2`.
   */
  const persist = (input: DiscoverabilityImport): Effect.Effect<ImportResult, QueryError> =>
    Effect.gen(function* () {
      const replayed = yield* replay(input.monitoredSiteId, input.requestId, input.contentSha256);
      if (Option.isSome(replayed)) {
        return replayed.value;
      }
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const rows = yield* Effect.forEach(input.observations, (observation) =>
        Effect.map(random.uuidV4(), (observationId) => ({
          id: observationId,
          provider: observation.provider,
          model: observation.model,
          locale: observation.locale,
          probe_key: observation.probeKey,
          prompt_sha256: Hex.encode(observation.promptSha256),
          status: observation.status,
          position: observation.position,
          citation_url: observation.citationUrl,
          answer_summary: observation.answerSummary,
          evidence_source: observation.evidenceSource,
          evidence: observation.evidence,
          observed_at: observation.observedAt,
        })),
      );
      const list = yield* db.json(rows);
      const snapshot = yield* db.json(input.probeSetSnapshot);
      const results = yield* db.batch("discoverability.persist", [
        sql`INSERT INTO discoverability_observation_batches (id, monitored_site_id, request_id,
              schema_version, probe_set_version, probe_set_hash, probe_set_snapshot, content_sha256,
              provider, model, locale, provenance, observation_count, inserted_at, updated_at)
            SELECT ${id}, ${input.monitoredSiteId}, ${input.requestId}, '1', ${input.probeSetVersion},
              ${input.probeSetHash}, ${snapshot}, ${input.contentSha256}, ${input.provider},
              ${input.model}, ${input.locale}, json(${input.provenanceJson}), ${input.observations.length},
              ${now}, ${now}
            WHERE ${verifiedAt(input.monitoredSiteId, now)}
            ON CONFLICT DO NOTHING`,
        sql`INSERT INTO discoverability_observations (id, batch_id, monitored_site_id, provider, model,
              locale, probe_key, prompt_sha256, status, position, citation_url, answer_summary,
              evidence_source, evidence, observed_at, provenance, inserted_at, updated_at)
            SELECT j.value ->> 'id', ${id}, ${input.monitoredSiteId}, j.value ->> 'provider',
              j.value ->> 'model', j.value ->> 'locale', j.value ->> 'probe_key',
              unhex(j.value ->> 'prompt_sha256'), j.value ->> 'status', j.value ->> 'position',
              j.value ->> 'citation_url', j.value ->> 'answer_summary', j.value ->> 'evidence_source',
              j.value ->> 'evidence', j.value ->> 'observed_at', json(${input.provenanceJson}),
              ${now}, ${now}
            FROM json_each(${list}) AS j
            WHERE EXISTS (SELECT 1 FROM discoverability_observation_batches WHERE id = ${id})`,
        sql`SELECT * FROM discoverability_observation_batches WHERE id = ${id}`,
        observationsOf(id),
      ]);
      if (changed(results[2]) === 1) {
        return {
          _tag: "Created",
          stored: {
            batch: yield* db.decodeOne(
              "discoverability.persist",
              DiscoverabilityObservationBatchRow,
              results[2],
            ),
            observations: yield* db.decodeAll(
              "discoverability.persist",
              DiscoverabilityObservationRow,
              results[3],
            ),
          },
        } as const;
      }
      const raced = yield* replay(input.monitoredSiteId, input.requestId, input.contentSha256);
      if (Option.isSome(raced)) {
        return raced.value;
      }
      const verified = yield* verifiedDomain(input.monitoredSiteId);
      return Option.isSome(verified)
        ? ({ _tag: "Conflict" } as const)
        : ({ _tag: "NotFound" } as const);
    });

  /**
   * Deletes an owned batch and its observations while the site is verified.
   * Port of `delete_batch/2`.
   */
  const deleteBatch = (siteId: string, batchId: string): Effect.Effect<boolean, QueryError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.map(
        db.run(
          "discoverability.deleteBatch",
          sql`DELETE FROM discoverability_observation_batches WHERE id = ${batchId}
                AND monitored_site_id = ${siteId} AND ${verifiedAt(siteId, now)} RETURNING id`,
        ),
        (rows) => changed(rows) === 1,
      ),
    );

  /**
   * The newest observations of the range, at most `limit + 1`, so the caller
   * sees a truncation. Port of `Timeline.load_discoverability/3`.
   */
  const observationsInRange = (
    siteId: string,
    from: number,
    until: number,
    limit: number,
  ): Effect.Effect<ReadonlyArray<DiscoverabilityObservationRow>, QueryError> =>
    db.all(
      "discoverability.observationsInRange",
      DiscoverabilityObservationRow,
      sql`SELECT * FROM discoverability_observations WHERE monitored_site_id = ${siteId}
            AND observed_at >= ${from} AND observed_at < ${until}
          ORDER BY observed_at DESC, id DESC LIMIT ${limit + 1}`,
    );

  /** The batches of a site with the given ids, with one JSON parameter. */
  const batchesByIds = (
    siteId: string,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<DiscoverabilityObservationBatchRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(ids)) {
        return [];
      }
      const list = yield* db.json(ids);
      return yield* db.all(
        "discoverability.batchesByIds",
        DiscoverabilityObservationBatchRow,
        sql`SELECT * FROM discoverability_observation_batches WHERE monitored_site_id = ${siteId}
              AND id IN (SELECT value FROM json_each(${list}))`,
      );
    });

  return {
    verifiedDomain,
    replay,
    persist,
    deleteBatch,
    observationsInRange,
    batchesByIds,
  } as const;
});

/** Owner imports of discoverability observations. Port of `Isagentready.Discoverability`. */
export class Discoverability extends Context.Service<
  Discoverability,
  Effect.Success<typeof make>
>()("@isagentready/db/Discoverability") {
  static readonly layer: Layer.Layer<Discoverability, never, DatabaseServices> = Layer.effect(
    Discoverability,
    make,
  );
}
