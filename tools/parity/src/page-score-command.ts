/**
 * The command of `pnpm page-score:measure <folder>`: it measures the proposed
 * page score rule on the home page of each scan recording
 * (docs/architecture/page-scans.md, "The page score").
 *
 *   pnpm page-score:measure /path/to/recordings --out /tmp/page-scores.json
 *
 * Each recording replays two times under the current methodology: as a site
 * scan and as a page scan. The console shows a Markdown table with counts
 * only. The values of each site go to `--out`, which must be outside the
 * repository. No message names a site or a path of the caller.
 */
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { scorePage } from "@isagentready/scanner/page-scoring";
import { scan, scanPage } from "@isagentready/scanner/scanner";
import type { Fetcher } from "@isagentready/scanner/fetcher";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { Argument, Command, Flag } from "effect/cli";
import { type PageScoreRow, pageScoreTable } from "./page-score-table.ts";
import {
  encodeReport,
  listSites,
  ParityUsageError,
  replayFlags,
  replayOptions,
  reportPath,
} from "./recordings.ts";
import { type ReplayOptions, replaySession } from "./replay.ts";
import { inReplay } from "./run.ts";

/** The alternative rule: the page score without the category Access and discovery. */
const withoutAccess = {
  ...version202701,
  categories: Arr.filter(version202701.categories, ({ id }) => id !== "access_discovery"),
};

/**
 * The scan has no wait before its second page fetch. A recording of a scan
 * without that fetch does not hold it. The replay then gives a gap, and the
 * first answer of the page stays.
 */
const scanOptions = {
  methodologyVersion: currentMethodologyVersion,
  homepageRetryDelayMillis: 0,
};

/** The reason why a scan has no result: a failed page fetch, a stalled call or a defect. */
const failureKind = <A, E>(exit: Exit.Exit<Result.Result<A, E>>): string =>
  Exit.isSuccess(exit)
    ? "page fetch failed"
    : Cause.hasInterruptsOnly(exit.cause)
      ? "stalled"
      : "defect";

/** One scan in its own replay, and the number of calls that the recording does not hold. */
const replayed = <A, E>(
  directory: string,
  options: ReplayOptions,
  run: (url: string) => Effect.Effect<A, E, Fetcher>,
) =>
  Effect.gen(function* () {
    const session = yield* replaySession(directory, options);
    const exit = yield* run(session.url).pipe(inReplay(session));
    const report = yield* session.report;
    return {
      value: Exit.isSuccess(exit) ? Result.getSuccess(exit.value) : Option.none(),
      failure: failureKind(exit),
      gaps: report.misses.length,
    };
  });

/** The row of one recording. */
const measure = (site: string, directory: string, options: ReplayOptions) =>
  Effect.gen(function* () {
    const siteScan = yield* replayed(directory, options, (url) => scan(url, scanOptions));
    const pageScan = yield* replayed(directory, options, (url) => scanPage(url, scanOptions));
    const page = Option.getOrUndefined(pageScan.value);
    const row: PageScoreRow = {
      site,
      site_outcome: Option.match(siteScan.value, {
        onNone: () => siteScan.failure,
        onSome: ({ headline }) => headline?.outcome.status ?? "no headline",
      }),
      site_score: Option.match(siteScan.value, {
        onNone: () => null,
        onSome: ({ overall_score }) => overall_score,
      }),
      site_gaps: siteScan.gaps,
      page_outcome: page?.score.outcome.status ?? pageScan.failure,
      page_score: page?.score.page_score ?? null,
      page_gaps: pageScan.gaps,
      score_without_access:
        page === undefined
          ? null
          : scorePage(withoutAccess, page.categories, page.score.surfaces).page_score,
      categories: Arr.map(page?.score.categories ?? [], ({ id, percentage, state }) => ({
        id,
        percentage,
        state,
      })),
    };
    return row;
  });

/**
 * Writes a file that only the user can read. A new file replaces the file at
 * `target`, so another hard link of the old file does not get the values.
 */
const writePrivate = (target: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const partial = `${target}.partial`;
    yield* fs.remove(partial, { force: true });
    yield* fs.writeFileString(partial, content, { flag: "wx", mode: 0o600 });
    yield* fs
      .rename(partial, target)
      .pipe(Effect.onError(() => Effect.ignore(fs.remove(partial, { force: true }))));
  }).pipe(
    Effect.mapError(
      () => new ParityUsageError({ message: "Cannot write the file of the values." }),
    ),
  );

export const pageScoreCommand = Command.make(
  "page-score",
  {
    folder: Argument.String("folder").pipe(
      Argument.withDescription("The folder that holds the scan recordings."),
    ),
    out: Flag.String("out").pipe(
      Flag.withDescription("The file for the values of each site, outside the repository."),
      Flag.optional,
    ),
    ...replayFlags,
  },
  (options) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const target = yield* reportPath(options.out, "page-score");
      const sites = yield* listSites(options.folder).pipe(
        Effect.catchTag("PlatformError", () =>
          Effect.fail(
            new ParityUsageError({ message: "Cannot read the folder of the recordings." }),
          ),
        ),
      );
      if (sites.length === 0) {
        return yield* new ParityUsageError({
          message: "The folder holds no scan recording.",
        });
      }
      // A Markdown response is no answer for the second fetch of the HTML page.
      const settings = { ...replayOptions(options), exactHeaders: ["accept"] };
      const rows = yield* Effect.forEach(
        sites,
        (site) => measure(site, path.join(options.folder, site), settings),
        // One recording at a time, as `parity:scan` (see `command.ts`).
        { concurrency: 1 },
      );
      yield* writePrivate(target, `${yield* encodeReport({ rows })}\n`);
      const values = Option.isSome(options.out) ? "the file of --out" : target;
      yield* Console.log(Arr.join([...pageScoreTable(rows), "", `Values: ${values}`], "\n"));
    }),
);
