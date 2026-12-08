/**
 * Runs the content rules of `rules.ts` on the public tree:
 *
 *     pnpm content:check                          # each tracked file
 *     pnpm content:check --history <base>..HEAD   # each line that a commit of the range adds
 *
 * The command prints one line for each finding and exits with code 1 when a
 * finding exists. A failed Git command also exits with code 1. A finding
 * names the path and the line, never the value, because the CI log is public.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import {
  parseStagedEntries,
  scanPatchHistory,
  symlinkFinding,
  type TreeFinding,
} from "./git-output.ts";
import { isBinaryPath, scanContent } from "./rules.ts";

class ContentCheckError extends Schema.TaggedError<ContentCheckError>()(
  "@isagentready/content-check/ContentCheckError",
  { message: Schema.String },
) {}

/** The standard output of a Git command. A non-zero exit code fails. */
const git = (args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(ChildProcess.make("git", [...args]));
      const [stdout, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(handle.stdout)), handle.exitCode],
        { concurrency: "unbounded" },
      );
      if (Number(exitCode) !== 0) {
        return yield* new ContentCheckError({
          message: `git ${Arr.findFirst(args, (arg) => arg === "log" || arg === "ls-files").pipe(Option.getOrElse(() => ""))} exited with code ${Number(exitCode)}`,
        });
      }
      return stdout;
    }),
  );

/** The findings of one tracked regular file. */
const scanFile = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // The index can list a regular file that the working tree replaced with a symbolic link.
    // The check never follows a link, so that it reads no file outside the checkout.
    const link = yield* Effect.option(fs.readLink(path));
    if (Option.isSome(link)) {
      return [
        {
          check: "symlink" as const,
          path,
          detail: "the working tree holds a symbolic link where the index has a regular file",
        },
      ];
    }
    return isBinaryPath(path) ? [] : scanContent(path, yield* fs.readFileString(path));
  });

const scanTree = Effect.gen(function* () {
  const entries = parseStagedEntries(yield* git(["ls-files", "-z", "--stage"]));
  if (entries.length === 0) {
    return yield* new ContentCheckError({ message: "git lists no tracked file" });
  }
  const symlinks = Arr.getSomes(Arr.map(entries, symlinkFinding));
  const files = Arr.filter(entries, (entry) => Option.isNone(symlinkFinding(entry)));
  const perFile = yield* Effect.forEach(files, (entry) => scanFile(entry.path), {
    concurrency: 16,
  });
  return { scope: `${entries.length} files`, findings: [...symlinks, ...Arr.flatten(perFile)] };
});

const scanHistory = (range: string) =>
  Effect.map(
    // --text and --no-textconv: no attribute of the scanned commits can hide an added line.
    // --diff-merges=first-parent: a merge commit that adds a line is also scanned.
    git([
      "-c",
      "core.quotePath=false",
      "log",
      "-p",
      "-U0",
      "--text",
      "--no-textconv",
      "--no-ext-diff",
      "--no-color",
      "--diff-merges=first-parent",
      "--format=commit:%H",
      range,
    ]),
    (patch) => ({ scope: `history ${range}`, findings: scanPatchHistory(patch) }),
  );

const report = (scope: string, findings: ReadonlyArray<TreeFinding>) =>
  Effect.gen(function* () {
    for (const finding of findings) {
      yield* Console.error(`${finding.check}: ${finding.path}: ${finding.detail}`);
    }
    yield* Console.log(
      `content check: ${scope}, ${findings.length === 0 ? "pass" : `${findings.length} findings`}`,
    );
    process.exitCode = findings.length === 0 ? 0 : 1;
  });

const program = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const historyIndex = args.indexOf("--history");
  const range = historyIndex >= 0 ? args[historyIndex + 1] : undefined;
  if (historyIndex >= 0 && (range === undefined || range === "")) {
    return yield* new ContentCheckError({ message: "--history needs a commit range" });
  }
  const result = range === undefined ? yield* scanTree : yield* scanHistory(range);
  yield* report(result.scope, result.findings);
}).pipe(
  Effect.catchTag("@isagentready/content-check/ContentCheckError", (error) =>
    Effect.andThen(
      Console.error(`content check: ${error.message}`),
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  ),
);

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)));
