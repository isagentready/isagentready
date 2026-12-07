/** Regression tests for the findings of the independent review. */
import { Discoverability } from "@isagentready/db/Discoverability";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { DiscoverabilityNotFound, ImportRefused } from "../src/Errors.ts";
import { importObservations } from "../src/Imports.ts";
import { checkPayload } from "../src/Payload.ts";
import { preflight } from "../src/Preflight.ts";

const layer = withDatabase(Layer.merge(Discoverability.layer, Scanning.layer));
const encoder = new TextEncoder();
const now = Date.UTC(2026, 11, 2, 12);

const payloadText = (citationUrl: string): string =>
  `{"request_id":"4d0e6c33-7f44-4a5c-9e1d-2b3c4d5e6f70","schema_version":"1","provider":"p","model":"m","locale":"en","provenance":{"a":"b"},"observations":[{"probe_key":"brand_discovery","status":"found","citation_url":"${citationUrl}","evidence_source":"manual_review","observed_at":"2026-12-02T11:00:00Z"}]}`;

const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, never, R> =>
  Effect.match(effect, {
    onSuccess: () => "ok",
    onFailure: (error) => {
      if (Schema.is(ImportRefused)(error)) return error.reason;
      return Schema.is(DiscoverabilityNotFound)(error) ? "not_found" : "other";
    },
  });

describe("review findings", () => {
  it("refuses an object of more than 64 keys before it reads or sorts the keys", () => {
    // Sorting thousands of long keys cost several times the decode of the
    // body (measured). Elixir refuses on `map_size/1` at once. A proxy counts
    // the reads of the values: the size check needs none.
    let reads = 0;
    const target: Record<string, string> = Rec.fromEntries(
      Arr.makeBy(65, (index) => [`key_${index}`, "v"] as const),
    );
    const counted = new Proxy(target, {
      get: (object, key) => {
        reads += 1;
        return Reflect.get(object, key);
      },
    });
    expect(preflight(counted)).toBe("payload_too_large");
    expect(reads).toBe(0);
    // With 64 keys the walk reads each value.
    expect(
      preflight(Rec.fromEntries(Arr.makeBy(64, (index) => [`key_${index}`, "v"] as const))),
    ).toBe(undefined);
  });

  it("keeps a port above 2^53 exactly, as Elixir does", () => {
    const checked = checkPayload(
      encoder.encode(payloadText("http://example.com:99999999999999999999/")),
      "example.com",
      BigInt(now) * 1000n,
    );
    expect(
      Result.isSuccess(checked) ? checked.success.observations[0].citationUrl : checked.failure,
    ).toBe("http://example.com:99999999999999999999/");
  });

  it("reads an empty body as an empty object, as Plug.Parsers does", () => {
    const checked = checkPayload(new Uint8Array(0), "example.com", 0n);
    expect(Result.isFailure(checked) ? checked.failure : "ok").toBe("invalid_payload");
  });

  it.effect("checks the body before the site, as the endpoint parser runs first", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const site = yield* monitoredSite((yield* website("example.com")).id, { status: "paused" });
      expect(yield* reasonOf(importObservations(site, encoder.encode("{")))).toBe("invalid_json");
      expect(
        yield* reasonOf(
          importObservations(site, encoder.encode(payloadText("https://example.com"))),
        ),
      ).toBe("not_found");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a stored observation immutable, as the PostgreSQL triggers did", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const site = yield* monitoredSite((yield* website("example.com")).id);
      const imported = yield* importObservations(
        site,
        encoder.encode(payloadText("https://example.com")),
      );
      const sql = yield* SqlClient.SqlClient;
      const batch = yield* Effect.result(
        sql`UPDATE discoverability_observation_batches SET provider = 'changed'
              WHERE id = ${imported.stored.batch.id}`,
      );
      const observation = yield* Effect.result(
        sql`UPDATE discoverability_observations SET status = 'not_found'
              WHERE batch_id = ${imported.stored.batch.id}`,
      );
      expect(Result.isFailure(batch) ? batch.failure.message : "updated").toContain(
        "discoverability observation batches are immutable",
      );
      expect(Result.isFailure(observation) ? observation.failure.message : "updated").toContain(
        "discoverability observations are immutable",
      );
    }).pipe(Effect.provide(layer)),
  );
});
