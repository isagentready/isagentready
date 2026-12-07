/**
 * The R2 object of a site audit report: `site-audits/<run id>/<generation>.json`,
 * gzip, written only when the key is free. The Worker writes and reads it
 * (`ReportStorage.ts`); the conversion of the Elixir reports (`tools/etl`)
 * writes it with the same function, so both give the same key, bytes and
 * digest. This module imports no scanner code, so a plain Node run can load it.
 */
import { ScanDocumentError } from "@isagentready/db/Errors";
import type { DocumentBucket } from "@isagentready/db/ScanDocumentStore";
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

/**
 * Writes the report text of a run generation once and gives the SHA-256 of
 * its UTF-8 bytes. When another write stored the key first, the digest is the
 * digest of the stored report.
 */
export const putReportObject = (
  bucket: DocumentBucket["Service"],
  runId: string,
  generation: number,
  report: string,
): Effect.Effect<Uint8Array, ScanDocumentError> => {
  const key = reportKey(runId, generation);
  return Effect.gen(function* () {
    const raw = encoder.encode(report);
    const gzip = yield* transform(key, raw, new CompressionStream("gzip"));
    const created = yield* bucket.create(key, gzip, {
      "content-type": "application/json",
      "content-encoding": "gzip",
    });
    if (created) {
      return yield* sha256(raw);
    }
    const stored = yield* readReportText(bucket, key);
    return yield* sha256(encoder.encode(Option.getOrElse(stored, () => report)));
  });
};
