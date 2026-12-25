import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { BaseSequencer, type TestSpecification } from "vite-plus/test/node";
import { MONITORING_TEST_SECRETS, parallelLaneConfig } from "./lane.ts";
import { ISOLATE_CWD_SETUP } from "./support/isolateCwd.ts";
import { writeSeededMigrations } from "./support/rankingsSeed.ts";
import { buildWebsite } from "./support/webBuild.ts";

/**
 * The stack lane. It starts the complete stack in local workerd and Docker
 * (`dev: true`). It is not one of the root test projects, so `vp test` does
 * not run it. Run it with `pnpm test:stack`.
 *
 * Each test file runs in an isolated Vitest project. Each project has its
 * own stage name, working directory (`STACK_LANE_CWD`) and local servers
 * (`support/laneServers.ts`). Files run in parallel up to `STACK_MAX_WORKERS` (default `4`).
 * `StackSequencer` schedules the slowest files first to limit tail latency.
 *
 * The variables below reach the stack at deploy time:
 * - `SCAN_RUNNER_FIXTURES=1` starts the local fixture sites in the scan
 *   runner container. A scan of a fixture site never leaves the container.
 * - `SCAN_RUNNER_STARTUP_GATE` lets a test hold back each new container
 *   (`support/gate.ts`), as a new deployment does. The gate of each test
 *   process picks its own free port.
 * - `ALCHEMY_TEST_STAGE` is the stage of this worktree and file (`lane.ts`),
 *   unless the caller sets a base stage.
 * - `SCAN_DEADLINE_MS`, `SCAN_NOT_READY_DELAY_MS` and `SCAN_QUEUE_POLL_MS`
 *   shorten the waits.
 * - `SCAN_RUNNER_CAPACITY=1` gives the scanner queue one slot, so a test
 *   with three scans sees two of them wait.
 * - `TOOL_FETCH_LIMIT_PER_IP` lowers the hourly tool fetches per address.
 * - `WEB_BUILD_DIR` is the production build of the web app (`support/webBuild.ts`). The stack
 *   serves the web Worker from it, not from the Vite dev server.
 * - `SCAN_PAGE_TEST_SEED=1` adds the route that stores a scan under an older
 *   methodology version (`apps/api/src/scanPage/testSeed.ts`).
 * - `PAGE_SCANS_ENABLED=true` turns page scans and their endpoints on.
 * - `RENDERING_TEST_HOOKS=1` adds the test routes of the rendering unit, and
 *   `RENDERING_TEST_FAIL_FIRST_PRINT=1` fails the first PDF print, so the
 *   report test sees a retried render step. `REPORT_DOWNLOAD_SECRETS` is a
 *   test value for the download tokens.
 * - `OUTBOUND_TEST_HOOKS=1` adds the test routes of the outbound runner, and
 *   `OUTBOUND_WARM_MS` shortens its warm window to 4 seconds, so a test sees
 *   the alarm destroy the instance. `OUTBOUND_READY_WAIT_MS` gives a cold
 *   start 90 seconds, because Docker on a loaded machine can take longer than
 *   the default wait of 20 seconds.
 *
 * Two runs of the lane in two worktrees can run at the same time.
 * - `MONITORING_TEST_SECRETS` supplies the test keys for monitoring.
 */
const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Measured serial durations in seconds by project name. Used for longest-first
 * local scheduling and balanced LPT bin-packing across CI shards.
 */
const STACK_PROJECT_WEIGHT_S: Readonly<Record<string, number>> = {
  monitoring: 173,
  "scan-page": 128,
  tools: 120,
  "scan-resilience": 115,
  scan: 112,
  outbound: 94,
  hydration: 85,
  "page-scan": 83,
  "site-audits": 82,
  pages: 71,
  rendering: 70,
  leads: 67,
  "benchmarks-outcomes-cron": 56,
  benchmarks: 52,
  "api-bundle": 43,
  "d1-batch": 11,
  "runner-bundle": 1,
};

const DEFAULT_WEIGHT_S = 60;
const DEFAULT_MAX_WORKERS = 4;

const weightOf = (name: string): number => STACK_PROJECT_WEIGHT_S[name] ?? DEFAULT_WEIGHT_S;

const specOrder: Order.Order<TestSpecification> = (left, right) => {
  const diff = weightOf(right.project.name) - weightOf(left.project.name);
  if (diff !== 0) {
    return diff < 0 ? -1 : 1;
  }
  return Order.String(left.moduleId, right.moduleId);
};

/** Returns the index of the shard with the smallest accumulated weight. */
const lightestBucket = (loads: ReadonlyArray<number>): number =>
  Arr.reduce(loads, 0, (best, load, index) => (load < (loads[best] ?? 0) ? index : best));

/**
 * Assigns sorted stack test files to `count` shards by greedy longest-processing-time
 * bin-packing so each shard receives balanced total duration instead of contiguous slices.
 */
