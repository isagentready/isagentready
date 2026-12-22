import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import {
  Discoverability,
  type DiscoverabilityImport,
  type ImportResult,
} from "../src/Discoverability.ts";
import { Scanning } from "../src/Scanning.ts";
import { monitoredSite, website } from "./support/fixtures.ts";
import { SqlBatch } from "../src/Sql.ts";
import { databaseLayer, withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(Discoverability.layer, Scanning.layer));

/**
 * The same layer on a database that can hold two batches. After `start`, the first batch
 * waits for the second one, so both imports read the database before one of them writes.
 */
const racingImports = Effect.gen(function* () {
  const both = yield* Deferred.make<void>();
  const batches = yield* Ref.make(0);
  const started = yield* Ref.make(false);
  const gate = Effect.gen(function* () {
    if (yield* Ref.get(started)) {
      const count = yield* Ref.updateAndGet(batches, (value) => value + 1);
      if (count === 2) {
        yield* Deferred.succeed(both, undefined);
      }
      yield* Deferred.await(both);
    }
  });
  const gatedBatch = Layer.effect(
    SqlBatch,
    Effect.map(SqlBatch, (batch) =>
      SqlBatch.of({ run: (statements) => Effect.andThen(gate, batch.run(statements)) }),
    ),
  );
  return {
    start: Ref.set(started, true),
    layer: Layer.merge(Discoverability.layer, Scanning.layer).pipe(
      Layer.provideMerge(gatedBatch.pipe(Layer.provideMerge(databaseLayer))),
    ),
  };
});

/** The identifier of the stored batch of an import, or the tag of a refused import. */
const batchId = (result: ImportResult) =>
  result._tag === "Created" || result._tag === "Replayed" ? result.stored.batch.id : result._tag;

const payload = (
  siteId: string,
  requestId: string,
  contentByte: number,
): DiscoverabilityImport => ({
  monitoredSiteId: siteId,
  requestId,
  probeSetVersion: "2026-09-01",
  probeSetHash: new Uint8Array(32).fill(9),
  probeSetSnapshot: { probes: ["best_tools"] },
  contentSha256: new Uint8Array(32).fill(contentByte),
  provider: "openai",
  model: "gpt",
  locale: "en",
  provenanceJson: `{"run":1,"ratio":1.0e-7,"big":12345678901234567890}`,
  observations: [
    {
      provider: "openai",
      model: "gpt",
      locale: "en",
      probeKey: "best_tools",
      promptSha256: new Uint8Array(32).fill(1),
      status: "found",
      position: 2,
      citationUrl: "https://a.example/",
      answerSummary: "Listed second",
      evidenceSource: "manual",
      evidence: null,
      observedAt: 5_000,
    },
  ],
});

