/**
 * The private discoverability observation endpoints through the frame and the
 * API in memory. The expected answers match `DiscoverabilityObservationController`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { DAY, verifiedSite } from "../../../packages/monitoring/test/fixtures.ts";
import { DiscoverabilityObservationBatch } from "../src/http/contract/schemas/Discoverability.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";
const NOW = 50 * DAY;

const encodeJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const sendRaw = (
  method: string,
  path: string,
  options: {
    readonly token?: string;
    readonly rawBody?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
) =>
  Effect.gen(function* () {
    const headers: Record<string, string> = {
      accept: "application/json",
      ...options.headers,
    };
    if (options.token !== undefined) {
      headers["authorization"] = `Bearer ${options.token}`;
    }
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method,
        headers,
        ...(options.rawBody === undefined ? {} : { body: options.rawBody }),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return {
      status: response.status,
      text,
      body: fieldsOf(Option.getOrNull(decodeJson(text))),
    };
  });

const postJson = (path: string, body: unknown, token?: string) =>
  sendRaw("POST", path, {
    ...(token === undefined ? {} : { token }),
    headers: { "content-type": "application/json" },
    rawBody: Option.getOrElse(encodeJson(body), () => ""),
  });

const isoAt = (millis: number): string => DateTime.formatIso(DateTime.makeUnsafe(millis));

const validPayload = (requestId: string, domain: string) => ({
  request_id: requestId,
  schema_version: "1",
  provider: "openai",
  model: "gpt-5",
  locale: "en-US",
  provenance: { runner: "owner-script", run_id: "r1" },
  observations: [
    {
      probe_key: "recommendation_presence",
      status: "not_found",
      position: null,
      citation_url: null,
      answer_summary: "Site not mentioned",
      evidence_source: "provider_response",
      evidence: "Checked top recommendations",
      observed_at: isoAt(NOW - 10_000),
    },
    {
      probe_key: "brand_discovery",
      status: "found",
      position: 1,
      citation_url: `https://${domain}/about`,
      answer_summary: "Brand found with citation",
      evidence_source: "provider_citation",
      evidence: "Direct link to about page",
      observed_at: isoAt(NOW - 20_000),
    },
  ],
});

const makeSite = (domain: string) =>
  Effect.gen(function* () {
    const created = yield* verifiedSite(domain);
    yield* TestClock.setTime(NOW);
    return { siteId: created.site.id, domain: created.website.domain, token: created.token };
  });

describe("discoverability observation endpoints", () => {
  it.effect(
    "imports a batch, sorts observations by observed_at, replays idempotently, and deletes",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("discover.example.com");
          const requestId = uuidV4Unsafe();
          const path = `/api/v1/monitoring/sites/${Str.toUpperCase(site.siteId)}/discoverability-observations`;

          const created = yield* postJson(path, validPayload(requestId, site.domain), site.token);
          expect(created.status).toBe(201);
          const decoded = Schema.decodeUnknownResult(DiscoverabilityObservationBatch)(created.body);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.request_id).toBe(requestId);
            expect(decoded.success.observation_count).toBe(2);
            expect(decoded.success.experimental).toBe(true);
            expect(decoded.success.included_in_score).toBe(false);
            expect(decoded.success.causal_claim).toBe(false);
            expect(decoded.success.probe_set_hash).toMatch(/^[0-9a-f]{64}$/u);
            for (const observation of decoded.success.observations) {
              expect(observation.prompt_sha256).toMatch(/^[0-9a-f]{64}$/u);
              expect(observation.probe_set_hash).toBe(decoded.success.probe_set_hash);
            }
            // Observations are sorted by (observed_at, probe_key, id): earlier brand_discovery comes first.
            expect(Arr.map(decoded.success.observations, (o) => o.probe_key)).toEqual([
              "brand_discovery",
              "recommendation_presence",
            ]);
          }

          // Exact replay returns 201 with the original batch id.
          const replayed = yield* postJson(path, validPayload(requestId, site.domain), site.token);
          expect(replayed.status).toBe(201);
          expect(replayed.body["id"]).toBe(created.body["id"]);

          // Same content with a different request_id also returns 201 with the original batch id.
          const contentReplay = yield* postJson(
            path,
            validPayload(uuidV4Unsafe(), site.domain),
            site.token,
          );
          expect(contentReplay.status).toBe(201);
          expect(contentReplay.body["id"]).toBe(created.body["id"]);

          // Same request_id with different content returns 409 import_conflict.
          const conflicting = yield* postJson(
            path,
            { ...validPayload(requestId, site.domain), model: "gpt-5-mini" },
            site.token,
          );
          expect(conflicting.status).toBe(409);
          expect(conflicting.body["error"]).toBe("import_conflict");

          // Delete with uppercase batch id returns 204, then second delete returns 404.
          const batchId = String(created.body["id"]);
          const deleted = yield* sendRaw(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations/${Str.toUpperCase(batchId)}`,
            { token: site.token },
          );
          expect(deleted.status).toBe(204);
          expect(deleted.text).toBe("");

          const again = yield* sendRaw(
            "DELETE",
            `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations/${batchId}`,
            { token: site.token },
          );
          expect(again.status).toBe(404);
          expect(again.body["error"]).toBe("not_found");
        }),
      ),
  );

  it.effect(
    "enforces raw JSON integer types, secret screening, malformed JSON 400, and 1 MB limit 413",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("checks.example.com");
          const path = `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations`;

          // Float literal 1.0 must fail with 422 invalid_position (preserves raw JSON number literals).
          const floatJson = `{"request_id":"${uuidV4Unsafe()}","schema_version":"1","provider":"openai","model":"gpt-5","locale":"en","provenance":{},"observations":[{"probe_key":"brand_discovery","status":"found","position":1.0,"citation_url":"https://${site.domain}/","evidence_source":"provider_citation","observed_at":"${isoAt(NOW - 1000)}"}]}`;
          const floatPos = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "application/json" },
            rawBody: floatJson,
          });
          expect(floatPos.status).toBe(422);
          expect(floatPos.body["error"]).toBe("invalid_position");

          // Secret material rejected with 422.
          const secretPayload = {
            ...validPayload(uuidV4Unsafe(), site.domain),
            provenance: { api_key: "sk-secret" },
          };
          const secret = yield* postJson(path, secretPayload, site.token);
          expect(secret.status).toBe(422);
          expect(secret.body["error"]).toBe("secret_material_rejected");

          // Malformed JSON returns 400 Bad Request.
          const broken = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "application/json" },
            rawBody: "{bad",
          });
          expect(broken.status).toBe(400);

          // Non-JSON content-type (and non-application +json) returns 422 invalid_payload.
          const plain = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "text/plain" },
            rawBody: "not json",
          });
          expect(plain.status).toBe(422);
          expect(plain.body["error"]).toBe("invalid_payload");

          const badPlusJson = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "text/foo+json" },
            rawBody: Option.getOrElse(
              encodeJson(validPayload(uuidV4Unsafe(), site.domain)),
              () => "",
            ),
          });
          expect(badPlusJson.status).toBe(422);
          expect(badPlusJson.body["error"]).toBe("invalid_payload");

          // Non-object JSON array returns 422 unknown_key (`_json` wrapper).
          const arrayBody = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "application/json" },
            rawBody: "[]",
          });
          expect(arrayBody.status).toBe(422);
          expect(arrayBody.body["error"]).toBe("unknown_key");

          // Body over 65,536 bytes of string content but under 1 MB triggers preflight 422 payload_too_large.
          const preflightHuge = yield* postJson(
            path,
            {
              ...validPayload(uuidV4Unsafe(), site.domain),
              provenance: { note: Str.repeat(70_000)("x") },
            },
            site.token,
          );
          expect(preflightHuge.status).toBe(422);
          expect(preflightHuge.body["error"]).toBe("payload_too_large");

          // Body over 1,000,000 bytes returns 413 Request Entity Too Large.
          const huge = yield* sendRaw("POST", path, {
            token: site.token,
            headers: { "content-type": "application/json" },
            rawBody: `"${Str.repeat(1_000_005)("a")}"`,
          });
          expect(huge.status).toBe(413);
        }),
      ),
  );

  it.effect("rejects unauthenticated, cross-site, paused, or expired requests with 404", () =>
    run(
      Effect.gen(function* () {
        const site = yield* makeSite("auth.example.com");
        const other = yield* makeSite("other.example.com");
        const path = `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations`;
        const payload = validPayload(uuidV4Unsafe(), site.domain);

        const noToken = yield* postJson(path, payload);
        expect(noToken.status).toBe(404);

        // Unauthenticated huge body fails auth with 404 before body buffering.
        const unauthHuge = yield* sendRaw("POST", path, {
          headers: { "content-type": "application/json" },
          rawBody: `"${Str.repeat(1_000_005)("a")}"`,
        });
        expect(unauthHuge.status).toBe(404);

        const created = yield* postJson(path, payload, site.token);
        expect(created.status).toBe(201);
        const batchId = String(created.body["id"]);

        // Another site cannot delete this batch, and non-UUID batch ids return 404.
        const crossDelete = yield* sendRaw(
          "DELETE",
          `/api/v1/monitoring/sites/${other.siteId}/discoverability-observations/${batchId}`,
          { token: other.token },
        );
        expect(crossDelete.status).toBe(404);

        const badBatchDelete = yield* sendRaw(
          "DELETE",
          `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations/not-a-uuid`,
          { token: site.token },
        );
        expect(badBatchDelete.status).toBe(404);

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.siteId}`;
        const paused = yield* postJson(path, payload, site.token);
        expect(paused.status).toBe(404);

        yield* sql`UPDATE monitored_sites SET status = 'verified', ownership_expires_at = ${NOW - 1} WHERE id = ${site.siteId}`;
        const expiredPost = yield* postJson(path, payload, site.token);
        expect(expiredPost.status).toBe(404);
        const expiredDelete = yield* sendRaw(
          "DELETE",
          `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations/${batchId}`,
          { token: site.token },
        );
        expect(expiredDelete.status).toBe(404);
      }),
    ),
  );

  it.effect(
    "matches parser bypass on router-equivalent paths (trailing slash, uppercase, semicolon) and ties sort order by probe_key",
    () =>
      run(
        Effect.gen(function* () {
          const site = yield* makeSite("variants.example.com");
          const variants = [
            `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations/`,
            `/API/v1/monitoring/sites/${site.siteId}/discoverability-observations`,
            `/api/v1/monitoring/sites/${site.siteId}/discoverability-observations;v=1`,
          ];

          // Unauthenticated huge body on every router-equivalent variant fails auth with 404 before body read.
          for (const variant of variants) {
            const unauth = yield* sendRaw("POST", variant, {
              headers: { "content-type": "application/json" },
              rawBody: `"${Str.repeat(1_000_005)("a")}"`,
            });
            expect(unauth.status).toBe(404);
          }

          // Authenticated POST on every router-equivalent variant preserves raw bytes and succeeds with 201.
          for (const variant of variants) {
            const created = yield* postJson(
              variant,
              {
                ...validPayload(uuidV4Unsafe(), site.domain),
                model: `model-${variant.length}`,
                observations: [
                  {
                    probe_key: "recommendation_presence",
                    status: "not_found",
                    position: null,
                    citation_url: null,
                    answer_summary: null,
                    evidence_source: "provider_response",
                    evidence: null,
                    observed_at: isoAt(NOW - 5_000),
                  },
                  {
                    probe_key: "brand_discovery",
                    status: "found",
                    position: 1,
                    citation_url: `https://${site.domain}/`,
                    answer_summary: null,
                    evidence_source: "provider_citation",
                    evidence: null,
                    observed_at: isoAt(NOW - 5_000),
                  },
                ],
              },
              site.token,
            );
            expect(created.status).toBe(201);
            const decoded = Schema.decodeUnknownResult(DiscoverabilityObservationBatch)(
              created.body,
            );
            expect(Result.isSuccess(decoded)).toBe(true);
            if (Result.isSuccess(decoded)) {
              // Equal observed_at breaks ties by probe_key ascending.
              expect(Arr.map(decoded.success.observations, (o) => o.probe_key)).toEqual([
                "brand_discovery",
                "recommendation_presence",
              ]);
            }
          }
        }),
      ),
  );
});
