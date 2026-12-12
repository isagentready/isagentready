/**
 * The command of
 * `pnpm scan <url> [--json] [--out file] [--methodology version] [--min-grade grade]`:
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
 * With `--min-grade`, the command exits with code 1 when the score of the
 * site is below the minimum score of that grade. The weekly self-scan in CI
 * uses it.
 */
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
import { nodeOutboundTransportLayer } from "@isagentready/outbound-transport/node";
import { scannerTransportLayer } from "@isagentready/scan-runner/transport-adapter";
import { type Fetcher, fetcherLayer } from "@isagentready/scanner/fetcher";
import { scan, type ScanResult } from "@isagentready/scanner/scanner";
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
import { summaryLines } from "./summary.ts";

/** A scan that ended without a result, with the reason that the Mix task prints. */
class ScanCommandError extends Schema.TaggedError<ScanCommandError>()(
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

/** `report/2` of the Mix task: the JSON, or the summary and the path of the JSON file. */
const report = (
  result: ScanResult,
  options: { readonly json: boolean; readonly out: Option.Option<string> },
) =>
  Effect.gen(function* () {
    const json = yield* encodeResult(result).pipe(
      Effect.mapError(() => new ScanCommandError({ message: "The result has no JSON form." })),
    );
    if (options.json) {
      return yield* Console.log(json);
    }
    if (Option.isSome(options.out)) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(options.out.value, json);
    }
    yield* Console.log(Arr.join(summaryLines(result), "\n"));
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
  readonly json: boolean;
  readonly out: Option.Option<string>;
  readonly methodology: Option.Option<string>;
  readonly minGrade: Option.Option<number>;
}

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
    (options) =>
      Effect.gen(function* () {
        yield* refuseUnsafeUrl(options.url, transport);
        const result = yield* scan(options.url, {
          ...Option.match(options.methodology, {
            onNone: () => ({}),
            onSome: (methodologyVersion) => ({ methodologyVersion }),
          }),
        }).pipe(
          Effect.provide(scanFetcher(transport)),
          Effect.mapError(
            (failure) =>
              new ScanCommandError({
                message: `Scan failed for ${options.url}: ${failureText(failure)}`,
              }),
          ),
        );
        yield* report(result, options);
        yield* enforceMinimumGrade(result, options.minGrade);
      }),
  );

/** The scan command on the Node transport of the scan runner. */
export const nodeScanCommand = scanCommand(nodeOutboundTransportLayer);
