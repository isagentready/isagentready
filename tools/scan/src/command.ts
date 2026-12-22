/**
 * The command of
 * `pnpm scan <url> [--page] [--json] [--out file] [--methodology version] [--min-grade grade]`:
 * one scan with the local scanner code, the replacement of
 * `mix isagentready.scan_url`. It needs no database and no queue, and it
 * stores nothing.
 *
 * The scan runs `scan` of `packages/scanner` with the fetcher of the scanner
 * on the pinned transport of `lib/outbound-transport`, through the adapter of
 * the scan runner: the same code as the scan runner container. The transport
 * refuses private and loopback addresses, so the command cannot scan a local
 * site.
 *
 * With `--page`, the command scans the URL as one page and prints the page
 * score, a proposal (docs/architecture/page-scans.md).
 *
 * With `--min-grade`, the command exits with code 1 when the score of the
 * site is below the minimum score of that grade. The weekly self-scan in CI
 * uses it.
 */
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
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
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";
import { gradeShortfall, type MinimumGradeInput, minimumGradeChoices } from "./minimumGrade.ts";
import { pageSummaryLines, summaryLines, withoutQuery } from "./summary.ts";

/** A scan that ended without a result, with the reason that the Mix task prints. */
export class ScanCommandError extends Schema.TaggedError<ScanCommandError>()(
  "@isagentready/scan-tool/ScanCommandError",
  { message: Schema.String },
) {}

const encodeResult = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** The scanner fetcher on the pinned transport of `transport`. */
const scanFetcher = <E, R>(
  transport: Layer.Layer<PinnedTransport, E, R>,
): Layer.Layer<Fetcher, E, R> =>
  fetcherLayer().pipe(
    Layer.provide(scannerTransportLayer({ trustedAddresses: [] })),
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
const refuseUnsafeUrl = (url: string, transportLayer: Layer.Layer<PinnedTransport>) =>
  Effect.gen(function* () {
    const transport = yield* PinnedTransport;
    yield* transport.validateUrl(url).pipe(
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
  }).pipe(Effect.provide(transportLayer));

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

/** Fails with the reason when `result` does not reach the minimum score of `--min-grade`. */
export const enforceMinimumGrade = (
  result: MinimumGradeInput,
  minimumScore: Option.Option<number>,
): Effect.Effect<void, ScanCommandError> =>
  Option.match(
    Option.flatMap(minimumScore, (minimum) => gradeShortfall(result, minimum)),
    {
      onNone: () => Effect.void,
      onSome: (message) => Effect.fail(new ScanCommandError({ message })),
    },
  );

interface ScanCommandInput {
  readonly url: string;
  readonly page: boolean;
  readonly json: boolean;
  readonly out: Option.Option<string>;
  readonly methodology: Option.Option<string>;
  readonly minGrade: Option.Option<number>;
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
  transport: Layer.Layer<PinnedTransport>,
): Effect.Effect<A, ScanCommandError> =>
  effect.pipe(
    Effect.provide(scanFetcher(transport)),
    Effect.mapError(
      (failure) =>
        new ScanCommandError({
          message: `Scan failed for ${withoutQuery(url)}: ${failureText(failure)}`,
        }),
    ),
  );

const runSite = (options: ScanCommandInput, transport: Layer.Layer<PinnedTransport>) =>
  Effect.gen(function* () {
    yield* refuseUnsafeUrl(options.url, transport);
    const result = yield* scanned(
      options.url,
      scan(options.url, methodologyOf(options)),
      transport,
    );
    yield* report(result, summaryLines(result), options);
    yield* enforceMinimumGrade(result, options.minGrade);
  });

const runPage = (options: ScanCommandInput, transport: Layer.Layer<PinnedTransport>) =>
  Effect.gen(function* () {
    if (Option.isSome(options.minGrade)) {
      return yield* new ScanCommandError({
        message: "A page score has no grade, so --page does not accept --min-grade.",
      });
    }
    yield* Effect.fromResult(
      validatePageVersion(Option.getOrElse(options.methodology, () => currentMethodologyVersion)),
    ).pipe(
      Effect.mapError(
        ({ version }) =>
          new ScanCommandError({ message: `Methodology ${version} has no page score.` }),
      ),
    );
    yield* refuseUnsafeUrl(options.url, transport);
    const result = yield* scanned(
      options.url,
      scanPage(options.url, methodologyOf(options)),
      transport,
    );
    yield* report(result, pageSummaryLines(result), options);
  });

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
    },
    (options) => (options.page ? runPage(options, transport) : runSite(options, transport)),
  );

/** The scan command on the Node transport of the scan runner. */
export const nodeScanCommand = scanCommand(nodeOutboundTransportLayer);
