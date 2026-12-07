/**
 * The production build of the web app for the stack lane. `vite.config.ts` runs it one time,
 * before the stack starts, and gives the output folder to the stack as `WEB_BUILD_DIR`. The
 * stack then serves the web Worker from this build, not from the Vite dev server: a browser test
 * loads the bundles of a deploy and not each source module (about 2 300 requests for a rankings
 * page).
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

/**
 * The entry module of the lane Worker, next to `server.js`. The lazy chunks of the build import
 * shared code from `server.js`, so it also has named exports. workerd reads each export of the
 * main module as an entrypoint and refuses those. This module gives only the handler.
 */
const LANE_ENTRY = "server/lane-entry.js";

/**
 * Runs `apps/web/scripts/build-check.ts`, writes `LANE_ENTRY` and gives the output folder. The
 * lane stops with the output of the script when the build fails or a static file is missing.
 */
export const buildWebsite = (
  root: string,
): Effect.Effect<string, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      // Vitest sets `NODE_ENV=test`; with it, the React plugin compiles the JSX of development.
      ChildProcess.make("node", ["apps/web/scripts/build-check.ts"], {
        cwd: root,
        env: { NODE_ENV: "production" },
        extendEnv: true,
      }),
    );
    const [output, exitCode] = yield* Effect.all(
      [Stream.mkString(Stream.decodeText(handle.all)), handle.exitCode],
      { concurrency: 2 },
    );
    if (exitCode !== 0) {
      return yield* Effect.die(`The production build of the web app failed:\n${output}`);
    }
    const dist = `${root}/apps/web/dist`;
    yield* (yield* FileSystem.FileSystem).writeFileString(
      `${dist}/${LANE_ENTRY}`,
      'export { default } from "./server.js";\n',
    );
    return dist;
  }).pipe(Effect.scoped, Effect.orDie);
