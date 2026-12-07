/**
 * The findings of the independent review of the scan reports. Each case
 * failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { projectionBuilder } from "../src/reports/builder.ts";
import { completionOf, ScanDocument, storedCompletionOf } from "../src/scans/document.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const get = (path: string) =>
  Effect.gen(function* () {
    const response = yield* serve(new Request(`${BASE}${path}`));
    const text = yield* Effect.promise(() => response.text());
    const body = Option.getOrElse(
      Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text),
      () => null,
    );
    return { status: response.status, body: fieldsOf(body) };
  });

/** A converted document of an old scan, with the nulls that PostgreSQL allows. */
const convertedDocument = {
  schema: "scan-document/1",
  scan: {
    id: "s-legacy",
    website_id: "w-legacy",
    domain: "legacy.example.com",
    url: "https://legacy.example.com",
    status: "completed",
    methodology_version: null,
    overall_score: 50,
    letter_grade: "C",
    scan_duration_ms: null,
    inserted_at: "2026-03-01T10:00:00.000000Z",
    started_at: null,
    completed_at: null,
    training_exposure: null,
    waf_info: null,
    profile_results: null,
    surface_classification: null,
    score_components: null,
  },
  categories: [
    {
      category: "security",
      score: 0,
      max_score: 10,
      weight: 15,
      checkpoints: [
        {
          checkpoint_id: "5.1",
          name: "HTTPS",
          status: "fail",
          score: 0,
          max_score: 10,
          reason_code: null,
          evidence_tier: null,
          score_role: null,
          profile_applicability: null,
          surface_applicability: null,
          details: null,
          details_bindings: null,
          recommendation: null,
          recommendation_bindings: null,
          why: null,
          code_example: null,
          references: null,
          observed: null,
        },
      ],
    },
  ],
  public_snapshot: null,
};

const storeConverted = Effect.gen(function* () {
  const store = yield* ScanDocumentStore;
  const text = Option.getOrElse(
    Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(convertedDocument),
    () => "",
  );
  const stored = yield* store.putText("s-legacy", text);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at)
    VALUES ('w-legacy', 'https://legacy.example.com', 'legacy.example.com', 1, 1)`;
  yield* sql`INSERT INTO scans (id, website_id, status, overall_score, letter_grade,
      inserted_at, updated_at, completed_at, ranking_overall_score, ranking_letter_grade,
      ranking_projection_version, ranking_v1_profile_results, document_sha256)
    VALUES ('s-legacy', 'w-legacy', 'completed', 50, 'C', 2, 2, 3, 50, 'C', 2, '{}',
      ${stored.sha256})`;
});

describe("the scan reports (review findings)", () => {
  it.live("finding 1: reads a converted document with null details and times", () =>
    run(
      Effect.gen(function* () {
        yield* storeConverted;
        const scan = yield* get("/api/v1/scan/legacy.example.com");
        expect(scan.status).toBe(200);
        expect(scan.body).toMatchObject({
          completed_at: "2026-03-01T10:00:00.000000Z",
          scan_duration_ms: 0,
        });
        yield* completedScan("current.example.com", completeResult());
        const rankings = yield* get("/api/v1/rankings");
        expect(rankings.status).toBe(200);
        expect(
          Arr.map(
            Arr.filter(
              Arr.isArray(rankings.body["entries"]) ? rankings.body["entries"] : [],
              Predicate.isObject,
            ),
            (entry) => entry["domain"],
          ),
        ).toEqual(["current.example.com"]);
      }),
    ),
  );

  it.live("finding 2: leaves a ranked scan without a readable document out of the page", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("good.example.com", completeResult());
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at)
          VALUES ('w-missing', 'https://missing.example.com', 'missing.example.com', 1, 1)`;
        yield* sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at,
            updated_at, completed_at, ranking_overall_score, ranking_letter_grade,
            ranking_projection_version, ranking_headline, ranking_v1_profile_results, document_sha256)
          VALUES ('s-missing', 'w-missing', 'completed', '2027-01', 2, 2, 3, 50, 'D', 3,
            '{"status":"scored","reason":null,"categories":[]}', '{}', randomblob(32))`;
        const rankings = yield* get("/api/v1/rankings");
        expect(rankings.status).toBe(200);
        expect(rankings.body["total"]).toBe(2);
        const entries = Arr.isArray(rankings.body["entries"]) ? rankings.body["entries"] : [];
        expect(
          Arr.map(Arr.filter(entries, Predicate.isObject), (entry) => entry["domain"]),
        ).toEqual(["good.example.com"]);
      }),
    ),
  );

  it.live("finding 3: the rankings read no benchmark rates", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("good.example.com", completeResult());
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE benchmark_reports`;
        expect((yield* get("/api/v1/rankings")).status).toBe(200);
      }),
    ),
  );

  it.effect(
    "finding 4: a document that the builder cannot read completes with its stored headline",
    () =>
      Effect.gen(function* () {
        const document = yield* Schema.decodeUnknownEffect(ScanDocument)({
          ...convertedDocument,
          scan: { ...convertedDocument.scan, domain: "", completed_at: "2026-03-01T10:00:01Z" },
          categories: [],
        });
        const sha = new Uint8Array(32);
        expect(Result.isFailure(completionOf(document, sha, projectionBuilder))).toBe(true);
        expect(storedCompletionOf(document, sha).ranking).toMatchObject({
          overallScore: 50,
          letterGrade: "C",
          v1ProfileResults: {},
        });
      }),
  );

  it.live("finding 5: a new document writes its times with 6 fraction digits", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult());
        const scan = yield* get("/api/v1/scan/site.example.com");
        expect(String(scan.body["completed_at"])).toMatch(/\.\d{6}Z$/u);
        expect(String(scan.body["scanned_at"])).toMatch(/\.\d{6}Z$/u);
      }),
    ),
  );

  it.live("finding 6: the domain of a scan route follows PublicScanRoutes.normalize_domain/1", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult());
        expect((yield* get("/api/v1/scan/www.www.site.example.com")).status).toBe(200);
        expect((yield* get("/api/v1/scan/%20https%3A%2F%2Fsite.example.com")).status).toBe(404);
      }),
    ),
  );
});