describe("Discoverability", () => {
  it.effect(
    "stores a batch once, replays it by request or content, and rejects a changed request",
    () =>
      Effect.gen(function* () {
        const discoverability = yield* Discoverability;
        const site = yield* monitoredSite((yield* website("a.example")).id);
        const created = yield* discoverability.persist(payload(site, "r1", 1));
        expect(created._tag).toBe("Created");
        if (created._tag !== "Created") return;
        expect(created.stored.observations[0]?.prompt_sha256).toEqual(new Uint8Array(32).fill(1));
        expect(created.stored.observations[0]?.provenance).toEqual(created.stored.batch.provenance);
        // The stored text keeps each number as written.
        const sql = yield* SqlClient.SqlClient;
        const texts = yield* sql<{
          readonly provenance: string;
        }>`SELECT provenance FROM discoverability_observations
           UNION ALL SELECT provenance FROM discoverability_observation_batches`;
        expect(Arr.map(texts, (row) => row.provenance)).toEqual([
          `{"run":1,"ratio":1.0e-7,"big":12345678901234567890}`,
          `{"run":1,"ratio":1.0e-7,"big":12345678901234567890}`,
        ]);
        const byRequest = yield* discoverability.persist(payload(site, "r1", 1));
        const byContent = yield* discoverability.persist(payload(site, "r2", 1));
        const conflict = yield* discoverability.persist(payload(site, "r1", 2));
        expect([byRequest._tag, byContent._tag, conflict._tag]).toEqual([
          "Replayed",
          "Replayed",
          "Conflict",
        ]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("resolves two racing imports to one batch", () =>
    Effect.gen(function* () {
      const racing = yield* racingImports;
      yield* Effect.gen(function* () {
        const discoverability = yield* Discoverability;
        const site = yield* monitoredSite((yield* website("a.example")).id);
        yield* racing.start;
        const persist = discoverability.persist(payload(site, "r1", 1));
        const [first, second] = yield* Effect.all([persist, persist], { concurrency: 2 });
        expect(Arr.sort([first._tag, second._tag], Order.String)).toEqual(["Created", "Replayed"]);
        expect(batchId(first)).toBe(batchId(second));
      }).pipe(Effect.provide(racing.layer));
    }),
  );

  it.effect("rejects a request whose changed content belongs to another request", () =>
    Effect.gen(function* () {
      const discoverability = yield* Discoverability;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      yield* discoverability.persist(payload(site, "r1", 1));
      yield* discoverability.persist(payload(site, "r2", 2));
      expect(yield* discoverability.persist(payload(site, "r1", 2))).toEqual({ _tag: "Conflict" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads one observation more than the limit, so that the caller sees a truncation", () =>
    Effect.gen(function* () {
      const discoverability = yield* Discoverability;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      for (const content of [1, 2, 3, 4]) {
        yield* discoverability.persist(payload(site, `r${content}`, content));
      }
      expect(yield* discoverability.observationsInRange(site, 0, 10_000, 2)).toHaveLength(3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes only an owned batch, and reads observations of a range newest first", () =>
    Effect.gen(function* () {
      const discoverability = yield* Discoverability;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const other = yield* monitoredSite((yield* website("b.example")).id);
      const created = yield* discoverability.persist(payload(site, "r1", 1));
      expect(created._tag).toBe("Created");
      if (created._tag !== "Created") return;
      expect(yield* discoverability.observationsInRange(site, 0, 10_000, 100)).toHaveLength(1);
      expect(yield* discoverability.observationsInRange(site, 5_001, 10_000, 100)).toHaveLength(0);
      expect((yield* discoverability.batchesByIds(site, [created.stored.batch.id])).length).toBe(1);
      // Another site cannot read the batch by its id.
      expect(yield* discoverability.batchesByIds(other, [created.stored.batch.id])).toEqual([]);
      expect(yield* discoverability.deleteBatch(other, created.stored.batch.id)).toBe(false);
      expect(yield* discoverability.deleteBatch(site, created.stored.batch.id)).toBe(true);
      expect(yield* discoverability.observationsInRange(site, 0, 10_000, 100)).toHaveLength(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("writes and deletes only while the site is verified and its ownership is current", () =>
    Effect.gen(function* () {
      const discoverability = yield* Discoverability;
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const paused = yield* monitoredSite((yield* website("b.example")).id, { status: "paused" });
      const expired = yield* monitoredSite((yield* website("c.example")).id, {
        ownershipExpiresAt: 1_000,
      });
      expect(Option.getOrNull(yield* discoverability.verifiedDomain(site))).toBe("a.example");
      expect(Option.isNone(yield* discoverability.verifiedDomain(paused))).toBe(true);
      yield* TestClock.setTime(2_000);
      expect(Option.isNone(yield* discoverability.verifiedDomain(expired))).toBe(true);
      expect((yield* discoverability.persist(payload(expired, "r0", 3)))._tag).toBe("NotFound");
      // The write checks the site itself: a caller that read it earlier gets NotFound.
      expect((yield* discoverability.persist(payload(paused, "r1", 1)))._tag).toBe("NotFound");
      const created = yield* discoverability.persist(payload(site, "r1", 1));
      expect(created._tag).toBe("Created");
      if (created._tag !== "Created") return;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site}`;
      expect(yield* discoverability.deleteBatch(site, created.stored.batch.id)).toBe(false);
      expect((yield* discoverability.persist(payload(site, "r2", 2)))._tag).toBe("NotFound");
      yield* sql`UPDATE monitored_sites SET status = 'verified' WHERE id = ${site}`;
      expect(yield* discoverability.deleteBatch(site, created.stored.batch.id)).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});
