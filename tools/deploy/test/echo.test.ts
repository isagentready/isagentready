/**
 * pnpm prints the command of a package script with all its arguments before the script starts
 * (public issue #182). The deploy entries cannot remove that line, so a secret in an argument of
 * `pnpm stack:deploy` or `pnpm stack:destroy` would go to the terminal or the CI log. The
 * `loglevel` of `pnpm-workspace.yaml` stops the line. The test runs pnpm in a temporary
 * workspace with the configuration of the repository and a stand-in for each script.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

const WORKSPACE = fileURLToPath(new URL("../../../pnpm-workspace.yaml", import.meta.url));

/** A value that stands for a secret in an argument. */
const SECRET = "EXAMPLE_ONLY_SECRET";

/** A script that accepts each argument and does nothing. It holds no character that JSON escapes. */
const STAND_IN = "node -e 0 --";

describe.each(["stack:deploy", "stack:destroy"])("pnpm %s", (script) => {
  it.effect("does not print its arguments", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        yield* fs.copyFile(WORKSPACE, path.join(dir, "pnpm-workspace.yaml"));
        yield* fs.writeFileString(
          path.join(dir, "package.json"),
          `{"name":"echo-check","private":true,"scripts":{"${script}":"${STAND_IN}"}}`,
        );
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const handle = yield* spawner.spawn(
          ChildProcess.make("pnpm", ["--dir", dir, script, "--stage", "x", `-c${SECRET}`]),
        );
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: 3 },
        );
        expect(exitCode).toBe(0);
        expect(`${stdout}${stderr}`).not.toContain(SECRET);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
