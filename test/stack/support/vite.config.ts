import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { laneConfig } from "../lane.ts";

/**
 * The unit tests of the stack lane support. They use the settings of a lane, but deploy no
 * stack, so `pnpm test` runs them without Docker.
 */
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(() =>
  Effect.runPromise(
    Effect.map(
      laneConfig(root, {
        include: ["test/**/*.test.ts"],
        testTimeout: 30_000,
        hookTimeout: 30_000,
        env: (lane) => lane,
      }),
      // A project of the root config cannot set `fileParallelism`.
      ({ test }) => ({
        test: { ...Struct.omit(test, ["fileParallelism"]), name: "stack-support" },
      }),
    ),
  ),
);
