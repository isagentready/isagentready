/**
 * The switches of a test lane: a deploy without them has no test route, and a
 * switch outside a test lane stops the deploy.
 */
import { describe, expect, it } from "@effect/vitest";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { PageScanning } from "@isagentready/db/PageScanning";
import { Scanning } from "@isagentready/db/Scanning";
import { TestClock } from "effect/testing";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import {
  noTestRoutes,
  outboundTestHooksConfig,
  requireTestLane,
  runnerFixturesConfig,
  siteAuditTestConfig,
  testHooksConfig,
  testRoutesConfig,
} from "../src/config/testLane.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";
import { quotaClock } from "../src/config/quotaClock.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";

const withEnv = (env: Readonly<Record<string, string>>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env));

const servicesOf = (recorder: Recorder, open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof servicesOf>>>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(servicesOf(recorder, open)));
  });

const seedRequest = (): Request =>
  new Request("https://api.example/internal/test/scans", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.7" },
    // A fixed JSON body: a pending scan needs no document.
    body: '{"domain":"seeded.example","methodology_version":"2026-08-24","overall_score":null,"document":null,"status":"pending"}',
  });

const benchmarkSeedRequest = (): Request =>
  new Request("https://api.example/internal/test/benchmarks", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.7" },
    body: '{"version":"seeded-bench-v1","cohort_version":"seeded-bench-v1-cohort","methodology_version":"2026-08-12","profile":"ai_search_visibility","analysis_version":"1","status":"published","actual_window_start":1783036800000,"actual_window_end":1783040400000,"snapshot":{"limitations":["self_selection"]}}',
  });

describe("the seed route of the stack lane", () => {
  it.effect("does not exist in a build without the switch", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(seedRequest(), noTestRoutes);
        expect(response.status).toBe(404);
        const scanning = yield* Scanning;
        expect(Option.isNone(yield* scanning.latestScanByDomain("seeded.example"))).toBe(true);
        const benchRes = yield* serve(benchmarkSeedRequest(), noTestRoutes);
        expect(benchRes.status).toBe(404);
        const benchmarks = yield* Benchmarks;
        expect(Option.isNone(yield* benchmarks.getReportByVersion("seeded-bench-v1"))).toBe(true);
      }),
    ),
  );

  it.effect("stores a scan and a benchmark report in a build with the switch", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(seedRequest(), { seedScans: true });
        expect(response.status).toBe(200);
        const scanning = yield* Scanning;
        expect(Option.isSome(yield* scanning.latestScanByDomain("seeded.example"))).toBe(true);
        const benchRes = yield* serve(benchmarkSeedRequest(), { seedScans: true });
        expect(benchRes.status).toBe(200);
        const benchmarks = yield* Benchmarks;
        expect(
          Option.isSome(yield* benchmarks.getReportByVersion("seeded-bench-v1", "published")),
        ).toBe(true);
      }),
    ),
  );
});

describe("the page scan routes of the stack lane", () => {
  const url = "https://api.example/internal/test/page-scans";
  const start = (): Request =>
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.7" },
      body: '{"url":"https://seeded.example/docs"}',
    });
  const enabled = Effect.provideService(PageScansEnabled, true);

  it.effect("answer 404 without the switch, and while page scans are off", () =>
    run(
      Effect.gen(function* () {
        expect((yield* serve(start(), noTestRoutes).pipe(enabled)).status).toBe(404);
        expect((yield* serve(start(), { seedScans: true })).status).toBe(404);
        const targets = yield* (yield* PageScanning).targetsByDomain("seeded.example", "/docs");
        expect(targets).toEqual([]);
      }),
    ),
  );

  it.effect("start a page scan and read its row", () =>
    run(
      Effect.gen(function* () {
        const response = yield* serve(start(), { seedScans: true });
        expect(response.status).toBe(200);
        const body: unknown = yield* Effect.promise(() => response.json());
        expect(body).toMatchObject({ state: "created", cancel_token: expect.any(String) });
        const id = typeof body === "object" && body !== null && "id" in body ? body.id : "";
        const read = yield* serve(new Request(`${url}/${String(id)}`), { seedScans: true });
        expect(yield* Effect.promise(() => read.json())).toMatchObject({
          id,
          status: "pending",
          document: null,
        });
      }).pipe(enabled),
    ),
  );
});

