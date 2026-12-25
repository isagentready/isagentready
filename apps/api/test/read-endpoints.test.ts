/**
 * The read endpoints on merged data: compact rankings, methodology,
 * checkpoints, benchmarks and the badge. The replay lane compares them with
 * Phoenix; these tests pin the rules that the controllers state.
 */
import { describe, expect, it } from "@effect/vitest";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { rankedWebsite } from "../../../packages/db/test/support/fixtures.ts";
import { parsePositiveInt, queryParams } from "../src/http/frame/params.ts";
import { rankingOptions } from "../src/http/handlers/rankingsHandlers.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";
const NOW = 1_800_000_000_000;

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const get = (path: string, headers: Record<string, string> = {}) =>
  serve(new Request(`${BASE}${path}`, { headers }));

const json = (response: Response) => Effect.promise(() => response.json());
const text = (response: Response) => Effect.promise(() => response.text());

describe("query parameters (Plug.Conn.Query)", () => {
  it("takes the last value of a repeated key, and sees a bracket key as no string", () => {
    const params = queryParams(new URL("https://x.test/?a=1&a=2&b[]=3&c="));
    expect(params.text("a")).toBe("2");
    expect(params.param("b")).toEqual({ _tag: "Structured" });
    expect(params.text("c")).toBe("");
    expect(params.param("d")).toEqual({ _tag: "Absent" });
  });

  it("reads the leading integer above 0, as parse_int/2", () => {
    expect(parsePositiveInt("3abc", 1)).toBe(3);
    expect(parsePositiveInt("0", 1)).toBe(1);
    expect(parsePositiveInt("-2", 1)).toBe(1);
    expect(parsePositiveInt(" 3", 1)).toBe(1);
    expect(parsePositiveInt(undefined, 25)).toBe(25);
  });
});

describe("rankingOptions (RankingsController)", () => {
  const options = (query: string) =>
    rankingOptions(queryParams(new URL(`https://x.test/?${query}`)));

  it("caps per_page at 100 and maps the category slug", () => {
    expect(options("per_page=500&category=search")).toMatchObject({
      perPage: 100,
      category: "structured_data",
    });
  });

  it("sorts by score for an unknown category, also when a sort is given", () => {
    expect(options("category=bogus&sort=domain")).toMatchObject({ sort: "score_desc" });
    expect(options("category=bogus")).not.toHaveProperty("category");
  });

  it("drops an unknown grade range, sort and industry", () => {
    const result = options("grade_range=x&sort=y&industry=z");
    expect(result.sort).toBe("score_desc");
    expect(result).not.toHaveProperty("gradeRange");
    expect(result).not.toHaveProperty("industry");
  });

  it("drops Object.prototype keys as grade_range", () => {
    expect(options("grade_range=toString")).not.toHaveProperty("gradeRange");
    expect(options("grade_range=constructor")).not.toHaveProperty("gradeRange");
    expect(options("grade_range=__proto__")).not.toHaveProperty("gradeRange");
  });
});

describe("the compact rankings", () => {
  it.effect("lists a ranked website with its selected profile", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("ranked.example", 82, NOW - 1000, { methodologyVersion: "2027-01" });
        const response = yield* get("/api/v2/rankings");
        expect(response.status).toBe(200);
        expect(yield* json(response)).toMatchObject({
          entries: [{ domain: "ranked.example", overall_score: 82, letter_grade: "A" }],
          total: 1,
          page: 1,
          per_page: 25,
          total_pages: 1,
        });
      }),
    ),
  );

  it.effect("refuses an unknown profile and a search that is not a string", () =>
    run(
      Effect.gen(function* () {
        const profile = yield* get("/api/v2/rankings?profile=");
        expect(profile.status).toBe(400);
        expect(yield* json(profile)).toMatchObject({ error: "invalid_profile" });
        const search = yield* get("/api/v2/rankings?search[]=x");
        expect(yield* json(search)).toMatchObject({ error: "bad_request" });
      }),
    ),
  );

  it.effect("ignores Object.prototype keys in grade_range on v1 and v2 rankings", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("ranked.example", 82, NOW - 1000, { methodologyVersion: "2027-01" });
        const v1 = yield* get("/api/v1/rankings?grade_range=toString");
        expect(v1.status).toBe(200);
        expect(yield* json(v1)).toMatchObject({ total: 1 });
        const v2 = yield* get("/api/v2/rankings?grade_range=toString");
        expect(v2.status).toBe(200);
        expect(yield* json(v2)).toMatchObject({
          entries: [{ domain: "ranked.example" }],
          total: 1,
        });
        const v2Ctor = yield* get("/api/v2/rankings?grade_range=constructor");
        expect(v2Ctor.status).toBe(200);
        expect(yield* json(v2Ctor)).toMatchObject({ total: 1 });
      }),
    ),
  );

  it.effect("filters grade_range with the 75 and 60 boundaries", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("high.example", 75, NOW - 1000, { methodologyVersion: "2027-01" });
        yield* rankedWebsite("mid-top.example", 74, NOW - 2000, { methodologyVersion: "2027-01" });
        yield* rankedWebsite("mid-low.example", 60, NOW - 3000, { methodologyVersion: "2027-01" });
        yield* rankedWebsite("low.example", 59, NOW - 4000, { methodologyVersion: "2027-01" });

        const high = yield* get("/api/v2/rankings?grade_range=high");
        expect(high.status).toBe(200);
        expect(yield* json(high)).toMatchObject({
          entries: [{ domain: "high.example", overall_score: 75 }],
          total: 1,
        });
        const mid = yield* get("/api/v2/rankings?grade_range=mid");
        expect(mid.status).toBe(200);
        expect(yield* json(mid)).toMatchObject({
          entries: [
            { domain: "mid-top.example", overall_score: 74 },
            { domain: "mid-low.example", overall_score: 60 },
          ],
          total: 2,
        });
        const low = yield* get("/api/v2/rankings?grade_range=low");
        expect(low.status).toBe(200);
        expect(yield* json(low)).toMatchObject({
          entries: [{ domain: "low.example", overall_score: 59 }],
          total: 1,
        });
      }),
    ),
  );
});

