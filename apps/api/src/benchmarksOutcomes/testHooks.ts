/**
 * Test-lane-only internal endpoints for proving the benchmarks queue/cron and
 * outcomes cron runtime end-to-end in the stack lane.
 *
 * Mounted only when `TestRoutes.seedScans` is enabled (`SCAN_PAGE_TEST_SEED=1`,
 * refused outside a test lane by `config/testLane.ts`). Without the switch the
 * layer is `Layer.empty` and every path returns 404.
 */
import {
  createCohort,
  createWave,
  supportedAnalysisVersion,
  supportedProfile,
} from "@isagentready/benchmarks/waves";
import { Benchmarks, finalizeDelayMillis } from "@isagentready/db/Benchmarks";
import { Outcomes, RETENTION_MS } from "@isagentready/db/Outcomes";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { SCAN_COOLDOWN_MS, Scanning } from "@isagentready/db/Scanning";
import type { CrawlerSourceFetcher } from "@isagentready/outcomes/sources";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { BenchmarkJobs } from "../benchmarksRuntime/messages.ts";
import { sweepBenchmarks } from "../benchmarksRuntime/consumer.ts";
import { ParsedBody } from "../http/frame/body.ts";
import { runCrawlerSourceRefresh, runOutcomesRetention } from "../outcomesRuntime/cron.ts";

/** Services needed by the benchmarks and outcomes runtime test hooks. */
type BenchmarksOutcomesHookServices =
  | Benchmarks
  | BenchmarkJobs
  | Outcomes
  | CrawlerSourceFetcher
  | Scanning
  | ScanDocumentStore
  | SecureRandom.SecureRandom
  | SqlClient.SqlClient;

const SeedWaveRequest = Schema.Struct({
  domain: Schema.String.check(Schema.isMinLength(1)),
  /**
   * The stratum of the cohort. Use one that no other wave and no row of the rankings seed has:
   * the cohort selects one website of the stratum, and that must be the seeded domain.
   */
  industry: Schema.String.check(Schema.isMinLength(1)),
  cohortVersion: Schema.String.check(Schema.isMinLength(1)),
  waveVersion: Schema.String.check(Schema.isMinLength(1)),
  /** The sweep that finds the wave due: the real Cron Trigger, or only the sweep of the test hook. */
  dueFor: Schema.Literals(["cron", "hook"]),
});

const SweepRequest = Schema.Struct({
  /** The work of a wave for the hook that is due at the time of this sweep. */
  due: Schema.Literals(["rescan", "finalize"]),
});

const RetentionRequest = Schema.Struct({
  seedExpired: Schema.optionalKey(Schema.Boolean),
});

/**
 * How far in the future the rows for the test hooks are due. The real Cron
 * Triggers run in the stack lane too, and they select only rows that are due
 * now. Only a hook, with its clock ahead by this time, selects such a row.
 */
const HOOK_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

const seedBenchmarkWave = Effect.gen(function* () {
  const body = yield* ParsedBody;
  const input = yield* Schema.decodeUnknownEffect(SeedWaveRequest)(body.params);
  const now = yield* Clock.currentTimeMillis;
  const scanning = yield* Scanning;
  const store = yield* ScanDocumentStore;
  const sql = yield* SqlClient.SqlClient;

  // Seed one eligible website with an older completed scan past the 1-hour scan cooldown.
  const website = yield* scanning.findOrCreateWebsite({
    url: `https://${input.domain}/`,
    domain: input.domain,
  });
  yield* scanning.updateWebsiteCategory(website.id, input.industry);
  const [scan] = yield* scanning.createScans([{ kind: "fresh", websiteId: website.id }], {
    methodologyVersion: currentMethodologyVersion,
    cooldownMs: 0,
  });
  const scanId = scan?.id ?? "";
  yield* scanning.markRunning(scanId);
  const doc = yield* store.put(scanId, {
    scan: { id: scanId, profile_results: { [supportedProfile]: { score: 75 } } },
  });
  yield* scanning.completeScan({
    scanId,
    overallScore: 75,
    letterGrade: "B",
    stableCoreScore: 75,
    categories: [],
    ranking: {
      overallScore: 75,
      letterGrade: "B",
      profileResults: null,
      v1ProfileResults: null,
      projectionVersion: 2,
    },
    documentSha256: doc.sha256,
  });
  const oldCompletedAt = now - SCAN_COOLDOWN_MS - 60_000;
  yield* sql`UPDATE scans SET completed_at = ${oldCompletedAt}, updated_at = ${oldCompletedAt}
    WHERE id = ${scanId}`;

  yield* createCohort({
    version: input.cohortVersion,
    selectionCutoff: now - SCAN_COOLDOWN_MS,
    cohortSeed: "stack-seed",
    requestedPerStratum: { [input.industry]: 1 },
  });
  // The cron finds the rescan and the finalize due in one sweep. Each hook sweep has its own
  // time, so a scan that ends during the rescan sweep leaves the finalize to the next sweep.
  const intendedRescanAt =
    input.dueFor === "cron" ? now - finalizeDelayMillis - 60_000 : now + HOOK_AHEAD_MS - 60_000;
  const created = yield* createWave({
    version: input.waveVersion,
    cohortVersion: input.cohortVersion,
    methodologyVersion: currentMethodologyVersion,
    profile: supportedProfile,
    analysisVersion: supportedAnalysisVersion,
    intendedRescanAt,
  });
  return yield* HttpServerResponse.json({
    reportId: created.report.id,
    version: created.report.version,
    observationIds: Arr.map(created.observations, (row) => row.id),
  });
}).pipe(Effect.orDie);

