/**
 * Port of `Isagentready.Discoverability.ImportTest`, `ProbeRunnerPayloadTest`,
 * and `SchemaTest`. `test/probe-sets.test.ts` ports `ProbeSetsTest`.
 */
import { Discoverability } from "@isagentready/db/Discoverability";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { buildObservationPayload } from "../../../apps/web/public/tools/discoverability-probe.mjs";
import { DiscoverabilityNotFound, ImportConflict, ImportRefused } from "../src/Errors.ts";
import { deleteObservationBatch, importObservations } from "../src/Imports.ts";
import { LIMITS, probeSetManifest } from "../src/Manifest.ts";
import { PROBE_SET_HASH, PROBE_SET_VERSION, PROBES } from "../src/ProbeSets.ts";

const layer = withDatabase(Layer.merge(Discoverability.layer, Scanning.layer));
const encoder = new TextEncoder();

/** 2026-12-02T12:00:00Z, the time of each test. */
const now = Date.UTC(2026, 11, 2, 12);

const iso = (offsetSeconds: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(now + offsetSeconds * 1000));

type Json = Schema.Json;
type JsonObject = { readonly [key: string]: Json };

/** The innermost value of a deep provenance. */
const leaf: Json = "value";

const observation = (citationUrl: string): JsonObject => ({
  probe_key: "developer_discovery",
  status: "found",
  position: 1,
  citation_url: citationUrl,
  answer_summary: "The official developer entry point was found.",
  evidence_source: "provider_citation",
  evidence: "The result cited the official developer page.",
  observed_at: iso(-60),
});

interface Payload {
  readonly [key: string]: Json;
  readonly provenance: JsonObject;
  readonly observations: ReadonlyArray<JsonObject>;
}

const validPayload = (
  citationUrl: string,
  requestId = "4d0e6c33-7f44-4a5c-9e1d-2b3c4d5e6f70",
): Payload => ({
  request_id: requestId,
  schema_version: "1",
  provider: "provider-neutral-export",
  model: "agent-search-v1",
  locale: "en",
  provenance: { export_id: "export-123", collector: "manual-test" },
  observations: [observation(citationUrl)],
});

const withObservation = (
  payload: Payload,
  change: JsonObject | ((value: JsonObject) => JsonObject),
) => ({
  ...payload,
  observations: Arr.map(payload.observations, (value, index) =>
    index > 0 ? value : typeof change === "function" ? change(value) : { ...value, ...change },
  ),
});

/** Imports a payload as the JSON text of a request body. */
const importJson = (siteId: string, payload: Json) =>
  Effect.flatMap(Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(payload), (text) =>
    importObservations(siteId, encoder.encode(text)),
  );

const count = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return rows[0]?.["n"];
  });

const outcomeOf = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, never, R> =>
  Effect.match(effect, {
    onSuccess: () => "ok",
    onFailure: (error) => {
      if (Schema.is(ImportRefused)(error)) return error.reason;
      if (Schema.is(ImportConflict)(error)) return "import_conflict";
      return Schema.is(DiscoverabilityNotFound)(error) ? "not_found" : "other";
    },
  });

const verifiedSite = (domain: string) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    return yield* monitoredSite((yield* website(domain)).id);
  });

