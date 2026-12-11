import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { laneConfig, MONITORING_TEST_SECRETS } from "../lane.ts";
import { writeSeededMigrations } from "../support/rankingsSeed.ts";
import { buildWebsite } from "../support/webBuild.ts";

/**
 * The UI property lane. It starts the stack in local workerd and Docker, as the stack lane
 * does, and runs Bombadil against the website (`bombadil.test.ts`). The stack lane does not
 * run this folder. Run the lane with `pnpm test:ui-properties`.
 *
 * - `D1_MIGRATIONS_DIR` holds the seeded rankings of `../support/rankingsSeed.ts`.
 * - `WEB_BUILD_DIR` is the production build of the web app (`../support/webBuild.ts`).
 * - `SCAN_RUNNER_FIXTURES=1` starts the fixture sites in the scan runner container. A scan
 *   that Bombadil starts never leaves the container.
 */
const root = fileURLToPath(new URL("../../..", import.meta.url));

export default defineConfig(() =>
  Effect.runPromise(
    Effect.flatMap(
      Effect.all([writeSeededMigrations(root), buildWebsite(root)]).pipe(
        Effect.provide(NodeServices.layer),
        Effect.orDie,
      ),
      ([migrations, webBuild]) =>
        laneConfig(root, {
          include: ["test/stack/ui-properties/bombadil.test.ts"],
          // The Bombadil run has its own time limit (`BOMBADIL_TIME_LIMIT`); the test adds a margin.
          testTimeout: 3_600_000,
          hookTimeout: 900_000,
          env: (lane) => ({
            ...lane,
            ...MONITORING_TEST_SECRETS,
            SCAN_RUNNER_FIXTURES: "1",
            SCAN_DEADLINE_MS: "8000",
            SCAN_NOT_READY_DELAY_MS: "2000",
            SCAN_QUEUE_POLL_MS: "1000",
            D1_MIGRATIONS_DIR: migrations,
            WEB_BUILD_DIR: webBuild,
          }),
        }),
    ),
  ),
);