/** Runs the effect with the wall time of its clock ahead by `aheadMs`. */
const withClockAhead =
  (aheadMs: number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(Clock.Clock, (clock) => {
      const millis = (): number => clock.currentTimeMillisUnsafe() + aheadMs;
      const nanos = (): bigint => clock.currentTimeNanosUnsafe() + BigInt(aheadMs) * 1_000_000n;
      return Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: millis,
        currentTimeMillis: Effect.sync(millis),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        sleep: (duration) => clock.sleep(duration),
      });
    });

/** The time ahead of each hook sweep. The rescan sweep is before the finalize of the wave. */
const sweepAheadMs = {
  rescan: HOOK_AHEAD_MS,
  finalize: HOOK_AHEAD_MS + finalizeDelayMillis,
} as const;

const triggerBenchmarkSweep = Effect.gen(function* () {
  const body = yield* ParsedBody;
  const input = yield* Schema.decodeUnknownEffect(SweepRequest)(body.params);
  const summary = yield* sweepBenchmarks().pipe(withClockAhead(sweepAheadMs[input.due]));
  return yield* HttpServerResponse.json(summary);
}).pipe(Effect.orDie);

const readBenchmarkWave = Effect.gen(function* () {
  const version = (yield* HttpRouter.params)["version"] ?? "";
  const benchmarks = yield* Benchmarks;
  const report = yield* benchmarks.getReportByVersion(version);
  if (Option.isNone(report)) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const observations = yield* benchmarks.observations(report.value.id);
  return yield* HttpServerResponse.json({
    version: report.value.version,
    status: report.value.status,
    snapshotPresent: report.value.aggregate_snapshot !== null,
    observations: Arr.map(observations, (row) => ({
      id: row.id,
      status: row.status,
      scanId: row.scan_id,
      scanStatus: row.scan_status,
      reasonCode: row.reason_code,
    })),
  });
}).pipe(Effect.orDie);

const triggerRefreshSources = runCrawlerSourceRefresh.pipe(
  Effect.flatMap((activationSetId) =>
    Effect.flatMap(Effect.service(Outcomes), (outcomes) =>
      Effect.flatMap(outcomes.activeCrawlerSnapshots, (snapshots) => {
        const current = Arr.filter(snapshots, (row) => row.activation_set_id === activationSetId);
        return HttpServerResponse.json({
          activationSetId,
          activeCount: current.length,
          identities: Arr.map(current, (row) => row.crawler_identity),
          etags: Arr.map(current, (row) => row.etag),
        });
      }),
    ),
  ),
  Effect.catchTag("@isagentready/outcomes/SourceRefused", (error) =>
    HttpServerResponse.json({ refused: error.reason }, { status: 502 }),
  ),
  Effect.orDie,
);

