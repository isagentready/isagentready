/**
 * Review of methodology 2027-01 in the API: a scan without a headline (not
 * measurable or incomplete) gets no score, no grade and no rank on any
 * published endpoint.
 */
import { describe, expect, it } from "@effect/vitest";
import { Scanning } from "@isagentready/db/Scanning";
import { rankedWebsite } from "../../../packages/db/test/support/fixtures.ts";
import type { ScanResult } from "@isagentready/scan-runner/protocol";
import { methodologyRegistry } from "@isagentready/scanner/methodology-registry";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";
/** 2026-12-01T00:00:00Z, a fixed time for the test clock. */
const NOW = 1_796_083_200_000;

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

const get = (path: string) =>
  Effect.gen(function* () {
    const response = yield* serve(new Request(`${BASE}${path}`));
    const text = yield* Effect.promise(() => response.text());
    return { status: response.status, text };
  });

const parse = (text: string): unknown =>
  Option.getOrNull(Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text));

const field = (value: unknown, key: string): unknown =>
  Predicate.isObject(value) && !Arr.isArray(value) ? Reflect.get(value, key) : undefined;

/**
 * The result that the runner sends for these checker results: the headline
 * comes from the scoring of the scanner, as in `apps/scan-runner`.
 */
const scoredResult = (
  failing: ReadonlyArray<string>,
  edit: (result: ScanResult) => ScanResult = (result) => result,
): ScanResult => {
  const result = edit(completeResult(failing));
  const scored = Result.getOrThrow(
    methodologyRegistry.scoreScan(result.categories, {
      methodologyVersion: result.methodology_version,
      surfaces: Arr.filter(
        Arr.isArray(result.surfaces) ? result.surfaces : [],
        (surface): surface is string => typeof surface === "string",
      ),
    }),
  );
  return {
    ...result,
    scores: {
      ...result.scores,
      overall_score: scored.overall_score,
      letter_grade: grade(scored.letter_grade),
      stable_core_score: scored.overall_score,
      score_components: Option.getOrNull(
        Schema.decodeUnknownOption(Schema.Json)(scored.score_components),
      ),
    },
  };
};

const grade = (value: string | null): ScanResult["scores"]["letter_grade"] =>
  value === "A" || value === "B" || value === "C" || value === "D" || value === "F" ? value : null;

/** A challenge page: the gate checkpoint fails with the challenge reason. */
const blocked = (): ScanResult =>
  scoredResult(["1.8", "1.2", "2.3"], (result) => ({
    ...result,
    categories: Arr.map(result.categories, (category) => ({
      ...category,
      checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
        checkpoint.id === "1.8"
          ? { ...checkpoint, reason_code: "bot_access_challenge" }
          : checkpoint,
      ),
    })),
  }));

