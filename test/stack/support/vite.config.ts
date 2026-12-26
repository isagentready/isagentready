import * as Effect from "effect/Effect";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { parallelLaneConfig } from "../lane.ts";
import { ISOLATE_CWD_SETUP } from "./isolateCwd.ts";
import { BROWSER_TEST_FILES } from "../../../tooling/config/browser-tests.ts";

/**
 * The unit tests of the stack lane support. They run with the settings of one parallel file of
 * the stack lane, but deploy no stack, so `pnpm test` runs them without Docker.
 */
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(() =>
  Effect.runPromise(
    Effect.map(
      parallelLaneConfig(root, {
        files: ["test/lane-ports.test.ts"],
        maxWorkers: 1,
        testTimeout: 30_000,
        hookTimeout: 30_000,
        setupFiles: [ISOLATE_CWD_SETUP],
        env: (lane) => lane,
      }),
      ({ test: { pool, projects } }) => ({
        test: {
          ...projects[0]?.test,
          include: ["test/*.test.ts"],
          exclude: [...BROWSER_TEST_FILES.stackSupport],
          name: "stack-support",
          root,
          pool,
        },
      }),
    ),
  ),
);
