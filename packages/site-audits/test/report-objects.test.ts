/** The R2 object of a site audit report: key, gzip body, metadata and digest. */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { type DocumentBucket, memoryBucket } from "@isagentready/db/ScanDocumentStore";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { hex, sha256, utf8 } from "../src/Crypto.ts";
import { putReportObject, readOwnReport, readReportText, reportKey } from "../src/ReportObjects.ts";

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
      const digest = yield* putReportObject(bucket, "run_1", { generation: 2, attempt: 1 }, report);
      const key = "site-audits/run_1/2.json";
      expect(reportKey("run_1", 2)).toBe(key);
      expect(hex(digest.sha256)).toBe(yield* digestOf(report));
      expect(metadata.get(key)).toEqual({
        "content-type": "application/json",
        "content-encoding": "gzip",
        attempt: "1",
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
      const digest = yield* putReportObject(
        writeOnly,
        "run_1",
        { generation: 1, attempt: 1 },
        "first",
      );
      expect(hex(digest.sha256)).toBe(yield* digestOf("first"));
    }),
  );

  it.effect("keeps the first report of an attempt and gives its digest to a later write", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      yield* putReportObject(bucket, "run_1", { generation: 1, attempt: 1 }, "first");
      const later = yield* putReportObject(
        bucket,
        "run_1",
        { generation: 1, attempt: 1 },
        "second",
      );
      expect(hex(later.sha256)).toBe(yield* digestOf("first"));
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.some("first"));
      const next = yield* putReportObject(bucket, "run_1", { generation: 2, attempt: 1 }, "second");
      expect(hex(next.sha256)).toBe(yield* digestOf("second"));
    }),
  );

  const putAttempt = (bucket: DocumentBucket["Service"], attempt: number, report: string) =>
    Effect.map(putReportObject(bucket, "run_1", { generation: 1, attempt }, report), (stored) =>
      hex(stored.sha256),
    );

  it.effect("replaces only the report of an earlier attempt", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      expect(yield* putAttempt(bucket, 1, "first")).toBe(yield* digestOf("first"));
      expect(yield* putAttempt(bucket, 2, "second")).toBe(yield* digestOf("second"));
      expect(yield* putAttempt(bucket, 1, "late")).toBe(yield* digestOf("second"));
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.some("second"));
    }),
  );

  it.effect("keeps a report without an attempt number, which an earlier Worker can publish", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      const earlier: DocumentBucket["Service"] = {
        ...bucket,
        create: (key, body) => bucket.create(key, body, {}),
      };
      yield* putAttempt(earlier, 1, "old");
      expect(yield* putAttempt(bucket, 2, "second")).toBe(yield* digestOf("old"));
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.some("old"));
    }),
  );

  it.effect.each([
    { attempt: 2, other: 3, kept: "attempt 3" },
    { attempt: 3, other: 2, kept: "attempt 3" },
  ])("keeps $kept when attempt $other writes before attempt $attempt", ({ attempt, other, kept }) =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      yield* putAttempt(bucket, 1, "attempt 1");
      const raced: DocumentBucket["Service"] = {
        ...bucket,
        replace: (...write) =>
          Effect.andThen(putAttempt(bucket, other, `attempt ${other}`), bucket.replace(...write)),
      };
      expect(yield* putAttempt(raced, attempt, `attempt ${attempt}`)).toBe(yield* digestOf(kept));
      expect(yield* readReportText(bucket, reportKey("run_1", 1))).toEqual(Option.some(kept));
    }),
  );
});

describe("a report that is not in the bucket after a refused write", () => {
  it.effect("fails, so the store tries the write again", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      yield* putReportObject(bucket, "run_1", { generation: 1, attempt: 1 }, "first");
      const missing: DocumentBucket["Service"] = { ...bucket, get: () => Effect.succeedNone };
      const claim = { generation: 1, attempt: 1 };
      const error = yield* Effect.flip(putReportObject(missing, "run_1", claim, "second"));
      expect(error.reason).toBe("missing");
    }),
  );
});

describe("readOwnReport", () => {
  const claim = { generation: 1, attempt: 2 };

  it.effect("reads only a report that this attempt stored", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      expect(yield* readOwnReport(bucket, "run_1", claim)).toEqual(Option.none());
      yield* putReportObject(bucket, "run_1", { generation: 1, attempt: 1 }, "first");
      expect(yield* readOwnReport(bucket, "run_1", claim)).toEqual(Option.none());
      const stored = yield* putReportObject(bucket, "run_1", claim, "second");
      expect(yield* readOwnReport(bucket, "run_1", claim)).toEqual(Option.some(stored));
    }),
  );

  it.effect("reads nothing for a damaged object or for an object without a number", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      const key = reportKey("run_1", 1);
      yield* bucket.create(key, utf8("not gzip"), { attempt: "2" });
      expect(yield* readOwnReport(bucket, "run_1", claim)).toEqual(Option.none());
      yield* bucket.create(reportKey("run_2", 1), utf8("old"), {});
      expect(yield* readOwnReport(bucket, "run_2", claim)).toEqual(Option.none());
    }),
  );

  it.effect("fails when the bucket does not answer", () =>
    Effect.gen(function* () {
      const { bucket } = recordingBucket();
      const down = new ScanDocumentError({ scanId: "key", reason: "storage", message: "down" });
      const broken: DocumentBucket["Service"] = { ...bucket, version: () => Effect.fail(down) };
      expect(yield* Effect.flip(readOwnReport(broken, "run_1", claim))).toEqual(down);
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
