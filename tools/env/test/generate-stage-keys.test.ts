import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

const SCRIPT = fileURLToPath(
  new URL("../../../tooling/secrets/generate-stage-keys.sh", import.meta.url),
);

/**
 * A fake `op` that answers `op item get` with `getError` and records each
 * call in `calls.log`. `op item create` reads the template and writes nothing.
 */
const fakeOp = (dir: string, getError: string): string => `#!/usr/bin/env bash
echo "$1 $2" >> "${dir}/calls.log"
if [ "$1 $2" = "item get" ]; then echo "${getError}" >&2; exit 1; fi
if [ "$1 $2" = "item create" ]; then cat > /dev/null; exit 0; fi
exit 0
`;

/** Runs the script with the fake `op` first on PATH. Gives the exit code and the calls. */
const runWith = (getError: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Config.String("PATH").pipe(Config.withDefault(""));
    const dir = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${dir}/op`, fakeOp(dir, getError));
    yield* fs.chmod(`${dir}/op`, 0o755);
    yield* fs.writeFileString(`${dir}/calls.log`, "");
    const handle = yield* spawner.spawn(
      ChildProcess.make(SCRIPT, ["ztest"], {
        env: { PATH: `${dir}:${path}` },
        extendEnv: true,
      }),
    );
    const [code] = yield* Effect.all(
      [handle.exitCode, Stream.runDrain(handle.stdout), Stream.runDrain(handle.stderr)],
      { concurrency: 3 },
    );
    return { code, calls: yield* fs.readFileString(`${dir}/calls.log`) };
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("generate-stage-keys.sh", () => {
  it.effect("stops without a new item when 1Password cannot answer", () =>
    Effect.gen(function* () {
      const result = yield* runWith("[ERROR] authorization timeout");
      expect(result.code).toBe(1);
      expect(result.calls).not.toContain("item create");
    }),
  );

  it.effect("creates the item when 1Password says that it does not exist", () =>
    Effect.gen(function* () {
      const result = yield* runWith(`[ERROR] "isagentready.com ztest" isn't an item.`);
      expect(result.calls).toContain("item create");
    }),
  );
});