const assignShard = (
  sortedFiles: ReadonlyArray<TestSpecification>,
  index: number,
  count: number,
): Array<TestSpecification> => {
  const loads = Arr.makeBy(count, () => 0);
  const buckets = Arr.makeBy(count, (): Array<TestSpecification> => []);
  for (const file of sortedFiles) {
    const target = lightestBucket(loads);
    buckets[target]?.push(file);
    loads[target] = (loads[target] ?? 0) + weightOf(file.project.name);
  }
  return buckets[index - 1] ?? [];
};

/** Schedules isolated stack projects longest-first and balances shards by measured weight. */
class StackSequencer extends BaseSequencer {
  override sort(files: Array<TestSpecification>): Promise<Array<TestSpecification>> {
    return Promise.resolve([...Arr.sort(files, specOrder)]);
  }

  override shard(files: Array<TestSpecification>): Promise<Array<TestSpecification>> {
    const shard = this.ctx.config.shard;
    if (shard === undefined) {
      return Promise.resolve(files);
    }
    const sorted = Arr.sort(files, specOrder);
    return Promise.resolve(assignShard(sorted, shard.index, shard.count));
  }
}

/**
 * The folders of other lanes inside `test/stack`. They have their own Vitest config:
 * - `ui-properties` runs Bombadil (`pnpm test:ui-properties`).
 * - `support` runs the unit tests of the lane support (`pnpm test`).
 */
const OTHER_LANES: ReadonlySet<string> = new Set(["ui-properties", "support"]);

/** Finds every `*.test.ts` file under `test/stack`, outside `OTHER_LANES`, relative to `root`. */
const discoverStackTestFiles = (
  workspaceRoot: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const walk = (
      dir: string,
    ): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
      Effect.gen(function* () {
        const entries = yield* fs.readDirectory(dir).pipe(Effect.orDie);
        const ownEntries = Arr.filter(entries, (entry) => !OTHER_LANES.has(entry));
        const nested = yield* Effect.forEach(ownEntries, (entry) => {
          const full = path.join(dir, entry);
          return Effect.flatMap(fs.stat(full).pipe(Effect.orDie), (info) => {
            if (info.type === "Directory") {
              return walk(full);
            }
            if (info.type === "File" && Str.endsWith(".test.ts")(entry)) {
              const relative = Str.replaceAll("\\", "/")(path.relative(workspaceRoot, full));
              return Effect.succeed([relative]);
            }
            return Effect.succeed<ReadonlyArray<string>>([]);
          });
        });
        return Arr.flatten(nested);
      });
    const discovered = yield* walk(path.join(workspaceRoot, "test", "stack"));
    return Arr.sort(discovered, Order.String);
  });

const parseMaxWorkers = (raw: string): number => {
  const parsed = Number(Str.trim(raw));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_WORKERS;
};

const resolveMaxWorkers: Effect.Effect<number> = Config.option(
  Config.String("STACK_MAX_WORKERS"),
).pipe(
  Effect.map(Option.match({ onNone: () => DEFAULT_MAX_WORKERS, onSome: parseMaxWorkers })),
  Effect.orDie,
);

export default defineConfig(() =>
  Effect.runPromise(
    Effect.flatMap(
      Effect.all([
        writeSeededMigrations(root),
        buildWebsite(root),
        discoverStackTestFiles(root),
        resolveMaxWorkers,
      ]).pipe(Effect.provide(NodeServices.layer), Effect.orDie),
      ([migrations, webBuild, files, maxWorkers]) =>
        parallelLaneConfig(root, {
          files,
          maxWorkers,
          testTimeout: 240_000,
          hookTimeout: 600_000,
          setupFiles: [ISOLATE_CWD_SETUP],
          sequencer: StackSequencer,
          env: (lane) => ({
            ...lane,
            ...MONITORING_TEST_SECRETS,
            SCAN_RUNNER_FIXTURES: "1",
            SCAN_DEADLINE_MS: "8000",
            SCAN_NOT_READY_DELAY_MS: "2000",
            SCAN_QUEUE_POLL_MS: "1000",
            SCAN_RUNNER_CAPACITY: "1",
            TOOL_FETCH_LIMIT_PER_IP: "6",
            RENDERING_TEST_HOOKS: "1",
            RENDERING_TEST_FAIL_FIRST_PRINT: "1",
            // A test value, not a secret: the lane signs and checks its own download tokens.
            REPORT_DOWNLOAD_SECRETS: "stack-lane-download-secret-0123456789abcdef",
            REPORT_GATE_POLL_MS: "500",
            SCAN_PAGE_TEST_SEED: "1",
            PAGE_SCANS_ENABLED: "true",
            D1_MIGRATIONS_DIR: migrations,
            OUTBOUND_TEST_HOOKS: "1",
            OUTBOUND_WARM_MS: "4000",
            // `LANE_READY_WAIT_MS` in `outbound.test.ts` uses the same value.
            OUTBOUND_READY_WAIT_MS: "90000",
            WEB_BUILD_DIR: webBuild,
          }),
        }),
    ),
  ),
);
