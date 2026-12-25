/**
 * No character of an argument of `tools/deploy/bin/stack-deploy` or `stack-destroy` reaches the
 * output (public issues #182, #186, #187, #190 and #191).
 *
 * - pnpm prints the arguments of a script in some messages, and reads `--env-file` itself. The
 *   entries are therefore shell scripts that pnpm does not start. The first test runs each script
 *   with the real `varlock` and stand-ins for `pnpm` and for the Node entry.
 * - The Node entries print a refusal before Alchemy starts. The property test runs each entry
 *   with generated arguments. Each line of the output must be a fixed text.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { ArgumentPart, argumentOf, isFixedRefusal } from "./support/refusals.ts";
import { entryArguments } from "../src/run.ts";
import { argumentsFile } from "./support/entryArguments.ts";
import { alchemyStandIn, OK, website } from "./support/standIns.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

/** A value that stands for a secret in an argument. */
const SECRET = "EXAMPLE_ONLY_SECRET";

/** The arguments of the first test: each form of an earlier echo holds the secret. */
const SECRET_ARGS = [
  "--stage",
  "x",
  `-c${SECRET}`,
  "--env-file",
  SECRET,
  `--profile${SECRET}`,
  `-\n${SECRET}`,
  `--token=${SECRET} more`,
  "--env-file-if-exists",
  SECRET,
  "",
  "--",
  `${SECRET}.ts`,
];

interface Output {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

const runCommand = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly env?: Record<string, string> },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(ChildProcess.make(command, [...args], options));
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 3 },
    );
    return { stdout, stderr, exitCode } satisfies Output;
  });

/**
 * A copy of the repository layout around one entry script: the script, the real `node_modules`
 * (for `varlock`), a `.env.schema` with one item, a stand-in Node entry and a stand-in `pnpm`. The
 * stand-ins write their arguments as JSON to `entry.json` and `pnpm.json`. The stand-in entry also
 * copies the file of `STACK_ARGUMENTS_FILE` to `stack-arguments.copy`, writes its path to
 * `path.txt`, writes the command line of the script process (the parent of Varlock) to
 * `script-process.txt`, and exits with 1, as a refusal does.
 */
const scriptLayout = (script: string, entry: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-entry-" });
    const bin = path.join(root, "bin");
    yield* fs.makeDirectory(path.join(root, "tools/deploy/bin"), { recursive: true });
    yield* fs.makeDirectory(path.join(root, "tools/deploy/src"), { recursive: true });
    yield* fs.makeDirectory(bin);
    for (const name of [script, "run-entry"]) {
      yield* fs.copyFile(
        path.join(REPOSITORY, "tools/deploy/bin", name),
        path.join(root, "tools/deploy/bin", name),
      );
      yield* fs.chmod(path.join(root, "tools/deploy/bin", name), 0o755);
    }
    yield* fs.symlink(path.join(REPOSITORY, "node_modules"), path.join(root, "node_modules"));
    yield* fs.writeFileString(path.join(root, ".env.schema"), "# ---\nSTAND_IN=1\n");
    // `process.argv` of a file starts with Node and the file, and of `node -e` with Node only.
    const record = (file: string, from: number, exitCode: number): string =>
      `require("node:fs").writeFileSync(require("node:path").join(process.env.RECORD_DIR, "${file}"), JSON.stringify(process.argv.slice(${from}))); process.exitCode = ${exitCode};`;
    yield* fs.writeFileString(
      path.join(root, "tools/deploy/src", entry),
      `const fs = require("node:fs"); const { execFileSync } = require("node:child_process"); const dir = process.env.RECORD_DIR; fs.copyFileSync(process.env.STACK_ARGUMENTS_FILE, dir + "/stack-arguments.copy"); fs.writeFileSync(dir + "/path.txt", process.env.STACK_ARGUMENTS_FILE); const ps = (field, pid) => execFileSync("ps", ["-o", field + "=", "-p", String(pid)]).toString().trim(); fs.writeFileSync(dir + "/script-process.txt", ps("args", ps("ppid", process.ppid))); ${record("entry.json", 2, 1)}`,
    );
    yield* fs.writeFileString(
      path.join(bin, "pnpm"),
      `#!/bin/sh\nexec node -e '${record("pnpm.json", 1, 0)}' -- "$@"\n`,
    );
    yield* fs.chmod(path.join(bin, "pnpm"), 0o755);
    const readJson = (file: string) =>
      Effect.gen(function* () {
        const target = path.join(root, file);
        return (yield* fs.exists(target))
          ? yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(
              yield* fs.readFileString(target),
            )
          : null;
      });
    const passedArguments = entryArguments({
      STACK_ARGUMENTS_FILE: path.join(root, "stack-arguments.copy"),
      TMPDIR: root,
    });
    /** Whether the file of the arguments still exists after the script ended. */
    const fileRemains = Effect.flatMap(fs.readFileString(path.join(root, "path.txt")), fs.exists);
    const scriptProcess = fs.readFileString(path.join(root, "script-process.txt"));
    return { root, bin, readJson, passedArguments, fileRemains, scriptProcess };
  });

