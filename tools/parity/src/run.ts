/**
 * Scans one recording with the TypeScript scanner and compares the result
 * with the recorded Elixir result.
 */
import type { Checker } from "@isagentready/scanner/checker";
import { CategoryResult } from "@isagentready/scanner/checkpoint";
import { semanticsChecker } from "@isagentready/scanner/checkers/semantics";
import { Fetcher } from "@isagentready/scanner/fetcher";
import { isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import { Nondeterminism } from "@isagentready/scanner/nondeterminism";
import { defaultCheckers, scan, type ScanFetchFailed } from "@isagentready/scanner/scanner";
import type { ProfileScoreError } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { compareResults, type Difference } from "./compare.ts";
import type { ReplaySession } from "./replay.ts";
import { elixirCheckerRules } from "@isagentready/scanner/checker-rules";

/** The outcome of one recording. */
export type SiteOutcome =
  | {
      readonly kind: "compared";
      readonly differences: ReadonlyArray<Difference>;
      readonly misses: number;
      readonly stalled: number;
      /** The calls that the recording does not hold, and the calls that stalled. */
      readonly replayNotes: ReadonlyArray<string>;
      readonly headerDifferences: number;
      readonly semantics: "port" | "recorded";
      readonly elixir: JsonValue;
      readonly port: JsonValue;
    }
  | { readonly kind: "same-error"; readonly reason: string }
  | { readonly kind: "stalled"; readonly reason: string }
  | { readonly kind: "defect"; readonly reason: string }
  | { readonly kind: "error-differs"; readonly elixir: string; readonly port: string };

const encodeJson = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json));

/** The JSON form of a value, as the Elixir result stores it. */
const asJson = (value: unknown): JsonValue =>
  Result.getOrElse(
    Result.flatMap(encodeJson(value), (text) => decodeJson(text)),
    () => null,
  );

/** Whether the semantics checker of the scanner is a port, or still the stub. */
export const semanticsIsPorted: Effect.Effect<boolean> = semanticsChecker
  .check({
    url: "https://example.com",
    requestedUrl: "https://example.com",
    finalUrl: "https://example.com",
    html: "",
    headers: {},
    pageStatus: 200,
    surfaces: [],
    apiEndpoint: null,
    fetchResult: {
      final_url: "https://example.com",
      original_url: "https://example.com",
      redirect_chain: [],
      ssl_valid: true,
    },
    completed: [],
    rules: elixirCheckerRules("2026-10-30"),
  })
  .pipe(
    Effect.provideService(Fetcher, {
      supports: () => false,
      fetchPage: () => Effect.die("unused"),
      fetchPageSameOrigin: () => Effect.die("unused"),
      fetchPageSameSite: () => Effect.die("unused"),
      fetchText: () => Effect.die("unused"),
      fetchTextSameOrigin: () => Effect.die("unused"),
      fetchJson: () => Effect.die("unused"),
      fetchJsonResponse: () => Effect.die("unused"),
      fetchMarkdown: () => Effect.die("unused"),
      fetchCorsProbe: () => Effect.die("unused"),
      postJson: () => Effect.die("unused"),
      fetchHeaders: () => Effect.die("unused"),
      tcpReachable: () => Effect.succeed(false),
      totalTimeoutMillis: 20_000,
    }),
    Effect.exit,
    Effect.map(
      (exit) =>
        !(Exit.isFailure(exit) && Str.includes(Cause.pretty(exit.cause), "CheckerNotPorted")),
    ),
  );

const decodeCategory = Schema.decodeUnknownResult(CategoryResult);

/** A checker that gives the recorded Elixir result of the semantics category. */
const recordedSemantics = (result: JsonValue | undefined): Checker => {
  const categories = isJsonObject(result) ? result["categories"] : undefined;
  const recorded = Arr.findFirst(isJsonArray(categories) ? categories : [], (category) =>
    isJsonObject(category) ? category["category"] === "semantics" : false,
  );
  const decoded = recorded._tag === "Some" ? decodeCategory(recorded.value) : undefined;
  return {
    category: "semantics",
    check: () =>
      decoded !== undefined && Result.isSuccess(decoded)
        ? Effect.succeed(decoded.success)
        : Effect.die(new Error("The recording has no semantics result.")),
  };
};