const seedExpiredOutcomes = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const scanning = yield* Scanning;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;

  const website = yield* scanning.findOrCreateWebsite({
    url: "https://outcomes-retention.fixture.test/",
    domain: "outcomes-retention.fixture.test",
  });
  const candidateSiteId = yield* random.uuidV4();
  const tokenDigest = yield* random.randomBytes(32);
  const batchId = yield* random.uuidV4();
  const requestId = yield* random.uuidV4();
  const snapshotId = yield* random.uuidV4();
  const activationSetId = yield* random.uuidV4();
  const sha = yield* random.randomBytes(32);
  // Expired for the hook, but not yet for the daily cron.
  const expiredAt = now + HOOK_AHEAD_MS - 60_000;
  const staleFetchedAt = expiredAt - RETENTION_MS;

  yield* sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
      ownership_token_version, ownership_verified_at, ownership_expires_at, inserted_at, updated_at)
    VALUES (${candidateSiteId}, ${website.id}, 'verified', ${tokenDigest}, 1,
      ${now - 10_000}, ${now + 86_400_000}, ${now}, ${now})
    ON CONFLICT (website_id) DO NOTHING`;
  const [siteRow] = yield* sql<{ readonly id: string }>`SELECT id FROM monitored_sites
    WHERE website_id = ${website.id}`;
  const siteId = siteRow?.id ?? candidateSiteId;
  yield* sql`INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type,
      schema_version, content_sha256, status, source_date_from, source_date_to, source_timezone,
      source_scope, accepted_rows, rejected_rows, unverified_rows, retention_expires_at,
      inserted_at, updated_at)
    VALUES (${batchId}, ${siteId}, ${requestId}, 'search_console', '1', ${sha}, 'completed',
      '2024-01-01', '2024-01-02', 'UTC', '{}', 1, 0, 0, ${expiredAt}, ${staleFetchedAt}, ${staleFetchedAt})`;
  yield* sql`INSERT INTO crawler_source_snapshots (id, registry_version, provider, crawler_identity,
      source_url, provider_creation_time, fetched_at, etag, content_sha256, cidrs,
      activation_set_id, active_at, inserted_at, updated_at)
    VALUES (${snapshotId}, '2026-08-13', 'google', 'google_common',
      'https://developers.google.com/crawling/ipranges/common-crawlers.json', ${staleFetchedAt},
      ${staleFetchedAt}, NULL, ${sha}, '["30.0.0.0/24"]', ${activationSetId}, NULL,
      ${staleFetchedAt}, ${staleFetchedAt})`;
  return { batchId, snapshotId };
});

const triggerOutcomesRetention = Effect.gen(function* () {
  const body = yield* ParsedBody;
  const input = yield* Schema.decodeEffect(RetentionRequest)(body.params);
  if (input.seedExpired === true) {
    yield* seedExpiredOutcomes;
  }
  const summary = yield* runOutcomesRetention().pipe(withClockAhead(HOOK_AHEAD_MS));
  return yield* HttpServerResponse.json(summary);
}).pipe(Effect.orDie);

/** Mounts the benchmarks and outcomes runtime test routes only when `enabled` is true. */
export const benchmarksOutcomesTestRoutes = <R>(
  services: Layer.Layer<BenchmarksOutcomesHookServices, never, R>,
  enabled: boolean,
): Layer.Layer<
  never,
  never,
  | HttpRouter.HttpRouter
  | HttpRouter.Request.From<"Requires", Exclude<R, HttpRouter.Provided>>
  | HttpRouter.Request.From<"Requires", ParsedBody>
> =>
  enabled
    ? Layer.mergeAll(
        HttpRouter.add(
          "POST",
          "/internal/test/runtime/benchmarks/seed",
          seedBenchmarkWave.pipe(Effect.provide(services)),
        ),
        HttpRouter.add(
          "POST",
          "/internal/test/runtime/benchmarks/sweep",
          triggerBenchmarkSweep.pipe(Effect.provide(services)),
        ),
        HttpRouter.add(
          "GET",
          "/internal/test/runtime/benchmarks/waves/:version",
          readBenchmarkWave.pipe(Effect.provide(services)),
        ),
        HttpRouter.add(
          "POST",
          "/internal/test/runtime/outcomes/refresh-sources",
          triggerRefreshSources.pipe(Effect.provide(services)),
        ),
        HttpRouter.add(
          "POST",
          "/internal/test/runtime/outcomes/retention",
          triggerOutcomesRetention.pipe(Effect.provide(services)),
        ),
      )
    : Layer.empty;