describe.each([
  { script: "stack-deploy", entry: "main.ts", generate: ["generate"] },
  { script: "stack-destroy", entry: "destroy.ts", generate: null },
])("tools/deploy/bin/$script", ({ script, entry, generate }) => {
  it.effect.each([
    { name: "with each earlier echo form", args: SECRET_ARGS },
    { name: "without arguments", args: [] },
    // Base64 of this argument passed the per-string limit of Linux (128 KiB) in round 2 of #195.
    { name: "with an argument of 100 000 bytes", args: ["--stage", "x", Str.repeat(100_000)("a")] },
  ])("passes the arguments $name to the entry and prints none of them", ({ args }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const layout = yield* scriptLayout(script, entry);
        const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
        const result = yield* runCommand(`${layout.root}/tools/deploy/bin/${script}`, args, {
          env: {
            PATH: `${layout.bin}:${searchPath}`,
            RECORD_DIR: layout.root,
            pnpm_config_reporter: "ndjson",
            // Node prints the command line and the environment of each child process.
            NODE_DEBUG: "child_process",
          },
        });
        expect(result.exitCode).toBe(1);
        const output = `${result.stdout}${result.stderr}`;
        expect(output).not.toContain(SECRET);
        expect(output).not.toContain(Base64.encode(SECRET));
        // No argument is on the command line of the entry: the entry reads them from the file.
        expect(yield* layout.readJson("entry.json")).toEqual([]);
        expect(yield* layout.passedArguments).toEqual(args);
        expect(yield* layout.readJson("pnpm.json")).toEqual(generate);
        expect(yield* layout.fileRemains).toBe(false);
        // Round 3 of #195: the script process held the arguments on its command line.
        const scriptProcess = yield* layout.scriptProcess;
        expect(scriptProcess).toContain("run-entry");
        expect(scriptProcess).not.toContain(SECRET);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

const ENTRIES = {
  deploy: fileURLToPath(new URL("../src/main.ts", import.meta.url)),
  destroy: fileURLToPath(new URL("../src/destroy.ts", import.meta.url)),
};

/**
 * The texts that an entry prints after the guards accept the command. Each text is fixed: the
 * URL of the Website Worker holds the stack name and the stage, so no text names it. A generated
 * config is a path that does not exist, so the deploy entry refuses it with a fixed text.
 */
const AFTER_THE_GUARDS: ReadonlySet<string> = new Set([
  "stack-deploy cannot read the Alchemy config file.",
  "API bundle check: this deploy built no new API bundle, so the check is skipped.",
  'Health check: /health/detailed of the Website Worker gave 200 {"status":"ok"}.',
]);

const Case = Schema.Struct({
  entry: Schema.Literals(["deploy", "destroy"]),
  parts: Schema.Array(ArgumentPart),
  stage: Schema.Literals(["before", "after", "none"]),
});

describe.each(["deploy", "destroy"] as const)("the %s entry", (entry) => {
  it.effect("prints no argument when Alchemy does not start", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-echo-" });
        const result = yield* runCommand(process.execPath, [ENTRIES[entry]], {
          cwd,
          env: {
            ...(yield* argumentsFile(["--stage", "pr-12", "--dry-run", "--profile", SECRET])),
            PATH: "/nonexistent",
            ISAGENTREADY_ENV: "preview",
          },
        });
        expect(result.exitCode).toBe(1);
        expect(`${result.stdout}${result.stderr}`).not.toContain(SECRET);
        expect(Str.trim(result.stderr)).toBe(
          "ChildProcess.spawn failed (NotFound). The entry does not print the details, because they can hold an argument.",
        );
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
});

const checkEntryOutput = (entry: "deploy" | "destroy", args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const site = yield* website([OK]);
      const { bin, calls } = yield* alchemyStandIn(site.url);
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-echo-" });
      const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
      const result = yield* runCommand(process.execPath, [ENTRIES[entry]], {
        cwd,
        env: {
          ...(yield* argumentsFile(args)),
          PATH: `${bin}:${searchPath}`,
          ISAGENTREADY_ENV: "preview",
        },
      });
      const allowed = AFTER_THE_GUARDS;
      if (!(yield* fs.exists(calls))) {
        // A refusal before Alchemy: one fixed line on stderr and exit code 1.
        const [refusal, ...rest] = Str.split("\n")(result.stderr);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toBe("");
        expect(rest).toEqual([""]);
        expect(isFixedRefusal(refusal, args.length) || allowed.has(refusal), refusal).toBe(true);
        return;
      }
      // Alchemy started: each line is a fixed text of the entry after the guards.
      expect(result.exitCode).toBe(0);
      const lines = Str.split("\n")(`${result.stdout}${result.stderr}`);
      for (const line of Arr.filter(lines, Str.isNonEmpty)) {
        expect(allowed.has(line), line).toBe(true);
      }
    }),
  ).pipe(Effect.provide(NodeServices.layer));

describe("the entries", () => {
  it.effect.each([
    { entry: "deploy" as const, kind: "dry-run", args: ["--stage", "pr-12", "--dry-run"] },
    {
      entry: "deploy" as const,
      kind: "flag=value",
      args: ["--stage", "pr-12", `--profile=${SECRET}`],
    },
    {
      entry: "deploy" as const,
      kind: "unknown flag",
      args: ["--stage", "pr-12", "--unknown", SECRET],
    },
    { entry: "deploy" as const, kind: "positional", args: ["--stage", "pr-12", SECRET] },
    { entry: "destroy" as const, kind: "dry-run", args: ["--stage", "pr-12", "--dry-run"] },
    {
      entry: "destroy" as const,
      kind: "flag=value",
      args: ["--stage", "pr-12", `--profile=${SECRET}`],
    },
    {
      entry: "destroy" as const,
      kind: "unknown flag",
      args: ["--stage", "pr-12", "--unknown", SECRET],
    },
    { entry: "destroy" as const, kind: "positional", args: ["--stage", "pr-12", SECRET] },
  ])("print only fixed text for $entry with $kind", ({ entry, args }) =>
    checkEntryOutput(entry, args),
  );

  it.effect.prop(
    "print only fixed text for generated arguments",
    { input: Case },
    ({ input }) => {
      // An argument of a process cannot hold a NUL character, so the test removes it.
      const generated = Arr.map(input.parts, (part) =>
        Str.replaceAll("\u0000", "")(argumentOf(part)),
      );
      const stage = ["--stage", "pr-12"];
      const args = [
        ...(input.stage === "before" ? stage : []),
        ...generated,
        ...(input.stage === "after" ? stage : []),
      ];
      return checkEntryOutput(input.entry, args);
    },
    { timeout: 120_000, arbitrary: { runs: 8, size: 6 } },
  );
});
