/**
 * The scan documents of the replay lane (`test/replay`). `tools/etl` writes
 * the R2 objects of the synthetic rows to a directory: `scans/<id>.json`
 * (gzip) and `scans/<id>.json.meta.json` (the metadata). This Action puts
 * each object in the bucket of the scan documents, so the Worker reads the
 * same scans as Phoenix. It also puts the site audit reports of the folder
 * `site-audits`, in the same format.
 *
 * Only a test lane may use it: the lanes set `ALCHEMY_TEST_STAGE`, a real
 * deploy does not. The stack runs it only when `REPLAY_R2_DIR` is set.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { ScanDocuments } from "./ScanServices.ts";
import { requireTestLane } from "./config/testLane.ts";

const Metadata = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

const META_SUFFIX = ".meta.json";

/** The folders of the directory whose objects go to the bucket, with the same key. */
const PREFIXES = ["scans", "site-audits"] as const;

/**
 * Puts each object of `<directory>/scans` and `<directory>/site-audits` in
 * the bucket. A site audit report has the key `site-audits/<run id>/<generation>.json`.
 * The replay lane writes no audit report; a local comparison of the audit pages does.
 */
const SeedDocuments = Alchemy.Action(
  "ReplayDocuments",
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.WriteBucket(ScanDocuments);
    return Effect.fn(function* (input: { readonly directory: string }) {
      yield* requireTestLane("REPLAY_R2_DIR");
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const keys = yield* Effect.forEach(PREFIXES, (prefix) =>
        Effect.gen(function* () {
          const folder = path.join(input.directory, prefix);
          // The ETL export always writes `scans`; only a local audit comparison writes `site-audits`.
          if (prefix === "site-audits" && !(yield* fs.exists(folder))) {
            return [];
          }
          const names = yield* fs.readDirectory(folder, { recursive: true });
          return Arr.map(
            Arr.filter(
              names,
              (name) => Str.endsWith(".json")(name) && !Str.endsWith(META_SUFFIX)(name),
            ),
            (name) => `${prefix}/${Str.replaceAll(path.sep, "/")(name)}`,
          );
        }),
      );
      const objects = Arr.flatten(keys);
      for (const key of objects) {
        const body = yield* fs.readFile(path.join(input.directory, key));
        const metadata = yield* Schema.decodeEffect(Metadata)(
          yield* fs.readFileString(path.join(input.directory, `${key}${META_SUFFIX}`)),
        );
        const {
          "content-type": contentType,
          "content-encoding": contentEncoding,
          ...custom
        } = metadata;
        yield* bucket.put(key, body, {
          httpMetadata: {
            contentType: contentType ?? "application/json",
            contentEncoding: contentEncoding ?? "gzip",
          },
          customMetadata: custom,
        });
      }
      return { objects: objects.length };
    });
  }).pipe(Effect.provide(Cloudflare.R2.WriteBucketLocal)),
);

/** The Action of the stack for a directory of R2 objects. */
export const replayDocuments = (directory: string): ReturnType<typeof SeedDocuments> =>
  SeedDocuments({ directory });
