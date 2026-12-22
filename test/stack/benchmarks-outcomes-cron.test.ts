import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import Stack from "../../alchemy.run.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";

/**
 * Benchmarks queue/cron runtime and outcomes daily cron runtime in local
 * workerd and Docker:
 * 1. Benchmarks: seed locked cohort + due wave -> sweep enqueues `Rescan` ->
 *    real `BenchmarkJobs` consumer initiates real `ScanWorkflow` on fixture
 *    site -> second sweep finalizes draft snapshot to `ready`. The real cron
 *    also runs here. The test fires it before each sweep to show that it does
 *    not select the seeded wave. A second test shows that the cron does the
 *    same work for a wave that is due now.
 * 2. Outcomes crawler sources: `refreshCrawlerSources` fetches all 5 official
 *    registry URLs through `OutboundRunnerHost` (`crawler_sources` purpose),
 *    relayed to `gate.ts` in fixture mode, and stores an active snapshot set.
 * 3. Outcomes retention: seeds an import batch and an unreferenced snapshot
 *    that expire in the future -> `runOutcomesRetention` deletes both in D1,
 *    with its clock ahead. The daily cron cannot delete them.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const lifetime = Scope.makeUnsafe();

const postJson = <A>(
  url: string,
  body: unknown,
  schema: Schema.Decoder<A>,
): Effect.Effect<{ readonly status: number; readonly data: A }> =>
  Effect.gen(function* () {
    const headers = yield* internalHeaders;
    const request = HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    );
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    const raw: unknown = yield* response.json;
    const data = yield* Schema.decodeUnknownEffect(schema)(raw);
    return { status: response.status, data };
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

const getJson = <A>(
  url: string,
  schema: Schema.Decoder<A>,
): Effect.Effect<{ readonly status: number; readonly data: A }> =>
  Effect.gen(function* () {
    const headers = yield* internalHeaders;
    const request = HttpClientRequest.get(url).pipe(HttpClientRequest.setHeaders(headers));
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    const raw: unknown = yield* response.json;
    const data = yield* Schema.decodeUnknownEffect(schema)(raw);
    return { status: response.status, data };
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

/**
 * Fires the real five-minute cron of the API Worker through the trigger route
 * of the local runtime. The response comes after the cron handler ends. It is
 * "ok" also when the handler fails or does not exist, so the test of the wave
 * for the cron shows that the handler works.
 */
const fireBenchmarkCron = (apiUrl: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const request = HttpClientRequest.post(`${apiUrl}/cdn-cgi/handler/scheduled`).pipe(
      HttpClientRequest.setUrlParam("cron", "*/5 * * * *"),
    );
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    expect(response.status).toBe(200);
    expect(yield* response.text).toBe("ok");
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

const SeedResponse = Schema.Struct({
  reportId: Schema.String,
  version: Schema.String,
  observationIds: Schema.Array(Schema.String),
});

const SweepResponse = Schema.Struct({
  rescansEnqueued: Schema.Int,
  finalized: Schema.Int,
  waiting: Schema.Int,
  failed: Schema.Int,
});

const WaveStateResponse = Schema.Struct({
  version: Schema.String,
  status: Schema.String,
  snapshotPresent: Schema.Boolean,
  observations: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      status: Schema.String,
      scanId: Schema.NullOr(Schema.String),
      scanStatus: Schema.NullOr(Schema.String),
      reasonCode: Schema.NullOr(Schema.String),
    }),
  ),
});

/** Reads the wave until the scan of its observation is complete. */
const awaitWaveScan = (apiUrl: string, waveVersion: string): Effect.Effect<void> =>
  getJson(
    `${apiUrl}/internal/test/runtime/benchmarks/waves/${waveVersion}`,
    WaveStateResponse,
  ).pipe(
    Effect.filterOrFail(
      (res) => res.data.observations[0]?.scanStatus === "completed",
      () => "scan_not_completed" as const,
    ),
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 90 }),
    Effect.orDie,
    Effect.asVoid,
  );

const RefreshSourcesResponse = Schema.Struct({
  activationSetId: Schema.String,
  activeCount: Schema.Int,
  identities: Schema.Array(Schema.String),
  etags: Schema.Array(Schema.NullOr(Schema.String)),
});

const RetentionResponse = Schema.Struct({
  imports: Schema.Int,
  snapshots: Schema.Int,
  passes: Schema.Int,
});

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(lifetime));
    const { apiUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, gate };
  }),
  { timeout: 900_000 },
);

afterAll(Effect.andThen(destroy(Stack), Scope.close(lifetime, Exit.void)), { timeout: 300_000 });

