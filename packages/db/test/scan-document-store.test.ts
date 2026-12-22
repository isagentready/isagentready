import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { ScanDocumentError } from "../src/Errors.ts";
import {
  DocumentBucket,
  memoryBucket,
  PageScanDocumentStore,
  ScanDocumentStore,
  scanDocumentKey,
} from "../src/ScanDocumentStore.ts";

const scanId = "00000002-0000-4000-8000-000000000001";
const document = { scan_id: scanId, checkpoints: [{ id: "1.1", status: "pass" }], note: "é" };

const withBucket = (objects: Map<string, Uint8Array>) =>
  ScanDocumentStore.layer.pipe(Layer.provide(Layer.succeed(DocumentBucket, memoryBucket(objects))));

const storeFrom = (layer: Layer.Layer<ScanDocumentStore>) =>
  Effect.provide(Effect.service(ScanDocumentStore), layer);

describe("ScanDocumentStore", () => {
  it.effect("stores gzip JSON under scans/<id>.json and reads it back", () =>
    Effect.gen(function* () {
      const objects = new Map<string, Uint8Array>();
      const store = yield* storeFrom(withBucket(objects));
      const stored = yield* store.put(scanId, document);
      const body = objects.get(scanDocumentKey(scanId));
      // gzip magic bytes
      expect(body?.[0]).toBe(0x1f);
      expect(body?.[1]).toBe(0x8b);
      expect(stored.sha256).toHaveLength(32);
      expect(stored.storedBytes).toBe(body?.length);
      expect(yield* store.get(scanId, stored.sha256)).toEqual(document);
    }),
  );

  it.effect("keeps the first document when a step writes again", () =>
    Effect.gen(function* () {
      const store = yield* storeFrom(ScanDocumentStore.memory);
      const first = yield* store.put(scanId, document);
      const second = yield* store.put(scanId, { ...document, note: "retry" });
      expect(second.sha256).toEqual(first.sha256);
      expect(yield* store.get(scanId, first.sha256)).toEqual(document);
    }),
  );

  // Two attempts of one step run at the same time with different documents.
  // Both must return the checksum of the object that R2 keeps.
  it.effect("keeps one document when two writes run at the same time", () =>
    Effect.gen(function* () {
      const objects = new Map<string, Uint8Array>();
      const store = yield* storeFrom(withBucket(objects));
      const [first, second] = yield* Effect.all(
        [store.put(scanId, document), store.put(scanId, { ...document, note: "other" })],
        { concurrency: 2 },
      );
      expect(second.sha256).toEqual(first.sha256);
      expect(second.storedBytes).toBe(objects.get(scanDocumentKey(scanId))?.length);
      // Either write can win the race. Both results name the object that won.
      const stored = yield* store.get(scanId, first.sha256);
      expect([document, { ...document, note: "other" }]).toContainEqual(stored);
    }),
  );

  it.effect("rejects a document whose checksum differs from D1", () =>
    Effect.gen(function* () {
      const store = yield* storeFrom(ScanDocumentStore.memory);
      yield* store.put(scanId, document);
      const error = yield* Effect.flip(store.get(scanId, new Uint8Array(32)));
      expect(error.reason).toBe("checksum_mismatch");
    }),
  );

  it.effect("reports a missing document", () =>
    Effect.gen(function* () {
      const store = yield* storeFrom(ScanDocumentStore.memory);
      const error = yield* Effect.flip(store.get(scanId, new Uint8Array(32)));
      expect(error.reason).toBe("missing");
    }),
  );

  // The conversion tool and older scans use the same key, so the text of the key must not change.
  it("keeps the key of a scan document", () => {
    expect(scanDocumentKey(scanId)).toBe(`scans/${scanId}.json`);
  });

  it.effect("names the format, the encoding and the digest in the metadata of the object", () =>
    Effect.gen(function* () {
      const written: Array<Readonly<Record<string, string>>> = [];
      const memory = memoryBucket(new Map());
      const bucket: DocumentBucket["Service"] = {
        ...memory,
        create: (key, body, metadata) => {
          written.push(metadata);
          return memory.create(key, body, metadata);
        },
      };
      const store = yield* storeFrom(
        ScanDocumentStore.layer.pipe(Layer.provide(Layer.succeed(DocumentBucket, bucket))),
      );
      const stored = yield* store.put(scanId, document);
      expect(written).toEqual([
        {
          "content-type": "application/json",
          "content-encoding": "gzip",
          schema: "scan-document/1",
          sha256: Hex.encode(stored.sha256),
        },
      ]);
    }),
  );

  it.effect("reports an object that is not gzip, and a document that is not JSON, as invalid", () =>
    Effect.gen(function* () {
      const objects = new Map([[scanDocumentKey(scanId), new TextEncoder().encode("no gzip")]]);
      const damaged = yield* storeFrom(withBucket(objects));
      const noGzip = yield* Effect.flip(damaged.get(scanId, new Uint8Array(32)));
      expect(noGzip).toMatchObject({ scanId, reason: "invalid" });

      const store = yield* storeFrom(ScanDocumentStore.memory);
      const stored = yield* store.putText(scanId, "no json");
      const noJson = yield* Effect.flip(store.get(scanId, stored.sha256));
      expect(noJson).toMatchObject({ scanId, reason: "invalid" });
      const noDocument = yield* Effect.flip(store.put(scanId, BigInt(1)));
      expect(noDocument).toMatchObject({ scanId, reason: "invalid" });
    }),
  );

  it.effect("the SHA-256 is the digest of the uncompressed JSON", () =>
    Effect.gen(function* () {
      const store = yield* storeFrom(ScanDocumentStore.memory);
      const stored = yield* store.put(scanId, { a: 1 });
      const expected = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode('{"a":1}')),
      );
      expect(stored.sha256).toEqual(new Uint8Array(expected));
    }),
  );
});

