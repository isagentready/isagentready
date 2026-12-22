/** The R2 object of a site audit report: key, gzip body, metadata and digest. */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { type DocumentBucket, memoryBucket } from "@isagentready/db/ScanDocumentStore";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { hex, sha256, utf8 } from "../src/Crypto.ts";
import { putReportObject, readReportText, reportKey } from "../src/ReportObjects.ts";

/** A memory bucket that keeps the metadata of each write. */
const recordingBucket = () => {
  const objects = new Map<string, Uint8Array>();
  const metadata = new Map<string, Readonly<Record<string, string>>>();
  const memory = memoryBucket(objects);
  const bucket: DocumentBucket["Service"] = {
    ...memory,
    create: (key, body, fields) =>
      Effect.tap(memory.create(key, body, fields), (created) =>
        Effect.sync(() => {
          if (created) {
            metadata.set(key, fields);
          }
        }),
      ),
  };
  return { bucket, objects, metadata };
};

const digestOf = (text: string): Effect.Effect<string> => Effect.map(sha256(utf8(text)), hex);

describe("putReportObject", () => {
  it.effect("writes the report as gzip JSON under the key of the run generation", () =>
    Effect.gen(function* () {
      const { bucket, objects, metadata } = recordingBucket();
      const report = '{"target_url":"https://example.com/é"}';
      const digest = yield* putReportObject(bucket, "run_1", 2, report);
      const key = "site-audits/run_1/2.json";
      expect(reportKey("run_1", 2)).toBe(key);
      expect(hex(digest)).toBe(yield* digestOf(report));
      expect(metadata.get(key)).toEqual({
        "content-type": "application/json",
        "content-encoding": "gzip",
      });
      expect(Array.from((objects.get(key) ?? new Uint8Array()).slice(0, 2))).toEqual([0x1f, 0x8b]);
      expect(yield* readReportText(bucket, key)).toEqual(Option.some(report));
    }),
  );

  it.effect("does not read the object again after its own write", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      const writeOnly: DocumentBucket["Service"] = {
        ...bucket,
        get: (key) =>
          Effect.fail(new ScanDocumentError({ scanId: key, reason: "storage", message: "down" })),
      };
      const digest = yield* putReportObject(writeOnly, "run_1", 1, "first");
      expect(hex(digest)).toBe(yield* digestOf("first"));
    }),
  );

  it.effect("keeps the first report of a generation and gives its digest to a later write", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      yield* putReportObject(bucket, "run_1", 1, "first");
      const later = yield* putReportObject(bucket, "run_1", 1, "second");
      expect(hex(later)).toBe(yield* digestOf("first"));
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.some("first"));
      const next = yield* putReportObject(bucket, "run_1", 2, "second");
      expect(hex(next)).toBe(yield* digestOf("second"));
    }),
  );
});

describe("readReportText", () => {
  it.effect("reads nothing for a free key", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.none());
    }),
  );

  it.effect("fails with an invalid document error when the object is not gzip", () =>
    Effect.gen(function* () {
      const { bucket, objects } = recordingBucket();
      const key = reportKey("run_1", 1);
      objects.set(key, utf8("plain text"));
      const error = yield* Effect.flip(readReportText(bucket, key));
      expect([error._tag, error.reason, error.scanId, error.message]).toEqual([
        "@isagentready/db/ScanDocumentError",
        "invalid",
        key,
        "gzip failed",
      ]);
    }),
  );
});
