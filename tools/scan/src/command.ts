/**
 * The command of
 * `pnpm scan <url> [--page] [--json] [--out file] [--methodology version]`:
 * one scan with the local scanner code, the replacement of
 * `mix isagentready.scan_url`. It needs no database and no queue, and it
 * stores nothing.
 *
 * The scan runs `scan` of `packages/scanner` with the fetcher of the scanner
 * on the pinned transport of `lib/outbound-transport`, through the adapter of
 * the scan runner: the same code as the scan runner container. The transport
 * refuses private and loopback addresses. With `--allow-private-network`,
 * the scan can reach the address of the scanned host (`privateNetwork.ts`).
 *
 * With `--page`, the command scans the URL as one page and prints the page
 * score, a proposal (docs/architecture/page-scans.md).
 *
 * With `--min-grade`, `--min-score` or `--min-page-score`, the command exits
 * with code 1 when the score is below the minimum. The weekly self-scan in
 * CI uses `--min-grade`.
 */
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
import { format } from "@isagentready/outbound-transport/ip-address";
import { nodeOutboundTransportLayer } from "@isagentready/outbound-transport/node";
import { scannerTransportLayer } from "@isagentready/scan-runner/transport-adapter";
import { type Fetcher, fetcherLayer } from "@isagentready/scanner/fetcher";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { validatePageVersion } from "@isagentready/scanner/methodology-registry";
import {
  type PageScanResult,
  scan,
  scanPage,
  type ScanResult,
} from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import {
  gradeShortfall,
  type MinimumGradeInput,
  minimumGradeChoices,
  scoreShortfall,
} from "./minimumGrade.ts";
import { privateNetwork, type ScanNetwork } from "./privateNetwork.ts";
import { pageSummaryLines, summaryLines, withoutQuery } from "./summary.ts";

/** A scan that ended without a result, with the reason that the Mix task prints. */
export class ScanCommandError extends Schema.TaggedError<ScanCommandError>()(
  "@isagentready/scan-tool/ScanCommandError",
  { message: Schema.String },
) {}

const encodeResult = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** The scanner fetcher on the pinned transport of a network. */
const scanFetcher = ({ transport, trustedAddresses }: ScanNetwork): Layer.Layer<Fetcher> =>
  fetcherLayer().pipe(
    Layer.provide(scannerTransportLayer({ trustedAddresses })),
    Layer.provide(transport),
  );

const failureText = (failure: { readonly _tag: string }): string =>
  "reason" in failure && typeof failure.reason === "string"
    ? `{:fetch_failed, ${failure.reason}}`
    : failure._tag;

/**
 * `Scanning.validate_scan_url/1`, as the scan runner applies it: a private,
 * loopback or malformed destination stops the command before the scan. A DNS
 * failure passes: the page fetch then fails with `nxdomain`. The Mix task
 * calls the scanner without this check and prints the score of an empty
 * page; this command refuses such a URL.
 */
const refuseUnsafeUrl = (url: string, network: ScanNetwork) =>
  Effect.gen(function* () {
    const transport = yield* PinnedTransport;
    yield* transport.validateUrl(url, { trustedAddresses: network.trustedAddresses }).pipe(
      Effect.catch((error) => {
        switch (error._tag) {
          case "@isagentready/outbound-transport/DnsResolutionFailed":
            return Effect.void;
          case "@isagentready/outbound-transport/PrivateAddress":
            return new ScanCommandError({ message: "Cannot scan local or private addresses" });
          default:
            return new ScanCommandError({ message: "Please enter a valid domain" });
        }
      }),
    );
  }).pipe(Effect.provide(network.transport));

/**
 * `report/2` of the Mix task: the JSON, or the summary and the path of the
 * JSON file. With `--json` and `--out`, the command writes the file and
 * prints only the JSON, so a program can read the output.
 */
