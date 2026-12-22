/**
 * The command of `pnpm parity:scan`: it replays each scan recording in `SCAN_RECORDINGS_DIR`
 * with the TypeScript scanner and compares every field of the result with the
 * recorded Elixir result. It is a report, not a gate.
 *
 *   SCAN_RECORDINGS_DIR=/path/to/recordings pnpm parity:scan --all
 *   SCAN_RECORDINGS_DIR=... pnpm parity:scan --category discovery
 *   SCAN_RECORDINGS_DIR=... pnpm parity:scan --site <directory> --out /tmp/one.json
 *
 * The recordings hold real site data. The console shows counts only. The
 * full report, with each difference per site, goes to `--out`, which must be
 * outside the repository (default: the temporary directory). Without
 * `SCAN_RECORDINGS_DIR` the command stops with exit code 2.
 */
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Str from "effect/String";
import { Command, Flag } from "effect/cli";
import {
  encodeReport,
  listSites,
  ParityUsageError,
  replayFlags,
  replayOptions,
  reportPath,
} from "./recordings.ts";
import { replaySession } from "./replay.ts";
import { categoryFilter, siteReport, type SiteReport, summaryLines } from "./report.ts";
import { runSite, semanticsIsPorted } from "./run.ts";

const categories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

const recordingsDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const value = yield* Config.option(Config.String("SCAN_RECORDINGS_DIR"));
  if (Option.isNone(value) || Str.trim(value.value) === "") {
    return yield* new ParityUsageError({
      message: "pnpm parity:scan needs SCAN_RECORDINGS_DIR: a directory of scan recordings.",
    });
  }
  const isDirectory = yield* fs.stat(value.value).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  );
  return isDirectory
    ? value.value
    : yield* new ParityUsageError({
        message: `SCAN_RECORDINGS_DIR is not a directory: ${value.value}`,
      });
});

export const parityScanCommand = Command.make(
  "parity-scan",
  {
    all: Flag.Boolean("all").pipe(
      Flag.withDescription("Compare the complete scan (the default)."),
      Flag.withDefault(false),
    ),
    category: Flag.Literals("category", categories).pipe(
      Flag.withDescription("Compare one category only."),
      Flag.optional,
    ),
    site: Flag.String("site").pipe(
      Flag.withDescription("Replay one recording directory only."),
      Flag.optional,
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription("The file for the full report, outside the repository."),
      Flag.optional,
    ),
    ...replayFlags,
  },
  (options) =>
    Effect.gen(function* () {
      const root = yield* recordingsDir;
      const target = yield* reportPath(options.out, "parity-scan");
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const ported = yield* semanticsIsPorted;
      const filter = Option.match(options.category, {
        onNone: () => () => true,
        onSome: categoryFilter,
      });
      const sites = Option.match(options.site, {
        onNone: () => listSites(root),
        onSome: (site) => Effect.succeed([site]),
      });
      const reports: ReadonlyArray<SiteReport> = yield* Effect.forEach(
        yield* sites,
        (site) =>
          replaySession(path.join(root, site), replayOptions(options)).pipe(
            Effect.flatMap((session) => runSite(session, ported)),
            Effect.map((outcome) => siteReport(site, outcome, filter)),
          ),
        // One recording at a time. Two scans in one process share the event
        // loop, so the CPU work of one scan delays the timers of the other,
        // and its probes miss their budgets.
        { concurrency: 1 },
      );
      yield* Console.log(
        Arr.join(
          [
            `semantics: ${ported ? "port" : "not ported (replayed from the recording)"}`,
            ...summaryLines(reports),
            `report: ${target}`,
          ],
          "\n",
        ),
      );
      yield* fs.writeFileString(target, `${yield* encodeReport({ reports })}\n`);
    }),
);