/** A bucket whose first `failures` reads fail as an R2 internal error. It counts each read. */
const flakyBucket = (objects: Map<string, Uint8Array>, failures: number) => {
  const state = { reads: 0 };
  const memory = memoryBucket(objects);
  const bucket: DocumentBucket["Service"] = {
    ...memory,
    get: (key) =>
      Effect.suspend(() => {
        state.reads += 1;
        return state.reads <= failures
          ? Effect.fail(
              new ScanDocumentError({
                scanId: key,
                reason: "storage",
                message: "We encountered an internal error. Please try again.",
              }),
            )
          : memory.get(key);
      }),
  };
  return {
    state,
    layer: ScanDocumentStore.layer.pipe(Layer.provide(Layer.succeed(DocumentBucket, bucket))),
  };
};

describe("a failed read of the bucket", () => {
  it.effect("runs again and returns the document", () =>
    Effect.gen(function* () {
      const objects = new Map<string, Uint8Array>();
      const stored = yield* (yield* storeFrom(withBucket(objects))).put(scanId, document);
      const flaky = flakyBucket(objects, 2);
      const store = yield* storeFrom(flaky.layer);
      const fiber = yield* Effect.forkChild(store.get(scanId, stored.sha256));
      yield* TestClock.adjust("5 seconds");
      expect(yield* Fiber.join(fiber)).toEqual(document);
      expect(flaky.state.reads).toBe(3);
    }),
  );

  it.effect("fails after two more attempts", () =>
    Effect.gen(function* () {
      const objects = new Map<string, Uint8Array>();
      const stored = yield* (yield* storeFrom(withBucket(objects))).put(scanId, document);
      const flaky = flakyBucket(objects, 10);
      const store = yield* storeFrom(flaky.layer);
      const fiber = yield* Effect.forkChild(Effect.flip(store.get(scanId, stored.sha256)));
      yield* TestClock.adjust("1 minute");
      expect(yield* Fiber.join(fiber)).toMatchObject({ reason: "storage" });
      expect(flaky.state.reads).toBe(3);
    }),
  );

  it.effect("does not run again for a missing document", () =>
    Effect.gen(function* () {
      const flaky = flakyBucket(new Map(), 0);
      const store = yield* storeFrom(flaky.layer);
      const error = yield* Effect.flip(store.get(scanId, new Uint8Array(32)));
      expect(error).toMatchObject({ reason: "missing" });
      expect(flaky.state.reads).toBe(1);
    }),
  );
});

describe("PageScanDocumentStore", () => {
  it.effect("stores a page document under its own prefix and with its own schema name", () =>
    Effect.gen(function* () {
      const objects = new Map<string, Uint8Array>();
      const names: Array<readonly [string, string | undefined]> = [];
      const bucket = memoryBucket(objects);
      const layer = Layer.mergeAll(ScanDocumentStore.layer, PageScanDocumentStore.layer).pipe(
        Layer.provide(
          Layer.succeed(DocumentBucket, {
            ...bucket,
            create: (key, body, metadata) => {
              names.push([key, metadata["schema"]]);
              return bucket.create(key, body, metadata);
            },
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const pages = yield* PageScanDocumentStore;
        const sites = yield* ScanDocumentStore;
        const stored = yield* pages.put(scanId, document);
        expect(yield* pages.get(scanId, stored.sha256)).toEqual(document);
        // A site reader with the id and the checksum of a page document finds nothing.
        const error = yield* Effect.flip(sites.get(scanId, stored.sha256));
        expect(error.reason).toBe("missing");
        yield* sites.put(scanId, document);
      }).pipe(Effect.provide(layer));
      expect(names).toEqual([
        [`page-scans/${scanId}.json`, "page-scan-document/1"],
        [`scans/${scanId}.json`, "scan-document/1"],
      ]);
    }),
  );
});
