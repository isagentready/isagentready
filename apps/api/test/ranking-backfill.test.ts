import { describe, expect, it } from "@effect/vitest";
import { Scanning } from "@isagentready/db/Scanning";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { projectionBuilder } from "../src/reports/builder.ts";
import {
  buildScanDocument,
  completionOf,
  ScanDocument,
  storedCompletionOf,
} from "../src/scans/document.ts";
import { backfillRankingHeadlines } from "../src/scans/backfill.ts";
import { completeResult, completedWorkflowScan } from "./support/results.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

describe("the ranking backfill", () => {
  it.effect("repairs a completion that could not build its public report", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const scanning = yield* Scanning;
        const website = yield* scanning.findOrCreateWebsite({
          url: "https://repair.example.com/",
          domain: "repair.example.com",
        });
        const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: website.id }], {
          methodologyVersion: "2027-01",
        });
        if (scan === undefined) return yield* Effect.die("Missing scan");
        const document = buildScanDocument({
          scan,
          website: { ...website, domain: "" },
          result: completeResult(),
          completedAt: 1,
        });
        const stored = yield* (yield* ScanDocumentStore).put(scan.id, document);
        expect(Result.isFailure(completionOf(document, stored.sha256, projectionBuilder))).toBe(
          true,
        );
        yield* scanning.completeScan(storedCompletionOf(document, stored.sha256));
        const fallback = Option.getOrThrow(yield* scanning.getScan(scan.id));
        expect(fallback).toMatchObject({
          status: "completed",
          ranking_headline: null,
          ranking_overall_score: null,
        });
        expect(yield* backfillRankingHeadlines()).toBe(1);
        const repaired = Option.getOrThrow(yield* scanning.getScan(scan.id));
        expect(repaired).toMatchObject({
          ranking_overall_score: 100,
          ranking_headline: { status: "scored" },
        });
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );

  it.effect("processes a bounded batch, retries bad documents and writes each scan once", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const scanId = yield* completedWorkflowScan("valid.example.com", completeResult());
        const sql = yield* SqlClient.SqlClient;
        const scanning = yield* Scanning;
        const before = Option.getOrThrow(yield* scanning.getScan(scanId));
        const sha = before.document_sha256 ?? new Uint8Array();
        const store = yield* ScanDocumentStore;
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)(
          yield* store.get(scanId, sha),
        );
        yield* sql`UPDATE scans SET ranking_headline = NULL, ranking_projection_version = 2,
          ranking_overall_score = 10, ranking_letter_grade = 'F',
          ranking_v1_profile_results = '{"agent_ready":{"score":47}}' WHERE id = ${scanId}`;
        const missing = { ...document, scan: { ...document.scan, id: "!absent" } };
        const backup = yield* store.put("backup", missing);
        const malformed = yield* store.put("!malformed", {});
        yield* store.put("!corrupt", {});
        yield* store.put("!foreign", document);
        const candidates = [
          ["!absent", backup.sha256],
          ["!corrupt", sha],
          ["!foreign", sha],
          ["!malformed", malformed.sha256],
        ] as const;
        // These ids precede the UUID of the valid scan.
        for (const [id, digest] of candidates) {
          yield* sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at,
            updated_at, completed_at, ranking_projection_version, document_sha256)
            VALUES (${id}, ${before.website_id}, 'completed', '2027-01', 0, 0, 0, 2, ${digest})`;
        }
        expect(yield* backfillRankingHeadlines(-1)).toBe(0);
        expect(yield* backfillRankingHeadlines(4)).toBe(0);
        const pending = Option.getOrThrow(yield* scanning.getScan(scanId));
        expect(pending.ranking_overall_score).toBe(10);
        const updates = yield* Effect.all(
          [backfillRankingHeadlines(1), backfillRankingHeadlines(1)],
          {
            concurrency: 2,
          },
        );
        expect(updates[0] + updates[1]).toBe(1);
        const projected = Option.getOrThrow(yield* scanning.getScan(scanId));
        expect(projected).toMatchObject({
          ranking_overall_score: 100,
          ranking_letter_grade: "A",
          ranking_v1_profile_results: { agent_ready: { score: 47 } },
          ranking_headline: { status: "scored" },
          ranking_projection_version: 3,
        });
        const rows = yield* sql`SELECT id, ranking_projection_version, ranking_retry_at FROM scans
          WHERE id < '0' ORDER BY id`;
        expect(rows).toMatchObject([
          { id: "!absent", ranking_projection_version: 2, ranking_retry_at: expect.any(Number) },
          { id: "!corrupt", ranking_projection_version: 2, ranking_retry_at: expect.any(Number) },
          { id: "!foreign", ranking_projection_version: 2, ranking_retry_at: expect.any(Number) },
          { id: "!malformed", ranking_projection_version: 2, ranking_retry_at: expect.any(Number) },
        ]);
        yield* store.put("!absent", missing);
        expect(yield* backfillRankingHeadlines(8)).toBe(0);
        yield* TestClock.adjust("1 day");
        expect(yield* backfillRankingHeadlines(8)).toBe(1);
        const recovered = Option.getOrThrow(yield* scanning.getScan("!absent"));
        expect(recovered).toMatchObject({
          ranking_overall_score: 100,
          ranking_projection_version: 3,
          ranking_retry_at: null,
        });
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );
});