const report = (
  result: ScanResult | PageScanResult,
  summary: ReadonlyArray<string>,
  options: { readonly json: boolean; readonly out: Option.Option<string> },
) =>
  Effect.gen(function* () {
    const json = yield* encodeResult(result).pipe(
      Effect.mapError(() => new ScanCommandError({ message: "The result has no JSON form." })),
    );
    if (Option.isSome(options.out)) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(options.out.value, json);
    }
    if (options.json) {
      return yield* Console.log(json);
    }
    yield* Console.log(Arr.join(summary, "\n"));
    if (Option.isSome(options.out)) {
      yield* Console.log(`Full result: ${options.out.value}`);
    }
  });

/** Fails with `message`, when there is one. */
const failWith = (message: Option.Option<string>): Effect.Effect<void, ScanCommandError> =>
  Option.match(message, {
    onNone: () => Effect.void,
    onSome: (text) => Effect.fail(new ScanCommandError({ message: text })),
  });

/** Fails with the reason when `result` does not reach the minimum score of `--min-grade`. */
export const enforceMinimumGrade = (
  result: MinimumGradeInput,
  minimumScore: Option.Option<number>,
): Effect.Effect<void, ScanCommandError> =>
  failWith(Option.flatMap(minimumScore, (minimum) => gradeShortfall(result, minimum)));

interface ScanCommandInput {
  readonly url: string;
  readonly page: boolean;
  readonly json: boolean;
  readonly out: Option.Option<string>;
  readonly methodology: Option.Option<string>;
  readonly minGrade: Option.Option<number>;
  readonly minScore: Option.Option<number>;
  readonly minPageScore: Option.Option<number>;
  readonly allowPrivateNetwork: boolean;
}

/** The methodology option of a scan. Without `--methodology`, the scanner uses the current version. */
const methodologyOf = (options: ScanCommandInput): { readonly methodologyVersion?: string } =>
  Option.match(options.methodology, {
    onNone: () => ({}),
    onSome: (methodologyVersion) => ({ methodologyVersion }),
  });

/** Runs a scan on `transport`, with the failure text of the Mix task. */
const scanned = <A, E extends { readonly _tag: string }>(
  url: string,
  effect: Effect.Effect<A, E, Fetcher>,
  network: ScanNetwork,
): Effect.Effect<A, ScanCommandError> =>
  effect.pipe(
    Effect.provide(scanFetcher(network)),
    Effect.mapError(
      (failure) =>
        new ScanCommandError({
          message: `Scan failed for ${withoutQuery(url)}: ${failureText(failure)}`,
        }),
    ),
  );

const runSite = (options: ScanCommandInput, network: ScanNetwork) =>
  Effect.gen(function* () {
    const result = yield* scanned(options.url, scan(options.url, methodologyOf(options)), network);
    yield* report(result, summaryLines(result), options);
    yield* enforceMinimumGrade(result, options.minGrade);
    yield* failWith(
      Option.flatMap(options.minScore, (minimum) =>
        scoreShortfall("Score", result.overall_score, minimum),
      ),
    );
  });

const runPage = (options: ScanCommandInput, network: ScanNetwork) =>
  Effect.gen(function* () {
    const result = yield* scanned(
      options.url,
      scanPage(options.url, methodologyOf(options)),
      network,
    );
    yield* report(result, pageSummaryLines(result), options);
    yield* failWith(
      Option.flatMap(options.minPageScore, (minimum) =>
        scoreShortfall("Page score", result.score.page_score, minimum),
      ),
    );
  });

/**
 * The reason why the flags do not fit together: a minimum of the other kind of
 * scan, or a page scan with a methodology that has no page score.
 */