const errorText = (error: JsonValue | undefined): string => {
  const inspect = isJsonObject(error) ? error["inspect"] : undefined;
  return typeof inspect === "string" ? inspect : "";
};

/** The Elixir `inspect/1` form of a failed TypeScript scan, as `error.json` holds it. */
const portErrorText = (error: { readonly _tag: string }): string => error._tag;

/** The failure reason word of an Elixir `{:fetch_failed, ...}` term. */
const elixirFailureWord = (inspect: string): string => {
  const match = /^\{:fetch_failed, (?:%(?:Req\.TransportError)?\{reason: )?:?([a-z_]+)/.exec(
    inspect,
  );
  return match?.[1] ?? inspect;
};

/** The outcome of a scan that failed: the same failure as the recorded scan, or another. */
const failureOutcome = (
  session: ReplaySession,
  failure: ScanFetchFailed | ProfileScoreError,
): SiteOutcome => {
  const port = portErrorText(failure);
  const elixir = errorText(session.error);
  const portWord = failure._tag === "@isagentready/scanner/ScanFetchFailed" ? failure.reason : port;
  return session.outcome === "error" && elixirFailureWord(elixir) === portWord
    ? { kind: "same-error", reason: portWord }
    : { kind: "error-differs", elixir, port };
};

/**
 * Runs a scan effect inside the replay of `session`: the replayed fetcher,
 * the recorded clock and random values, and no logs (a log names the URL).
 */
export const inReplay =
  (session: ReplaySession) =>
  <A, E>(scan: Effect.Effect<A, E, Fetcher>): Effect.Effect<Exit.Exit<Result.Result<A, E>>> =>
    scan.pipe(
      Effect.provide(session.fetcher),
      Effect.provideService(Nondeterminism, session.nondeterminism),
      Effect.provideService(References.MinimumLogLevel, "None"),
      Effect.result,
      Effect.exit,
    );

/** The scan of `session`, with the replayed clock and random values and without logs. */
const replayedScan = (session: ReplaySession, ported: boolean) =>
  scan(session.url, {
    methodologyVersion: session.methodologyVersion,
    checkers: ported
      ? defaultCheckers
      : Arr.map(defaultCheckers, (checker) =>
          checker.category === "semantics" ? recordedSemantics(session.result) : checker,
        ),
  }).pipe(inReplay(session));

/** Scans the recording of `session` and compares the result. */
export const runSite = (session: ReplaySession, ported: boolean): Effect.Effect<SiteOutcome> =>
  Effect.gen(function* () {
    const scanned = yield* replayedScan(session, ported);
    if (Exit.isFailure(scanned)) {
      // A call that stalled outside an isolated checker (for example the page
      // fetch) interrupts the scan. The recorded scan hit a deadline there.
      // Any other failure is a defect of the port outside a checker.
      return Cause.hasInterruptsOnly(scanned.cause)
        ? { kind: "stalled", reason: "a call outside a checker stalled in the recording" }
        : { kind: "defect", reason: "the scan died with a defect outside a checker" };
    }
    const result = scanned.value;
    if (Result.isFailure(result)) {
      return failureOutcome(session, result.failure);
    }
    if (session.outcome === "error" || session.result === undefined) {
      return { kind: "error-differs", elixir: errorText(session.error), port: "a result" };
    }
    const report = yield* session.report;
    const port = asJson(result.success);
    return {
      kind: "compared",
      differences: compareResults(session.result, port),
      misses: report.misses.length,
      replayNotes: [
        ...Arr.map(report.misses, (miss) => `miss ${miss.kind} ${miss.key}`),
        ...Arr.map(report.stalled, (call) => `stalled ${call}`),
      ],
      stalled: report.stalled.length,
      headerDifferences: report.headerDifferences.length,
      semantics: ported ? "port" : "recorded",
      elixir: session.result,
      port,
    };
  });
