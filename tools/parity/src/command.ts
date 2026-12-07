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
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { Command, Flag } from "effect/cli";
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

/** A stop of the command before it compares: a missing input or a refused output path. */
class ParityUsageError extends Schema.TaggedError<ParityUsageError>()(
  "@isagentready/parity/ParityUsageError",
  { message: Schema.String },
) {}

const loopback = ipv4(127, 0, 0, 1);

const encodeReport = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const repositoryRoot = new URL("../../..", import.meta.url).pathname;

/** The recording directories, in name order. */
const listSites = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = Arr.sort(yield* fs.readDirectory(root), (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return yield* Effect.filter(names, (name) =>
      fs.exists(path.join(root, name, "recording.json")).pipe(Effect.orElseSucceed(() => false)),
    );
  });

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

/** The report path. A path inside the repository is refused: the report holds site data. */
const reportPath = (out: Option.Option<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const target = path.resolve(
      Option.isSome(out)
        ? out.value
        : path.join(yield* fs.makeTempDirectory({ prefix: "parity-scan-" }), "report.json"),
    );
    const root = path.resolve(repositoryRoot);
    return Str.startsWith(target, `${root}${path.sep}`)
      ? yield* new ParityUsageError({
          message: "The report holds site data. Write it outside the repository.",
        })
      : target;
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
    trustLoopback: Flag.Boolean("trust-loopback").pipe(
      Flag.withDescription(
        "Accept 127.0.0.1: only for the synthetic recordings of a local fixture site.",
      ),
      Flag.withDefault(false),
    ),
    maxBodySize: Flag.Int("max-body-size").pipe(
      Flag.withDescription("The body limit of the recorded scan, when it was not the default."),
      Flag.optional,
    ),
  },
  (options) =>
    Effect.gen(function* () {
      const root = yield* recordingsDir;
      const target = yield* reportPath(options.out);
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
          replaySession(path.join(root, site), {
            trustedAddresses: options.trustLoopback ? [loopback] : [],
            ...Option.match(options.maxBodySize, {
              onNone: () => ({}),
              onSome: (maxBodySize) => ({ maxBodySize }),
            }),
          }).pipe(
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