test(
  "benchmarks sweep dispatches queue rescan, runs ScanWorkflow, and finalizes",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const waveVersion = "2026-stack-r1";
    const seeded = yield* postJson(
      `${apiUrl}/internal/test/runtime/benchmarks/seed`,
      {
        domain: "site-911.fixture.test",
        industry: "stack-hook",
        cohortVersion: "2026-stack-c1",
        waveVersion,
        dueFor: "hook",
      },
      SeedResponse,
    );
    expect(seeded.status).toBe(200);
    expect(seeded.data.observationIds).toHaveLength(1);

    yield* fireBenchmarkCron(apiUrl);

    // The first sweep enqueues the due rescan. The finalize is not due yet, so a scan that ends
    // during this sweep changes nothing.
    const firstSweep = yield* postJson(
      `${apiUrl}/internal/test/runtime/benchmarks/sweep`,
      { due: "rescan" },
      SweepResponse,
    );
    expect(firstSweep.status).toBe(200);
    expect(firstSweep.data.rescansEnqueued).toBe(1);
    expect(firstSweep.data.finalized).toBe(0);
    expect(firstSweep.data.waiting).toBe(0);
    expect(firstSweep.data.failed).toBe(0);

    // Poll until the BenchmarkJobs consumer starts the scan and ScanWorkflow completes it.
    yield* awaitWaveScan(apiUrl, waveVersion);

    // A cron run between the end of the scan and the next read leaves the wave to the test.
    yield* fireBenchmarkCron(apiUrl);
    const completed = yield* getJson(
      `${apiUrl}/internal/test/runtime/benchmarks/waves/${waveVersion}`,
      WaveStateResponse,
    );
    expect(completed.data.status).toBe("collecting");
    expect(completed.data.observations[0]?.scanId).not.toBeNull();

    // The browser probe is removed, so the next sweep finalizes the draft snapshot at once.
    const finalSweep = yield* postJson(
      `${apiUrl}/internal/test/runtime/benchmarks/sweep`,
      { due: "finalize" },
      SweepResponse,
    );
    expect(finalSweep.data.finalized).toBe(1);
    expect(finalSweep.data.waiting).toBe(0);
    expect(finalSweep.data.failed).toBe(0);

    const readyWave = yield* getJson(
      `${apiUrl}/internal/test/runtime/benchmarks/waves/${waveVersion}`,
      WaveStateResponse,
    );
    expect(readyWave.data.status).toBe("ready");
    expect(readyWave.data.snapshotPresent).toBe(true);
    expect(readyWave.data.observations[0]?.status).toBe("completed");
  }),
  { timeout: 240_000 },
);

test(
  "the real cron dispatches the rescan of a due wave and finalizes it",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const waveVersion = "2026-stack-r2";
    const seeded = yield* postJson(
      `${apiUrl}/internal/test/runtime/benchmarks/seed`,
      {
        domain: "site-912.fixture.test",
        industry: "stack-cron",
        cohortVersion: "2026-stack-c2",
        waveVersion,
        dueFor: "cron",
      },
      SeedResponse,
    );
    expect(seeded.status).toBe(200);

    // A scheduled run of the same cron can do a step first. The final state is then the same.
    yield* fireBenchmarkCron(apiUrl);
    yield* awaitWaveScan(apiUrl, waveVersion);
    yield* fireBenchmarkCron(apiUrl);

    const wave = yield* getJson(
      `${apiUrl}/internal/test/runtime/benchmarks/waves/${waveVersion}`,
      WaveStateResponse,
    );
    expect(wave.data.status).toBe("ready");
    expect(wave.data.snapshotPresent).toBe(true);
    expect(wave.data.observations[0]?.status).toBe("completed");
  }),
  { timeout: 240_000 },
);

test(
  "outcomes crawler-source refresh runs through OutboundRunnerHost and stores active snapshots",
  Effect.gen(function* () {
    const { apiUrl, gate } = yield* context;
    const refreshed = yield* postJson(
      `${apiUrl}/internal/test/runtime/outcomes/refresh-sources`,
      {},
      RefreshSourcesResponse,
    );
    expect(refreshed.status).toBe(200);
    expect(refreshed.data.activationSetId.length).toBeGreaterThan(0);
    expect(refreshed.data.activeCount).toBe(5);
    // Ordered by `fetched_at, provider, crawler_identity` in `Outcomes.activeCrawlerSnapshots`.
    expect(refreshed.data.identities).toEqual([
      "google_common",
      "bingbot",
      "chatgpt_user",
      "gptbot",
      "oai_searchbot",
    ]);
    expect(refreshed.data.etags).toEqual([
      '"google-common-v1"',
      '"bingbot-v1"',
      '"chatgpt-user-v1"',
      '"gptbot-v1"',
      '"oai-searchbot-v1"',
    ]);

    const relayed = yield* gate.relayed;
    const targets = Arr.map(relayed, (entry) => entry.target);
    expect(targets).toContain("developers.google.com/crawling/ipranges/common-crawlers.json");
    expect(targets).toContain("www.bing.com/toolbox/bingbot.json");
    expect(targets).toContain("openai.com/searchbot.json");
    expect(targets).toContain("openai.com/gptbot.json");
    expect(targets).toContain("openai.com/chatgpt-user.json");
  }),
  { timeout: 240_000 },
);

test(
  "outcomes retention deletes expired import batches and stale unreferenced snapshots",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const first = yield* postJson(
      `${apiUrl}/internal/test/runtime/outcomes/retention`,
      { seedExpired: true },
      RetentionResponse,
    );
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ imports: 1, snapshots: 1, passes: 1 });

    // Running retention again with no expired rows is a clean no-op.
    const second = yield* postJson(
      `${apiUrl}/internal/test/runtime/outcomes/retention`,
      { seedExpired: false },
      RetentionResponse,
    );
    expect(second.status).toBe(200);
    expect(second.data).toEqual({ imports: 0, snapshots: 0, passes: 1 });
  }),
  { timeout: 240_000 },
);