describe("methodology and checkpoints", () => {
  it.effect("give a dated version the long cache and the current version the short one", () =>
    run(
      Effect.gen(function* () {
        const current = yield* get("/api/v2/methodology");
        expect(current.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=300");
        const dated = yield* get("/api/v2/methodology/2026-10-30");
        expect(dated.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=86400");
        const unknown = yield* get("/api/v2/methodology/1999-01-01");
        expect(unknown.status).toBe(404);
        expect(yield* json(unknown)).toMatchObject({ error: "unknown_methodology_version" });
      }),
    ),
  );

  it.effect("refuse an empty or unknown filter and an unknown checkpoint", () =>
    run(
      Effect.gen(function* () {
        expect((yield* get("/api/v2/checkpoints?strength=")).status).toBe(400);
        expect((yield* get("/api/v2/checkpoints?stage=bad")).status).toBe(400);
        const missing = yield* get('/api/v2/checkpoints/a"b');
        expect(yield* json(missing)).toMatchObject({
          error: "checkpoint_not_found",
          detail: 'No checkpoint has the id "a\\"b"',
        });
      }),
    ),
  );

  it.effect("answer an unknown benchmark version with the 404 problem", () =>
    run(
      Effect.gen(function* () {
        const response = yield* get("/api/v2/benchmarks/state-of-agent-ready-web/2026-q1");
        expect(response.status).toBe(404);
      }),
    ),
  );

  it.live("reads the latest published benchmark once for a contract 4.0 scan report", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      return yield* Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult(["1.2"]));
        const benchmarks = yield* Benchmarks;
        const reads = yield* Ref.make(0);
        const response = yield* get("/api/v2/scans/site.example.com/report").pipe(
          Effect.provideService(Benchmarks, {
            ...benchmarks,
            latestPublishedReport: Effect.andThen(
              Ref.update(reads, (count) => count + 1),
              benchmarks.latestPublishedReport,
            ),
          }),
        );
        expect(response.status).toBe(200);
        expect(yield* Ref.get(reads)).toBe(1);
      }).pipe(Effect.provide(services(recorder, open)));
    }),
  );
});

describe("the readiness badge", () => {
  it.effect("serves a ranked badge with its ETag, and 304 for a matching If-None-Match", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("badge.example", 82, NOW - 1000);
        const response = yield* get("/badge/www.badge.example.svg");
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
        expect(yield* text(response)).toContain("AI-ready: A 82");
        const etag = response.headers.get("etag") ?? "";
        expect(etag).toMatch(/^"[0-9a-f]{32}"$/u);
        const cached = yield* get("/badge/badge.example.svg", { "if-none-match": `W/${etag}` });
        expect(cached.status).toBe(304);
      }),
    ),
  );

  it.effect("serves the not scanned badge briefly, and 404 without the .svg extension", () =>
    run(
      Effect.gen(function* () {
        const unknown = yield* get("/badge/unknown.example.svg");
        expect(unknown.headers.get("cache-control")).toBe("public, max-age=300");
        expect(yield* text(unknown)).toContain("not scanned");
        expect((yield* get("/badge/unknown.example")).status).toBe(404);
      }),
    ),
  );
});