describe("importObservations", () => {
  it.effect("imports one fully validated batch and stamps immutable non-scored semantics", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-import.example.com");
      const payload = validPayload("https://discoverability-import.example.com/developers");
      const imported = yield* importJson(site, payload);
      const { batch, observations } = imported.stored;
      expect(imported.created).toBe(true);
      expect(batch.probe_set_version).toBe(PROBE_SET_VERSION);
      expect(Hex.encode(batch.probe_set_hash)).toBe(PROBE_SET_HASH);
      expect(batch.probe_set_snapshot).toEqual({ version: PROBE_SET_VERSION, probes: PROBES });
      expect([batch.experimental, batch.included_in_score, batch.causal_claim]).toEqual([1, 0, 0]);
      expect(observations).toHaveLength(1);
      const [stored] = observations;
      expect(stored?.provider).toBe("provider-neutral-export");
      expect(stored?.model).toBe("agent-search-v1");
      expect(stored?.locale).toBe("en");
      expect(stored?.probe_key).toBe("developer_discovery");
      expect(stored?.observed_at).toBe(now - 60_000);
      expect([stored?.experimental, stored?.included_in_score, stored?.causal_claim]).toEqual([
        1, 0, 0,
      ]);

      const replay = { ...payload, request_id: "0f6a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b" };
      const replayed = yield* importJson(site, replay);
      expect(replayed.created).toBe(false);
      expect(replayed.stored.batch.id).toBe(batch.id);
      expect(replayed.stored.batch.request_id).toBe(batch.request_id);
      expect(Hex.encode(replayed.stored.batch.probe_set_hash)).toBe(
        Hex.encode(batch.probe_set_hash),
      );

      const conflicting = withObservation(payload, { answer_summary: "Different result" });
      expect(yield* outcomeOf(importJson(site, conflicting))).toBe("import_conflict");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reloads ownership from the database before importing", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-current-owner.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site}`;
      const payload = validPayload("https://discoverability-current-owner.example.com");
      expect(yield* outcomeOf(importJson(site, payload))).toBe("not_found");
      expect(yield* count("discoverability_observation_batches")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "rejects unknown fields, secrets, invalid URLs, and excessive future timestamps atomically",
    () =>
      Effect.gen(function* () {
        const site = yield* verifiedSite("example.com");
        const valid = validPayload("https://docs.example.com/agents");
        const invalid: ReadonlyArray<Json> = [
          { ...valid, unexpected: true },
          withObservation(valid, { unexpected: true }),
          withObservation(valid, { probe_key: "unknown" }),
          withObservation(valid, { status: "unknown" }),
          { ...valid, provenance: { api_key: "secret" } },
          withObservation(valid, { answer_summary: "Bearer abc123" }),
          withObservation(valid, { citation_url: "https://evil-example.com" }),
          withObservation(valid, { citation_url: "https://user:pass@example.com" }),
          withObservation(valid, { observed_at: iso(600) }),
        ];
        const outcomes = yield* Effect.forEach(invalid, (payload) =>
          outcomeOf(importJson(site, payload)),
        );
        expect(outcomes).toEqual([
          "unknown_key",
          "unknown_key",
          "unknown_probe_key",
          "invalid_status",
          "secret_material_rejected",
          "secret_material_rejected",
          "invalid_citation_url",
          "invalid_citation_url",
          "observed_at_too_far_in_future",
        ]);
        expect(yield* count("discoverability_observation_batches")).toBe(0);
        expect(yield* count("discoverability_observations")).toBe(0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("classifies only normalized secret keys and parses URL credential parameters", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("secret-boundary.example.com");
      const valid = validPayload("https://secret-boundary.example.com");
      const secrets: ReadonlyArray<Json> = [
        { ...valid, provenance: { token: "value" } },
        { ...valid, provenance: { sessionToken: "value" } },
        { ...valid, provenance: { "refresh-token": "value" } },
        { ...valid, provenance: { client_secret: "value" } },
        { ...valid, provenance: { privateKey: "value" } },
        withObservation(valid, { evidence: "session_token=abc123" }),
        withObservation(valid, {
          citation_url: "https://secret-boundary.example.com/?session_token=abc123",
        }),
        withObservation(valid, {
          citation_url: "https://secret-boundary.example.com/#client_secret=abc123",
        }),
        withObservation(valid, {
          citation_url: "https://secret-boundary.example.com/?note=Bearer%20abc123",
        }),
      ];
      const outcomes = yield* Effect.forEach(secrets, (payload) =>
        outcomeOf(importJson(site, payload)),
      );
      expect(Arr.every(outcomes, (outcome) => outcome !== "ok")).toBe(true);

      const benign = withObservation(
        {
          ...valid,
          provenance: { cookie_policy_version: "2", authorization_document_version: "1" },
        },
        {
          citation_url:
            "https://secret-boundary.example.com/?cookie_policy_version=2#section=developers",
          evidence: "The cookie policy and authorization document are public.",
        },
      );
      expect(yield* outcomeOf(importJson(site, benign))).toBe("ok");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("enforces named import and evidence bounds before opening a transaction", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-bounds.example.com");
      const valid = validPayload("https://discoverability-bounds.example.com");
      const tooMany = {
        ...valid,
        observations: Arr.makeBy(LIMITS.max_observations + 1, () => valid.observations[0] ?? null),
      };
      const oversized = withObservation(valid, {
        evidence: Str.padEnd(LIMITS.max_evidence_bytes + 1, "x")(""),
      });
      expect(yield* outcomeOf(importJson(site, tooMany))).toBe("too_many_observations");
      expect(yield* outcomeOf(importJson(site, oversized))).toBe("evidence_too_large");
      expect(yield* count("discoverability_observation_batches")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("preflights raw payload size, node count, and depth before normalization", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-preflight.example.com");
      const valid = validPayload("https://discoverability-preflight.example.com");
      const oversized = { ...valid, padding: Str.padEnd(70_000, "x")("") };
      const tooManyNodes = {
        ...valid,
        provenance: Rec.fromEntries(Arr.makeBy(400, (index) => [`benign_${index + 1}`, index])),
      };
      const tooDeep = {
        ...valid,
        provenance: Arr.reduce(Arr.range(1, 30), leaf, (child, index): Json => ({
          [`level_${index}`]: child,
        })),
      };
      const outcomes = yield* Effect.forEach([oversized, tooManyNodes, tooDeep], (payload) =>
        outcomeOf(importJson(site, payload)),
      );
      expect(outcomes).toEqual(["payload_too_large", "payload_too_large", "payload_too_deep"]);
      expect(yield* count("discoverability_observation_batches")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("validates every observation before persisting any row", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-atomic.example.com");
      const valid = validPayload("https://discoverability-atomic.example.com");
      const [first] = valid.observations;
      const invalidSecond = {
        ...first,
        probe_key: "brand_discovery",
        citation_url: "https://evil-discoverability-atomic.example.net",
      };
      const payload = { ...valid, observations: [first ?? null, invalidSecond] };
      expect(yield* outcomeOf(importJson(site, payload))).toBe("invalid_citation_url");
      expect(yield* count("discoverability_observation_batches")).toBe(0);
      expect(yield* count("discoverability_observations")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  const isPublicExport = publicExportMarker["../../../.public-export"] !== undefined;

  it.effect.skipIf(isPublicExport)("accepts the payload of the probe runner", () =>
    Effect.gen(function* () {
      // Port of `ProbeRunnerPayloadTest`: the runner test builds this fixture.
      const text =
        runnerFixtures[
          "../../../assets/scripts/fixtures/discoverability_probe_runner_payload.json"
        ] ?? "";
      const payload = yield* Schema.decodeEffect(Schema.fromJsonString(RunnerPayload))(text);
      yield* TestClock.setTime(now);
      const site = yield* monitoredSite((yield* website(payload.provenance.domain)).id);
      expect(payload.provenance.probe_set_version).toBe(PROBE_SET_VERSION);
      expect(payload.provenance.probe_set_hash).toBe(PROBE_SET_HASH);
      // The runner drops an answer URL with a secret-like path segment.
      expect(Str.includes("sk-learn")(text)).toBe(false);
      const imported = yield* importObservations(site, encoder.encode(text));
      expect(imported.stored.batch.observation_count).toBe(payload.observations.length);
      expect(
        Rec.fromEntries(
          Arr.map(imported.stored.observations, (row) => [row.probe_key, row.status]),
        ),
      ).toEqual({
        brand_discovery: "found",
        developer_discovery: "found",
        recommendation_presence: "error",
      });
    }).pipe(Effect.provide(layer)),
  );
});

const RunnerPayload = Schema.Struct({
  provenance: Schema.Struct({
    domain: Schema.String,
    probe_set_version: Schema.String,
    probe_set_hash: Schema.String,
  }),
  observations: Schema.Array(Schema.Unknown),
});

const publicExportMarker = import.meta.glob<string>("../../../.public-export", {
  query: "?raw",
  import: "default",
  eager: true,
});

const runnerFixtures = import.meta.glob<string>(
  [
    "../../../assets/scripts/fixtures/discoverability_probe_runner_payload.json",
    "../../../assets/scripts/fixtures/discoverability_probe_set.json",
  ],
  { query: "?raw", import: "default", eager: true },
);

describe("deleteObservationBatch", () => {
  it.effect("deletes only an owned, well-formed batch and cascades private site data", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("discoverability-delete.example.com");
      const other = yield* verifiedSite("discoverability-other.example.com");
      const imported = yield* importJson(
        site,
        validPayload("https://discoverability-delete.example.com"),
      );
      const batchId = imported.stored.batch.id;
      expect(yield* outcomeOf(deleteObservationBatch(other, batchId))).toBe("not_found");
      expect(yield* outcomeOf(deleteObservationBatch(site, "not-a-uuid"))).toBe("not_found");
      expect(
        yield* outcomeOf(deleteObservationBatch(site, "7b1e2d3c-4a5b-4c6d-8e7f-8091a2b3c4d5")),
      ).toBe("not_found");
      expect(yield* outcomeOf(deleteObservationBatch(site, Str.toUpperCase(batchId)))).toBe("ok");
      expect(yield* count("discoverability_observation_batches")).toBe(0);

      const second = yield* importJson(
        site,
        validPayload(
          "https://discoverability-delete.example.com/docs",
          "9c8b7a6f-5e4d-4c3b-8a29-18f7e6d5c4b3",
        ),
      );
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM monitored_sites WHERE id = ${site}`;
      expect(
        yield* sql`SELECT id FROM discoverability_observation_batches WHERE id = ${second.stored.batch.id}`,
      ).toEqual([]);
      expect(yield* count("discoverability_observations")).toBe(0);
      expect(
        Option.isSome(
          yield* (yield* Scanning).getWebsiteByDomain("discoverability-delete.example.com"),
        ),
      ).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("probe set manifest", () => {
  const isPublicExport = publicExportMarker["../../../.public-export"] !== undefined;

  it.effect.skipIf(isPublicExport)("describes the probe set as the published fixture does", () =>
    Effect.gen(function* () {
      const text =
        runnerFixtures["../../../assets/scripts/fixtures/discoverability_probe_set.json"] ?? "";
      const published = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(text);
      expect({
        ...probeSetManifest(),
        import_path: "/api/v1/monitoring/sites/{site_id}/discoverability-observations",
      }).toEqual(published);
    }),
  );
});

describe("schema", () => {
  it.effect("rejects an observation of another site than its batch", () =>
    Effect.gen(function* () {
      const owner = yield* verifiedSite("discoverability-tenant-owner.example.com");
      const foreign = yield* verifiedSite("discoverability-tenant-foreign.example.com");
      const imported = yield* importJson(
        owner,
        validPayload("https://docs.discoverability-tenant-owner.example.com"),
      );
      const sql = yield* SqlClient.SqlClient;
      const insert = (id: string, siteId: string) =>
        Effect.result(
          sql`INSERT INTO discoverability_observations (id, batch_id, monitored_site_id, provider,
                model, locale, probe_key, prompt_sha256, status, position, citation_url,
                answer_summary, evidence_source, evidence, observed_at, provenance, inserted_at,
                updated_at)
              VALUES (${id}, ${imported.stored.batch.id}, ${siteId}, 'provider', 'model', 'en',
                ${`probe_${id}`}, ${new Uint8Array(32)}, 'found', 1,
                'https://discoverability-tenant-foreign.example.com', 'Found', 'provider_citation',
                'Foreign tenant row', 0, '{"export_id":"cross-tenant"}', 0, 0)`,
        );
      const foreignRow = yield* insert("11111111-2222-4333-8444-555555555555", foreign);
      expect(
        Result.isFailure(foreignRow) ? Str.toUpperCase(foreignRow.failure.message) : "",
      ).toContain("FOREIGN KEY");
      // The same row for the owner of the batch is valid.
      expect(Result.isSuccess(yield* insert("66666666-7777-4888-8999-aaaaaaaaaaaa", owner))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("probe runner to import integration", () => {
  it.effect("accepts a runner payload with punycode citations for a Unicode verified domain", () =>
    Effect.gen(function* () {
      const site = yield* verifiedSite("bücher.example");
      const observedAt = iso(-60);
      const rawPayload = buildObservationPayload({
        probeSet: probeSetManifest(),
        domain: "bücher.example",
        provider: "openai",
        model: "gpt-5",
        locale: "en",
        requestId: "8f4b2c1a-9d3e-4f5a-8b6c-7d8e9f0a1b2c",
        results: [
          {
            probeKey: "brand_discovery",
            answer: "Official site: https://bücher.example/path",
            observedAt,
          },
          {
            probeKey: "developer_discovery",
            answer: "Developer docs: https://docs.bücher.example/api",
            observedAt,
          },
          {
            probeKey: "recommendation_presence",
            answer: "Visit bücher．example for books.",
            observedAt,
          },
        ],
      });
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Json)(rawPayload);
      const imported = yield* importJson(site, decoded);
      expect(imported.created).toBe(true);
      expect(
        Arr.map(imported.stored.observations, (item) => ({
          probe_key: item.probe_key,
          status: item.status,
          citation_url: item.citation_url,
        })),
      ).toEqual([
        {
          probe_key: "brand_discovery",
          status: "found",
          citation_url: "https://xn--bcher-kva.example/path",
        },
        {
          probe_key: "developer_discovery",
          status: "found",
          citation_url: "https://docs.xn--bcher-kva.example/api",
        },
        {
          probe_key: "recommendation_presence",
          status: "found",
          citation_url: null,
        },
      ]);

      expect(
        yield* outcomeOf(importJson(site, validPayload("https://notbücher.example/path"))),
      ).toBe("invalid_citation_url");
    }).pipe(Effect.provide(layer)),
  );
});