const flagConflict = (options: ScanCommandInput): Option.Option<string> => {
  if (!options.page) {
    return Option.as(options.minPageScore, "--min-page-score needs --page.");
  }
  const version = Option.getOrElse(options.methodology, () => currentMethodologyVersion);
  return Option.firstSomeOf([
    Option.as(
      options.minGrade,
      "A page score has no grade, so --page does not accept --min-grade.",
    ),
    Option.as(options.minScore, "Use --min-page-score with --page, not --min-score."),
    Option.as(
      Result.getFailure(validatePageVersion(version)),
      `Methodology ${version} has no page score.`,
    ),
  ]);
};

/**
 * The network of the scan. With `--allow-private-network`, the command warns
 * on the error output, so `--json` stays readable for a program.
 */
const networkOf = (
  options: ScanCommandInput,
  transport: Layer.Layer<PinnedTransport>,
): Effect.Effect<ScanNetwork> =>
  Effect.gen(function* () {
    if (!options.allowPrivateNetwork) {
      return { transport, trustedAddresses: [] };
    }
    const network = yield* privateNetwork(options.url);
    const addresses = Arr.map(network.trustedAddresses, format);
    yield* Console.error(
      Arr.join(
        [
          "Warning: --allow-private-network is set. Scan only a site that you trust.",
          ...Arr.map(
            addresses,
            (address) => `The scan can send requests to each port of ${address}.`,
          ),
        ],
        " ",
      ),
    );
    return network;
  });

/** A flag for a minimum score: a whole number from 0 to 100. */
const minimumScoreFlag = (name: string, description: string) =>
  Flag.Int(name).pipe(
    Flag.filter(
      (score) => score >= 0 && score <= 100,
      () => "a whole number from 0 to 100",
    ),
    Flag.withDescription(description),
    Flag.optional,
  );

/** Builds the scan command on `transport`. */
export const scanCommand = (
  transport: Layer.Layer<PinnedTransport>,
): Command.Command<
  "scan",
  ScanCommandInput,
  {},
  ScanCommandError | PlatformError.PlatformError,
  FileSystem.FileSystem
> =>
  Command.make(
    "scan",
    {
      url: Argument.String("url").pipe(Argument.withDescription("The URL to scan.")),
      page: Flag.Boolean("page").pipe(
        Flag.withDescription("Scan the URL as one page and print the page score (a proposal)."),
        Flag.withDefault(false),
      ),
      json: Flag.Boolean("json").pipe(
        Flag.withDescription("Print the full result as JSON."),
        Flag.withDefault(false),
      ),
      out: Flag.String("out").pipe(
        Flag.withDescription("Write the full result as JSON to a file and print the summary."),
        Flag.optional,
      ),
      methodology: Flag.String("methodology").pipe(
        Flag.withDescription("The methodology version. Default: the current version."),
        Flag.optional,
      ),
      minGrade: Flag.ChoiceWithValue("min-grade", minimumGradeChoices).pipe(
        Flag.withDescription(
          "Exit with code 1 when the grade is below this grade of the current methodology.",
        ),
        Flag.optional,
      ),
      minScore: minimumScoreFlag(
        "min-score",
        "Exit with code 1 when the score of the site is below this number (0 to 100).",
      ),
      minPageScore: minimumScoreFlag(
        "min-page-score",
        "Exit with code 1 when the page score is below this number (0 to 100). Needs --page.",
      ),
      allowPrivateNetwork: Flag.Boolean("allow-private-network").pipe(
        Flag.withDescription(
          "Scan a URL on a private or loopback address, for example a local preview.",
        ),
        Flag.withDefault(false),
      ),
    },
    (options) =>
      Effect.gen(function* () {
        yield* failWith(flagConflict(options));
        const network = yield* networkOf(options, transport);
        yield* refuseUnsafeUrl(options.url, network);
        yield* options.page ? runPage(options, network) : runSite(options, network);
        // The scan logs go to the error output, so the output holds only the result.
      }).pipe(Effect.provideService(Logger.LogToStderr, true)),
  );

/** The scan command on the Node transport of the scan runner. */
export const nodeScanCommand = scanCommand(nodeOutboundTransportLayer);
