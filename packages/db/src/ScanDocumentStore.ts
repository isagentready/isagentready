import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { ScanDocumentError } from "./Errors.ts";

/** The state of a stored object: its entity tag and the metadata of its write. */
export interface ObjectVersion {
  readonly etag: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * The object storage for scan documents. The app adapts the R2 binding to
 * this service. Keys are object keys. Bodies are bytes.
 */
export class DocumentBucket extends Context.Service<
  DocumentBucket,
  {
    readonly get: (key: string) => Effect.Effect<Option.Option<Uint8Array>, ScanDocumentError>;
    /**
     * Writes the object only when no object has the key, in one operation.
     * Returns `false` when an object exists, and keeps that object. The R2
     * adapter passes `onlyIf: { etagDoesNotMatch: "*" }`: R2 then returns
     * `null` for an existing key (measured on local R2).
     */
    readonly create: (
      key: string,
      body: Uint8Array,
      metadata: Readonly<Record<string, string>>,
    ) => Effect.Effect<boolean, ScanDocumentError>;
    /** Reads the version of the object without its body, or `None` when the key is free. */
    readonly version: (
      key: string,
    ) => Effect.Effect<Option.Option<ObjectVersion>, ScanDocumentError>;
    /**
     * Replaces the object only when it still has the entity tag `etag`, in one
     * operation. Returns `false` when the object changed, and keeps it.
     */
    readonly replace: (
      key: string,
      etag: string,
      body: Uint8Array,
      metadata: Readonly<Record<string, string>>,
    ) => Effect.Effect<boolean, ScanDocumentError>;
  }
>()("@isagentready/db/DocumentBucket") {}

/** A stored document: the SHA-256 of the uncompressed JSON, and the sizes. */
export interface StoredDocument {
  readonly sha256: Uint8Array;
  readonly bytes: number;
  readonly storedBytes: number;
}

interface DocumentStore {
  /**
   * Stores the document. The first write wins, also for two concurrent
   * writes: when the object exists, the store keeps it and returns its
   * checksum. A retried workflow step thus cannot replace a document that
   * D1 already refers to.
   */
  readonly put: (
    scanId: string,
    document: unknown,
  ) => Effect.Effect<StoredDocument, ScanDocumentError>;
  /**
   * Stores a document that is already JSON text, with the rules of `put`.
   * The conversion tool uses it to keep the numbers of PostgreSQL exact.
   */
  readonly putText: (
    scanId: string,
    json: string,
  ) => Effect.Effect<StoredDocument, ScanDocumentError>;
  /** Reads the document and checks it against the SHA-256 from D1. */
  readonly get: (scanId: string, sha256: Uint8Array) => Effect.Effect<unknown, ScanDocumentError>;
}

/**
 * Immutable scan documents in R2 (`scans/<scan id>.json`, gzip). D1 keeps
 * the SHA-256 of the uncompressed JSON in `scans.document_sha256`.
 */
export class ScanDocumentStore extends Context.Service<ScanDocumentStore, DocumentStore>()(
  "@isagentready/db/ScanDocumentStore",
) {
  /** The store on a `DocumentBucket`. */
  static readonly layer: Layer.Layer<ScanDocumentStore, never, DocumentBucket> = Layer.effect(
    ScanDocumentStore,
    Effect.gen(function* () {
      return makeStore(yield* DocumentBucket, siteDocuments);
    }),
  );

  /** The store on an in-memory bucket, for tests. */
  static readonly memory: Layer.Layer<ScanDocumentStore> = Layer.effect(
    ScanDocumentStore,
    Effect.sync(() => makeStore(memoryBucket(new Map()), siteDocuments)),
  );
}

/**
 * Immutable page scan documents in R2 (`page-scans/<page scan id>.json`),
 * with the rules of `ScanDocumentStore`. D1 keeps the SHA-256 in
 * `page_scans.document_sha256`. The prefix is separate, so a reader of one
 * kind of document never opens the other kind.
 */
export class PageScanDocumentStore extends Context.Service<PageScanDocumentStore, DocumentStore>()(
  "@isagentready/db/PageScanDocumentStore",
) {
  /** The store on a `DocumentBucket`. */
  static readonly layer: Layer.Layer<PageScanDocumentStore, never, DocumentBucket> = Layer.effect(
    PageScanDocumentStore,
    Effect.map(DocumentBucket, (bucket) => makeStore(bucket, pageDocuments)),
  );

  /** The store on an in-memory bucket, for tests. */
  static readonly memory: Layer.Layer<PageScanDocumentStore> = Layer.effect(
    PageScanDocumentStore,
    Effect.sync(() => makeStore(memoryBucket(new Map()), pageDocuments)),
  );
}

/** The key and the schema name of one kind of document. */
interface DocumentKind {
  readonly key: (scanId: string) => string;
  /** The schema name in the metadata of the object. */
  readonly schema: string;
}

/** The object key of a scan document. */
export const scanDocumentKey = (scanId: string): string => `scans/${scanId}.json`;

const siteDocuments: DocumentKind = { key: scanDocumentKey, schema: "scan-document/1" };

const pageDocuments: DocumentKind = {
  key: (scanId) => `page-scans/${scanId}.json`,
  schema: "page-scan-document/1",
};

const JsonText = Schema.fromJsonString(Schema.Unknown);

const fail =
  (scanId: string, reason: ScanDocumentError["reason"]) =>
  (cause: unknown): ScanDocumentError =>
    new ScanDocumentError({
      scanId,
      reason,
      message: cause instanceof Error ? cause.message : String(cause),
    });

const sha256 = (scanId: string, bytes: Uint8Array): Effect.Effect<Uint8Array, ScanDocumentError> =>
  Effect.tryPromise({
    try: () => crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    catch: fail(scanId, "invalid"),
  }).pipe(Effect.map((digest) => new Uint8Array(digest)));

const pipeThrough = (
  scanId: string,
  bytes: Uint8Array,
  transform: CompressionStream | DecompressionStream,
  reason: ScanDocumentError["reason"],
): Effect.Effect<Uint8Array, ScanDocumentError> =>
  Effect.tryPromise({
    try: () =>
      new Response(new Blob([new Uint8Array(bytes)]).stream().pipeThrough(transform)).arrayBuffer(),
    catch: fail(scanId, reason),
  }).pipe(Effect.map((buffer) => new Uint8Array(buffer)));

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  Hex.encode(left) === Hex.encode(right);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * A failed read of the bucket runs 2 more times, after about 100 and 200 ms. A read changes
 * nothing, and R2 asks the client to retry an internal error. A missing object is no failure.
 */
const STORAGE_READ_RETRIES = 2;

const readRetry = {
  schedule: Schedule.jittered(Schedule.exponential("100 millis")),
  times: STORAGE_READ_RETRIES,
  while: (error: ScanDocumentError) => error.reason === "storage",
};

const makeStore = (bucket: DocumentBucket["Service"], kind: DocumentKind): DocumentStore => {
  const read = (scanId: string) =>
    bucket.get(kind.key(scanId)).pipe(
      Effect.retry(readRetry),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new ScanDocumentError({ scanId, reason: "missing", message: "no object" })),
          onSome: (stored) =>
            pipeThrough(scanId, stored, new DecompressionStream("gzip"), "invalid").pipe(
              Effect.flatMap((raw) =>
                Effect.map(sha256(scanId, raw), (digest) => ({ raw, digest, stored })),
              ),
            ),
        }),
      ),
    );

  const putText: DocumentStore["putText"] = (scanId, text) =>
    Effect.gen(function* () {
      const raw = encoder.encode(text);
      const digest = yield* sha256(scanId, raw);
      const gzip = yield* pipeThrough(scanId, raw, new CompressionStream("gzip"), "invalid");
      const created = yield* bucket.create(kind.key(scanId), gzip, {
        "content-type": "application/json",
        "content-encoding": "gzip",
        schema: kind.schema,
        sha256: Hex.encode(digest),
      });
      if (created) {
        return { sha256: digest, bytes: raw.length, storedBytes: gzip.length };
      }
      const existing = yield* read(scanId);
      return {
        sha256: existing.digest,
        bytes: existing.raw.length,
        storedBytes: existing.stored.length,
      };
    });

  const put: DocumentStore["put"] = (scanId, document) =>
    Schema.encodeEffect(JsonText)(document).pipe(
      Effect.mapError(fail(scanId, "invalid")),
      Effect.flatMap((text) => putText(scanId, text)),
    );

  const get: DocumentStore["get"] = (scanId, expected) =>
    Effect.gen(function* () {
      const { raw, digest } = yield* read(scanId);
      if (!sameBytes(digest, expected)) {
        return yield* new ScanDocumentError({
          scanId,
          reason: "checksum_mismatch",
          message: `expected ${Hex.encode(expected)}, got ${Hex.encode(digest)}`,
        });
      }
      return yield* Schema.decodeEffect(JsonText)(decoder.decode(raw)).pipe(
        Effect.mapError(fail(scanId, "invalid")),
      );
    });

  return { put, putText, get };
};

/** A bucket in a map. Tests use it, and the conversion tool uses it for a dry run. */
export const memoryBucket = (objects: Map<string, Uint8Array>): DocumentBucket["Service"] => {
  const fields = new Map<string, Readonly<Record<string, string>>>();
  const write = (
    key: string,
    body: Uint8Array,
    metadata: Readonly<Record<string, string>>,
  ): boolean => {
    objects.set(key, body);
    fields.set(key, metadata);
    return true;
  };
  // R2 also derives the entity tag from the body.
  const etagOf = (key: string): Option.Option<string> =>
    Option.map(Option.fromNullishOr(objects.get(key)), Hex.encode);
  return {
    get: (key) => Effect.sync(() => Option.fromNullishOr(objects.get(key))),
    create: (key, body, metadata) =>
      Effect.sync(() => !objects.has(key) && write(key, body, metadata)),
    version: (key) =>
      Effect.sync(() =>
        Option.map(etagOf(key), (etag) => ({ etag, metadata: fields.get(key) ?? {} })),
      ),
    replace: (key, etag, body, metadata) =>
      Effect.sync(() => Option.getOrNull(etagOf(key)) === etag && write(key, body, metadata)),
  };
};