describe("review: a not measurable scan on the published endpoints", () => {
  it.live("has no score and no grade in the runner result", () =>
    Effect.sync(() => {
      expect(blocked().scores.overall_score).toBeNull();
    }),
  );

  it.live("has no score and no grade on GET /api/v1/scan/{domain}", () =>
    run(
      Effect.gen(function* () {
        const id = yield* completedScan("blocked.example.com", blocked());
        const scan = Option.getOrThrow(yield* (yield* Scanning).getScan(id));
        expect(scan).toMatchObject({
          ranking_projection_version: 3,
          ranking_overall_score: null,
          ranking_letter_grade: null,
          ranking_headline: {
            status: "not_measurable",
            reason: "access_challenge",
            categories: expect.arrayContaining([
              expect.objectContaining({ id: "access_discovery", percentage: null }),
            ]),
          },
        });
        const v4 = yield* get("/api/v2/scans/blocked.example.com/report");
        const v4Body = parse(v4.text);
        expect(field(field(v4Body, "outcome"), "status")).toBe("not_measurable");
        // The scanner read the challenge page: no issue and no checkpoint behind the gate.
        expect(field(v4Body, "issues")).toEqual([]);
        const v4Categories = field(v4Body, "categories");
        expect(
          Arr.flatMap(Arr.isArray(v4Categories) ? v4Categories : [], (category) => {
            const checkpoints = field(category, "checkpoints");
            return Arr.isArray(checkpoints) ? checkpoints : [];
          }),
        ).toEqual([]);
        expect(
          Arr.map(Arr.isArray(v4Categories) ? v4Categories : [], (category) =>
            field(category, "state"),
          ),
        ).toEqual(["unavailable", "unavailable", "unavailable", "unavailable"]);
        expect(field(field(field(v4Body, "access_gate"), "blocker"), "reason_code")).toBe(
          "bot_access_challenge",
        );
        expect(field(field(field(v4Body, "access_gate"), "remedy"), "id")).toBe(
          "allow_verified_agents",
        );
        const v4Dutch = parse(
          (yield* get("/api/v2/scans/blocked.example.com/report?locale=nl")).text,
        );
        expect(
          field(field(field(field(v4Dutch, "access_gate"), "blocker"), "message"), "text"),
        ).toBe(
          "De homepage gaf de scanner een botcontrole. De scanner kon de site niet lezen, dus de site krijgt geen score.",
        );
        const v1 = yield* get("/api/v1/scan/blocked.example.com");
        const body = parse(v1.text);
        const categories = field(body, "categories");
        expect(field(body, "issues")).toEqual([]);
        expect(
          Arr.flatMap(Arr.isArray(categories) ? categories : [], (category) => {
            const checkpoints = field(category, "checkpoints");
            return Arr.map(Arr.isArray(checkpoints) ? checkpoints : [], (checkpoint) =>
              field(checkpoint, "id"),
            );
          }),
        ).toEqual(["1.1", "1.2", "1.8"]);
        // A scan without a headline has no grade, also not per category.
        expect(
          Arr.map(Arr.isArray(categories) ? categories : [], (category) => [
            field(category, "category"),
            field(category, "grade") ?? null,
          ]),
        ).toEqual([
          ["discovery", null],
          ["semantics", null],
          ["structured_data", null],
          ["agent_protocols", null],
          ["security", null],
        ]);
        expect({
          status: v1.status,
          overall_score: field(body, "overall_score") ?? null,
          letter_grade: field(body, "letter_grade") ?? null,
        }).toEqual({ status: v1.status, overall_score: null, letter_grade: null });
      }),
    ),
  );

  it.live("compares the shared headline axes and gives the reason for each unscored side", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("left.example.com", scoredResult([]));
        yield* completedScan("right.example.com", scoredResult([]));
        yield* completedScan("blocked.example.com", blocked());
        const compare = (right: string) =>
          get(`/pages/en/compare?a=left.example.com&b=${right}.example.com`);
        const pair = parse((yield* compare("right")).text);
        expect(pair).toMatchObject({
          comparable: true,
          categories: expect.arrayContaining([
            expect.objectContaining({ id: "access_discovery", a: 100, b: 100 }),
          ]),
          a: {
            segments: expect.arrayContaining([
              expect.objectContaining({ target: "cat-access_discovery" }),
            ]),
          },
        });
        expect(parse((yield* compare("blocked")).text)).toMatchObject({
          comparable: false,
          a: { score: 100 },
          b: { score: null, outcome: "not_measurable", outcomeReason: "access_challenge" },
        });
      }),
    ),
  );

  it.effect("lists the latest blocked result without a rank and keeps older results apart", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("open.example.com", scoredResult([]));
        const blockedId = yield* completedScan("blocked.example.com", blocked());
        yield* rankedWebsite("earlier.example.com", 96, NOW - 2_000, {
          methodologyVersion: "2026-10-30",
        });
        const blockedPage = yield* get("/pages/en/rankings/not-measurable");
        expect(blockedPage.status).toBe(200);
        expect(parse(blockedPage.text)).toMatchObject({
          group: "not-measurable",
          sites: [{ domain: "blocked.example.com", scanId: blockedId, reason: "access_challenge" }],
        });
        expect(parse((yield* get("/pages/en/rankings/historical")).text)).toMatchObject({
          group: "historical",
          sites: [{ domain: "earlier.example.com", methodologyVersion: "2026-10-30" }],
        });
      }),
    ),
  );

  it.live("ranks only sites with a score for the selected headline category", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("open.example.com", scoredResult(["ia.semantic-structure"]));
        yield* completedScan("blocked.example.com", blocked());
        const response = yield* get("/pages/nl/rankings?category=access-discovery");
        expect(parse(response.text)).toMatchObject({
          params: { category: "access-discovery" },
          total: 1,
          categories: [
            { slug: "access-discovery" },
            { slug: "readable-content" },
            { slug: "interaction" },
            { slug: "agent-interfaces" },
          ],
          rows: [
            {
              domain: "open.example.com",
              categories: expect.arrayContaining([
                expect.objectContaining({ slug: "access-discovery", score: 100, weight: 35 }),
                expect.objectContaining({
                  slug: "readable-content",
                  highlights: expect.arrayContaining([
                    expect.objectContaining({
                      name: "Semantische structuur en landmarks",
                      status: "fail",
                    }),
                  ]),
                }),
              ]),
            },
          ],
        });
      }),
    ),
  );

  it.live("withholds the previous score on the badge until the stored headline is verified", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedScan("upgraded.example.com", scoredResult([]));
        const getBadge = () => get("/badge/upgraded.example.com.svg");
        expect((yield* getBadge()).text).toContain("AI-ready: A 100");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE scans SET ranking_headline = NULL, ranking_projection_version = 2 WHERE id = ${scanId}`;
        expect((yield* getBadge()).text).toContain("AI-ready: score unavailable");
      }),
    ),
  );

  it.live("does not rank, and has no graded badge", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("blocked.example.com", blocked());
        const rankings = yield* get("/api/v2/rankings");
        expect(field(parse(rankings.text), "total")).toBe(0);
        const badge = yield* get("/badge/blocked.example.com.svg");
        expect(badge.text).toContain("AI-ready: not measurable");
      }),
    ),
  );

  it.effect("replaces the grade of an older scan on the badge when the new scan is blocked", () =>
    run(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        // The site had grade A+ (96) under 2026-10-30. Its new scan is blocked.
        // 40 days ago: past the scan cooldown, so the new scan starts.
        yield* rankedWebsite("was-open.example.com", 96, NOW - 40 * 86_400_000, {
          methodologyVersion: "2026-10-30",
        });
        // The fixture moved the test clock to the old scan; the new scan runs now.
        yield* TestClock.setTime(NOW);
        const before = yield* get("/badge/was-open.example.com.svg");
        expect(before.text).toContain("96");
        yield* completedScan("was-open.example.com", blocked());
        const after = yield* get("/badge/was-open.example.com.svg");
        expect(after.text).toContain("AI-ready: not measurable");
        expect(after.text).not.toContain("96");
        expect(after.text).not.toContain("A+");
      }),
    ),
  );
});

describe("review: the published shapes for a scored scan under 2027-01", () => {
  it.live("keeps a boolean `applicable` in the compact ranking profile", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", scoredResult([]));
        const rankings = yield* get("/api/v2/rankings?profile=ai_search_visibility");
        const entries = field(parse(rankings.text), "entries");
        const first = Arr.isArray(entries) ? entries[0] : undefined;
        expect(field(first, "overall_score")).toBe(100);
        expect(typeof field(field(first, "profile"), "applicable")).toBe("boolean");
      }),
    ),
  );

  it.live("serves GET /api/v1/rankings entries with the four published profiles", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", scoredResult([]));
        const rankings = yield* get("/api/v1/rankings");
        const entries = field(parse(rankings.text), "entries");
        const first = Arr.isArray(entries) ? entries[0] : undefined;
        const profiles = field(first, "profiles");
        expect(
          Arr.sort(Predicate.isObject(profiles) ? Rec.keys(profiles) : [], Order.String),
        ).toEqual([
          "agentic_commerce",
          "ai_search_visibility",
          "api_tool_readiness",
          "browser_agent_usability",
        ]);
      }),
    ),
  );

  it.live("gives the headline of the scan on GET /api/v1/scan/{domain}", () =>
    run(
      Effect.gen(function* () {
        // 1.2 fails: Access and discovery is 45 of 65, the headline is 87 (B).
        const result = scoredResult(["1.2"]);
        expect(result.scores.overall_score).toBe(87);
        yield* completedScan("site.example.com", result);
        const v1 = yield* get("/api/v1/scan/site.example.com");
        const body = parse(v1.text);
        expect(field(body, "overall_score")).toBe(87);
        expect(field(body, "letter_grade")).toBe("B");
        // v1 lists the five evidence categories of the scan; under 2027-01 they
        // have no grade and no percentage. The four headline categories are in
        // contract 4.0 (GET /api/v2/scans/{domain}/report).
        const categories = field(body, "categories");
        const list = Arr.isArray(categories) ? categories : [];
        expect(Arr.map(list, (category) => field(category, "grade") ?? null)).toEqual(
          Arr.map(list, () => null),
        );
      }),
    ),
  );
});
