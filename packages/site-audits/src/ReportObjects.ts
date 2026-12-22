/**
 * The R2 object of a site audit report: `site-audits/<run id>/<generation>.json`,
 * gzip. Its metadata names the attempt that wrote it. A write replaces only the
 * report of an earlier attempt. The Worker writes and reads it
 * (`ReportStorage.ts`); the conversion of the Elixir reports (`tools/etl`)
 * writes it with the same function, so both give the same key, bytes and
 * digest. This module imports no scanner code, so a plain Node run can load it.
 */
import { ScanDocumentError } from "@isagentready/db/Errors";
import type { DocumentBucket } from "@isagentready/db/ScanDocumentStore";
import type { RunClaim } from "@isagentready/db/SiteAudits";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { sha256 } from "./Crypto.ts";

/** The R2 key of the report of one run generation. */
export const reportKey = (runId: string, generation: number): string =>
  `site-audits/${runId}/${generation}.json`;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const transform = (
  key: string,
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Effect.Effect<Uint8Array, ScanDocumentError> =>
  Effect.tryPromise({
    try: () =>
      new Response(new Blob([new Uint8Array(bytes)]).stream().pipeThrough(stream)).arrayBuffer(),
    catch: () => new ScanDocumentError({ scanId: key, reason: "invalid", message: "gzip failed" }),
  }).pipe(Effect.map((buffer) => new Uint8Array(buffer)));

/** The JSON text of a stored report, unzipped, or `None` when the key is free. */
export const readReportText = (
  bucket: DocumentBucket["Service"],
  key: string,
): Effect.Effect<Option.Option<string>, ScanDocumentError> =>
  Effect.flatMap(bucket.get(key), (stored) =>
    Option.match(stored, {
      onNone: () => Effect.succeedNone,
      onSome: (bytes) =>
        Effect.map(transform(key, bytes, new DecompressionStream("gzip")), (text) =>
          Option.some(decoder.decode(text)),
        ),
    }),
  );

/** True when `attempt` can replace the object: an earlier attempt wrote it, and its metadata says so. */
const isEarlier = (metadata: Readonly<Record<string, string>>, attempt: number): boolean =>
  metadata["attempt"] !== undefined && Number.parseInt(metadata["attempt"], 10) < attempt;

/** The report that the store has: its JSON text, and the SHA-256 of the UTF-8 bytes. */
export interface StoredText {
  readonly report: string;
  readonly sha256: Uint8Array;
}

/**
 * Writes the report text of an attempt and gives the stored report. The write
 * takes a free key, or replaces the report of an earlier attempt of the
 * generation. It keeps the report of the same attempt or of a later one, and
 * then gives that report.
 *
 * An earlier attempt can leave a report: it can stop before it finishes the
 * run, and it can write after the next attempt claimed the run. A report
 * without a number comes from an earlier version of the Worker. That version
 * can still finish the run with it, so no attempt replaces it.
 */
export const putReportObject = (
  bucket: DocumentBucket["Service"],
  runId: string,
  { generation, attempt }: RunClaim,
  report: string,
): Effect.Effect<StoredText, ScanDocumentError> => {
  const key = reportKey(runId, generation);
  const metadata = {
    "content-type": "application/json",
    "content-encoding": "gzip",
    attempt: `${attempt}`,
  };
  /** True when the object is the report of this call. Another write of the object starts it again. */
  const store = (gzip: Uint8Array): Effect.Effect<boolean, ScanDocumentError> =>
    Effect.gen(function* () {
      if (yield* bucket.create(key, gzip, metadata)) {
        return true;
      }
      const stored = yield* bucket.version(key);
      if (Option.isSome(stored) && !isEarlier(stored.value.metadata, attempt)) {
        return false;
      }
      const replaced =
        Option.isSome(stored) && (yield* bucket.replace(key, stored.value.etag, gzip, metadata));
      return replaced || (yield* store(gzip));
    });
  return Effect.gen(function* () {
    const raw = encoder.encode(report);
    if (yield* store(yield* transform(key, raw, new CompressionStream("gzip")))) {
      return { report, sha256: yield* sha256(raw) };
    }
    const stored = yield* readReportText(bucket, key);
    if (Option.isNone(stored)) {
      return yield* new ScanDocumentError({ scanId: key, reason: "missing", message: "no object" });
    }
    return { report: stored.value, sha256: yield* sha256(encoder.encode(stored.value)) };
  });
};

/**
 * Reads the report that this attempt stored. `None`: the store has no report,
 * has the report of another attempt or of an earlier version of the Worker, or
 * has an object that is not gzip.
 */
export const readOwnReport = (
  bucket: DocumentBucket["Service"],
  runId: string,
  { generation, attempt }: RunClaim,
): Effect.Effect<Option.Option<StoredText>, ScanDocumentError> => {
  const key = reportKey(runId, generation);
  return Effect.gen(function* () {
    const stored = yield* bucket.version(key);
    if (!Option.exists(stored, ({ metadata }) => metadata["attempt"] === `${attempt}`)) {
      return Option.none();
    }
    const text = yield* readReportText(bucket, key);
    return Option.isNone(text)
      ? Option.none()
      : Option.some({ report: text.value, sha256: yield* sha256(encoder.encode(text.value)) });
  }).pipe(
    Effect.catchIf(
      (error) => error.reason === "invalid",
      () => Effect.succeedNone,
    ),
  );
};