describe("the switches of a test lane", () => {
  it.effect("use the live quota clock unless the tools test supplies a clock port", () =>
    Effect.gen(function* () {
      const clock = yield* quotaClock.pipe(withEnv({}));
      yield* TestClock.setTime(1_234);
      expect(yield* clock.currentTimeMillis).toBe(1_234);
      yield* TestClock.adjust(1);
      expect(yield* clock.currentTimeMillis).toBe(1_235);
      const outside = yield* Effect.exit(
        quotaClock.pipe(withEnv({ TEST_QUOTA_CLOCK_PORT: "12345" })),
      );
      expect(Exit.isFailure(outside)).toBe(true);
    }),
  );

  it.effect("give no test route without a switch", () =>
    Effect.gen(function* () {
      expect(yield* testRoutesConfig.pipe(withEnv({}))).toEqual(noTestRoutes);
      expect(yield* testRoutesConfig.pipe(withEnv({ ALCHEMY_TEST_STAGE: "lane" }))).toEqual(
        noTestRoutes,
      );
    }),
  );

  it.effect("add the seed route in a test lane", () =>
    Effect.gen(function* () {
      const routes = yield* testRoutesConfig.pipe(
        withEnv({ SCAN_PAGE_TEST_SEED: "1", ALCHEMY_TEST_STAGE: "lane" }),
      );
      expect(routes.seedScans).toBe(true);
    }),
  );

  it.effect("requires a test stage for rendering hooks and fixture hosts", () =>
    Effect.gen(function* () {
      for (const name of ["RENDERING_TEST_HOOKS", "RENDERING_TEST_FAIL_FIRST_PRINT"]) {
        const denied = yield* Effect.exit(testHooksConfig.pipe(withEnv({ [name]: "1" })));
        expect(Exit.isFailure(denied)).toBe(true);
      }
      const flags = { RENDERING_TEST_HOOKS: "1", RENDERING_TEST_FAIL_FIRST_PRINT: "1" };
      expect(
        yield* testHooksConfig.pipe(withEnv({ ...flags, ALCHEMY_TEST_STAGE: "lane" })),
      ).toEqual({
        enabled: true,
        failFirstPrint: true,
      });
      const fixture = { SCAN_RUNNER_FIXTURES: "1" };
      const denied = yield* Effect.exit(siteAuditTestConfig.pipe(withEnv(fixture)));
      expect(Exit.isFailure(denied)).toBe(true);
      const allowed = yield* siteAuditTestConfig.pipe(
        withEnv({ ...fixture, ALCHEMY_TEST_STAGE: "lane" }),
      );
      expect(allowed.fixtureHosts).toBe(true);
    }),
  );

  it.effect("requires a test stage to expose the outbound runner hooks", () =>
    Effect.gen(function* () {
      const flags = { OUTBOUND_TEST_HOOKS: "1" };
      expect(Exit.isFailure(yield* Effect.exit(outboundTestHooksConfig.pipe(withEnv(flags))))).toBe(
        true,
      );
      expect(
        yield* outboundTestHooksConfig.pipe(withEnv({ ...flags, ALCHEMY_TEST_STAGE: "lane" })),
      ).toBe(true);
      expect(yield* outboundTestHooksConfig.pipe(withEnv({}))).toBe(false);
    }),
  );

  it.effect("refuse runner fixtures outside a test lane", () =>
    Effect.gen(function* () {
      const fixtureEnv = { SCAN_RUNNER_FIXTURES: "1" };
      expect(yield* runnerFixturesConfig.pipe(withEnv({}))).toBe(false);
      expect(
        yield* runnerFixturesConfig.pipe(withEnv({ ...fixtureEnv, ALCHEMY_TEST_STAGE: "lane" })),
      ).toBe(true);
      const outsideLane = yield* Effect.exit(runnerFixturesConfig.pipe(withEnv(fixtureEnv)));
      expect(Exit.isFailure(outsideLane)).toBe(true);
    }),
  );

  it.effect("stop the deploy when a switch is set outside a test lane", () =>
    Effect.gen(function* () {
      const seed = yield* Effect.exit(testRoutesConfig.pipe(withEnv({ SCAN_PAGE_TEST_SEED: "1" })));
      expect(Exit.isFailure(seed)).toBe(true);
      const migrations = yield* Effect.exit(requireTestLane("D1_MIGRATIONS_DIR").pipe(withEnv({})));
      expect(Exit.isFailure(migrations)).toBe(true);
    }),
  );
});
