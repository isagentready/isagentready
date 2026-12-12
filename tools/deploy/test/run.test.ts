/**
 * `run` starts a command of the deploy tool. With a time limit, a command that does not end fails
 * the step and the script stops the process, so a stalled upload cannot hold a deploy (#366).
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Str from "effect/String";
import { entryArguments, run } from "../src/run.ts";
import { argumentsFile } from "./support/entryArguments.ts";

describe("run", () => {
  it.live("fails a command that runs longer than its time limit, and stops it", () =>
    Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;
      const error = yield* Effect.flip(run("sleep", ["30"], {}, "300 millis"));
      expect(error.message).toContain("sleep 30 did not end within");
      expect((yield* Clock.currentTimeMillis) - startedAt).toBeLessThan(10_000);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("fails a command that exits with another code than 0", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(run("sh", ["-c", "exit 3"], {}, "10 seconds"));
      expect(error.message).toBe("sh -c ended with exit code 3.");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("succeeds for a command that ends in time with code 0", () =>
    run("true", [], {}, "10 seconds").pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "stops a command and its descendants that ignore SIGTERM after the time limit",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-run-" });
        const pidFile = `${folder}/descendant`;
        const startedAt = yield* Clock.currentTimeMillis;
        // The shell and its `sleep` child both ignore SIGTERM, as a stalled launcher could.
        const error = yield* Effect.flip(
          run(
            "sh",
            ["-c", `trap '' TERM; sleep 60 & echo $! > ${pidFile}; wait`],
            {},
            "500 millis",
          ),
        );
        expect(error.message).toContain("did not end within");
        expect((yield* Clock.currentTimeMillis) - startedAt).toBeLessThan(20_000);
        const descendant = Str.trim(yield* fs.readFileString(pidFile));
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const alive = yield* spawner.exitCode(ChildProcess.make("kill", ["-0", descendant]));
        expect(alive).not.toBe(0);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    30_000,
  );
});

describe("entryArguments", () => {
  it.effect("reads the arguments from the file, and removes the variable and the file", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        for (const args of [["\uFEFFx", "--stage", "x", "--", "a b.ts", "", "-\n\u001b"], []]) {
          const variables: NodeJS.ProcessEnv = { ...(yield* argumentsFile(args)) };
          const file = variables["STACK_ARGUMENTS_FILE"] ?? "";
          expect(yield* entryArguments(variables)).toEqual(args);
          expect(variables["STACK_ARGUMENTS_FILE"]).toBeUndefined();
          expect(yield* fs.exists(file)).toBe(false);
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a start without the file, with a text that holds no argument", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const unfinished = yield* argumentsFile([]);
        yield* fs.writeFileString(unfinished.STACK_ARGUMENTS_FILE, "EXAMPLE_ONLY");
        for (const variables of [
          {},
          { STACK_ARGUMENTS_FILE: "" },
          { STACK_ARGUMENTS_FILE: "/nonexistent/EXAMPLE_ONLY" },
          unfinished,
        ]) {
          const error = yield* Effect.flip(entryArguments({ ...variables }));
          expect(error.message).toContain("tools/deploy/bin/stack-deploy");
          expect(error.message).not.toContain("EXAMPLE_ONLY");
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reads the file that the check accepted, also through a linked folder", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const accepted = yield* argumentsFile(["--stage", "x"]);
        const other = yield* argumentsFile(["--stage", "other"]);
        const folder = accepted.TMPDIR;
        // `<TMPDIR>/link/..` is TMPDIR when read as text, but the folder of `other` for the system.
        yield* fs.makeDirectory(`${other.TMPDIR}/sub`);
        yield* fs.symlink(`${other.TMPDIR}/sub`, `${folder}/link`);
        const name = Str.split("/")(accepted.STACK_ARGUMENTS_FILE).at(-1) ?? "";
        yield* fs.copyFile(other.STACK_ARGUMENTS_FILE, `${other.TMPDIR}/${name}`);
        yield* fs.chmod(`${other.TMPDIR}/${name}`, 0o600);
        const result = yield* Effect.result(
          entryArguments({ STACK_ARGUMENTS_FILE: `${folder}/link/../${name}`, TMPDIR: folder }),
        );
        // The entry refuses, or reads the file in TMPDIR. It never reads or removes the other file.
        if (Result.isSuccess(result)) {
          expect(result.success).toEqual(["--stage", "x"]);
        }
        expect(yield* fs.exists(`${other.TMPDIR}/${name}`)).toBe(true);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("neither reads nor removes a file that the scripts did not write", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const good = yield* argumentsFile(["--stage", "x"]);
        const folder = good.TMPDIR;
        const other = `${folder}/notes.txt`;
        const shared = `${folder}/stack-arguments.shared`;
        const link = `${folder}/stack-arguments.link`;
        const outside = yield* argumentsFile(["--stage", "x"]);
        yield* fs.writeFileString(other, "--stage\u0000x\u0000", { mode: 0o600 });
        yield* fs.writeFileString(shared, "--stage\u0000x\u0000");
        yield* fs.chmod(shared, 0o644);
        yield* fs.symlink(good.STACK_ARGUMENTS_FILE, link);
        for (const file of [other, shared, link, outside.STACK_ARGUMENTS_FILE]) {
          const error = yield* Effect.flip(
            entryArguments({ STACK_ARGUMENTS_FILE: file, TMPDIR: folder }),
          );
          expect(error.message).toContain("tools/deploy/bin/stack-deploy");
          expect(yield* fs.exists(file)).toBe(true);
        }
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});
