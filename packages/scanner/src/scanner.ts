/**
 * Port of the orchestrator of `Isagentready.Scanning.Scanner`.
 *
 * 1. Fetch the page once.
 * 2. Run the five scored checkers one after the other, each in isolation
 *    with a 15 second budget, through one scan cache.
 * 3. Run the informational training exposure checker.
 * 4. Return the category results, the surfaces, the WAF information and the
 *    training exposure.
 *
 * `scan` then scores the `ScanRun` (`Scoring.score_scan/2`), computes the
 * readiness profiles (`Methodology.profile_scores/2`) and classifies the
 * industry (`WebsiteClassifier.classify/2`). See
 * `docs/features/scanner-orchestrator-spec.md`.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { makeCachedFetcher, makeFetchCache } from "./cached-fetcher.ts";
import type { Checker, CheckerInput, ScanTarget, Surfaces } from "./checker.ts";
import { type CheckerRules, elixirCheckerRules } from "./checker-rules.ts";
import {
  type CategoryId,
  type CategoryResult,
  type Checkpoint,
  categoryIds,
  categoryLabels,
  categoryPrefixes,
  categoryWeights,
  checkpointTotals,
  type TrainingExposure,
  type WafInfo,
} from "./checkpoint.ts";
import {
  agentProtocolsChecker,
  applyFinalSurfaces,
  fixedProtocolCheckerTimeoutMillis,
  pageProtocolBudgetMillis,
} from "./checkers/agent-protocols.ts";
import { discoveryChecker } from "./checkers/discovery.ts";
import { securityChecker } from "./checkers/security.ts";
import { semanticsChecker } from "./checkers/semantics.ts";
import { structuredDataChecker } from "./checkers/structured-data.ts";
import { surfaceClassifier } from "./checkers/surfaces.ts";
import { trainingExposureChecker } from "./checkers/training-exposure.ts";
import { round } from "./elixir.ts";
import { currentMethodologyVersion } from "./current-version.ts";
import { type ProfileScoreError, type ProfileScores, profileScores } from "./methodology.ts";
import {
  methodologyRegistry,
  type PageScoreUnsupported,
  scorePageWithMethodology,
  scoreScanWithMethodology,
  validatePageVersion,
} from "./methodology-registry.ts";
import type { PageScore } from "./page-scoring.ts";
import type { HeadlineScore } from "./headline-scoring.ts";
import type { MethodologyScore } from "./scoring.ts";
import { classifyWebsite } from "./website-classifier.ts";
import { type FetchError, type PageFailure, pageFailure } from "./fetch-errors.ts";
import { Fetcher, FetcherConfigOverride, type FetcherShape, type PageResult } from "./fetcher.ts";
import { sameOrigin } from "./origin.ts";
import { interstitialHost } from "./interstitial.ts";
import { detectWaf, wafFromFetchError } from "./waf.ts";
import { limitCheckpoint } from "./site-values.ts";

/** The checker budget of `@checker_timeout`. */
export const checkerTimeoutMillis = 15_000;

/** `@checkers` of the Elixir scanner, in scoring order. */
export const defaultCheckers: ReadonlyArray<Checker> = [
  discoveryChecker,
  structuredDataChecker,
  semanticsChecker,
  agentProtocolsChecker,
  securityChecker,
];

/** A progress event (`{:progress_update, map}` on the scan topic). */
export interface ProgressEvent {
  readonly scan_id: string;
  readonly checker: string | null;
  readonly message: string;
  readonly percent: number | null;
}

export interface ScanProgressShape {
  readonly publish: (event: ProgressEvent) => Effect.Effect<void>;
}

/** Receives the progress events of a scan. The default drops them. */
export const ScanProgress = Context.Reference<ScanProgressShape>(
  "@isagentready/scanner/ScanProgress",
  {
    defaultValue: () => ({ publish: () => Effect.void }),
  },
);

/** The fatal reasons that stop a scan before any checker runs. */
export const FatalFetchReason = Schema.Literals([
  "timeout",
  "nxdomain",
  "econnrefused",
  "invalid_url",
  "blocked_access",
]);
export type FatalFetchReason = typeof FatalFetchReason.Type;

/**
 * `{:error, {:fetch_failed, reason}}`: the site is unreachable. A receive
 * timeout against an open TCP port becomes `blocked_access` (a bot tarpit).
 */
export class ScanFetchFailed extends Schema.TaggedError<ScanFetchFailed>()(
  "@isagentready/scanner/ScanFetchFailed",
  {
    reason: FatalFetchReason,
  },
) {}

/** The calculation result of the orchestrator, before scoring. */
export interface ScanRun {
  /** The category results in scoring order, with the final surfaces applied. */
  readonly categories: ReadonlyArray<CategoryResult>;
  /** `SurfaceClassifier.classify/2` over all results. */
  readonly surfaces: Surfaces;
  readonly training_exposure: TrainingExposure | null;
  readonly waf_info: WafInfo;
  readonly methodology_version: string;
  /** The fetched page, or the empty page after a recoverable fetch failure. */
  readonly page: PageResult;
}

export interface ScanOptions {
  /** The scan id for progress events. No events without it. */
  readonly scanId?: string;
  readonly methodologyVersion: string;
  /** What the scan measures. Default: `site`. */
  readonly target?: ScanTarget;
  /** `reachability_probe`. Default: `Fetcher.tcpReachable`. */
  readonly reachabilityProbe?: (url: string) => Effect.Effect<boolean>;
  /** The scored checkers. Default: the registry. Tests replace them. */
  readonly checkers?: ReadonlyArray<Checker>;
  readonly trainingExposure?: typeof trainingExposureChecker;
  /** The wait before the second homepage fetch of the gate rule. Default: 2 seconds. */
  readonly homepageRetryDelayMillis?: number;
}

/**
 * `Scanner.max_duration_ms/0`: the page fetch, each scored checker and the
 * training checker. The agent protocols checker of `2027-01` can take longer
 * than the other checkers (`checkerTimeoutOf`), so the bound adds the difference.
 *
 * For a page target the bound is the time of the steps that send requests: the
 * two page fetches of the gate rule with the default wait, the discovery
 * checker, the scripts of the agent protocols checker, and the training
 * checker. The other checkers of a page target only read the page.
 */
export const maxDurationMillis = (
  fetcher: FetcherShape,
  checkerCount = defaultCheckers.length,
  target: ScanTarget = "site",
): number =>
  target === "page"
    ? 2 * fetcher.totalTimeoutMillis +
      homepageRetryDelayMillis +
      2 * checkerTimeoutMillis +
      pageProtocolBudgetMillis
    : fetcher.totalTimeoutMillis +
      (checkerCount + 1) * checkerTimeoutMillis +
      Math.max(0, fixedProtocolCheckerTimeoutMillis - checkerTimeoutMillis);

/**
 * The limit of one checker. Under `protocolBudgets: "fixed"` the agent
 * protocols checker gets the time of its three fixed stage budgets.
 */
const checkerTimeoutOf = (category: CategoryId, rules: CheckerRules): number => {
  switch (rules.protocolBudgets) {
    case "time_left":
      return checkerTimeoutMillis;
    case "fixed":
      return category === "agent_protocols"
        ? fixedProtocolCheckerTimeoutMillis
        : checkerTimeoutMillis;
    default: {
      const exhaustive: never = rules.protocolBudgets;
      return exhaustive;
    }
  }
};

const publish = (
  scanId: string | undefined,
  checker: string | null,
  message: string,
  percent: number | null,
) =>
  scanId === undefined
    ? Effect.void
    : Effect.flatMap(Effect.service(ScanProgress), (progress) =>
        progress.publish({ scan_id: scanId, checker, message, percent }),
      );

/**
 * The scanned URL for a log line: the scheme, the host and the path. The
 * query, the fragment and the user info can hold a token or an e-mail
 * address, and Workers Logs store each log line.
 */
const logUrl = (url: string): string => {
  const parsed = URL.parse(url);
  return parsed === null ? "invalid URL" : `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
};

/**
 * The scanned target for a log line. A person gives the path of a page scan,
 * and it can hold a token. The line of a page scan thus holds the scan id and
 * the domain, not the path.
 */
const logTarget = (
  url: string,
  options: Pick<ScanOptions, "scanId" | "target">,
): Readonly<Record<string, string>> =>
  options.target === "page"
    ? {
        domain: URL.parse(url)?.hostname ?? "invalid URL",
        ...(options.scanId === undefined ? {} : { scanId: options.scanId }),
      }
    : { url: logUrl(url) };

/** `fatal_fetch_error?/1`. */
const fatalReason = (error: FetchError): FatalFetchReason | undefined => {
  if (error._tag === "@isagentready/scanner/TransportError") {
    return error.reason === "timeout" ||
      error.reason === "nxdomain" ||
      error.reason === "econnrefused"
      ? error.reason
      : undefined;
  }
  return error._tag === "@isagentready/scanner/RequestRefused" && error.reason === "invalid_url"
    ? "invalid_url"
    : undefined;
};

/**
 * `error_result/2`: the result of a checker that timed out or crashed.
 * `max_score: 1` on the checkpoint keeps the category visible.
 */
export const errorResult = (category: CategoryId, message: string): CategoryResult => ({
  category,
  score: 0,
  max_score: 100,
  checkpoints: [
    {
      id: `${categoryPrefixes[category]}.error`,
      name: "Checker error",
      status: "fail",
      score: 0,
      max_score: 1,
      details: message,
      recommendation: "This checker could not complete. Try scanning again later.",
    },
  ],
  weight: categoryWeights[category],
});

const integerBinding = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) ? value : undefined;

const isSuccessStatus = (status: number | undefined): boolean =>
  status !== undefined && status >= 200 && status <= 299;

/** A passed or partial checkpoint 4.19 with a 2xx response on the origin of the page. */
const isVerifiedApiCheckpoint = (candidate: Checkpoint, baseUrl: string): boolean => {
  const bindings = candidate.details_bindings ?? {};
  const url = bindings["url"];
  return (
    candidate.id === "4.19" &&
    (candidate.status === "pass" || candidate.status === "partial") &&
    isSuccessStatus(integerBinding(bindings["response_status"])) &&
    typeof url === "string" &&
    sameOrigin(baseUrl, url)
  );
};

/**
 * `verified_api_endpoint/2`: the URL of a passed or partial checkpoint 4.19
 * with a 2xx response on the origin of the page.
 */
export const verifiedApiEndpoint = (
  completed: ReadonlyArray<CategoryResult>,
  baseUrl: string,
): string | null => {
  const protocols = Arr.findFirst(completed, (category) => category.category === "agent_protocols");
  const checkpoint = Option.flatMap(protocols, (category) =>
    Arr.findFirst(category.checkpoints, (candidate) => isVerifiedApiCheckpoint(candidate, baseUrl)),
  );
  const url = Option.getOrUndefined(checkpoint)?.details_bindings?.["url"];
  return typeof url === "string" ? url : null;
};

/**
 * A short crash reason for the checkpoint details: the tag or the class name
 * of the defect, without a message or a stack trace. The log keeps the full cause.
 */
const crashReason = (cause: Cause.Cause<unknown>): string => {
  const defect: unknown = Cause.squash(cause);
  if (typeof defect === "object" && defect !== null) {
    return "_tag" in defect && typeof defect._tag === "string"
      ? defect._tag
      : defect.constructor.name;
  }
  return typeof defect;
};

type Isolated<A> =
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "Timeout" }
  | { readonly _tag: "Crash"; readonly reason: string };

/** `run_isolated/2`: the budget is `Effect.timeout`. A defect or a timeout is a value. */
const runIsolated = <A, R>(
  effect: Effect.Effect<A, never, R>,
  timeoutMillis: number = checkerTimeoutMillis,
): Effect.Effect<Isolated<A>, never, R> =>
  effect.pipe(
    Effect.timeout(timeoutMillis),
    Effect.exit,
    Effect.map((exit): Isolated<A> => {
      if (Exit.isSuccess(exit)) {
        return { _tag: "Ok", value: exit.value };
      }
      const timedOut = Exit.findErrorOption(exit);
      if (timedOut._tag === "Some") {
        return { _tag: "Timeout" };
      }
      // Only the tag or the class of the defect: its message can hold a URL with a token.
      return { _tag: "Crash", reason: crashReason(exit.cause) };
    }),
  );

const executionOrder = (checkers: ReadonlyArray<Checker>): ReadonlyArray<Checker> => {
  // Discovery runs after the other scored checkers, so conditional API Link
  // discovery can use the surface evidence of the other categories.
  const [first, ...rest] = checkers;
  return first === undefined ? [] : [...rest, first];
};

const categoryOrder = (category: CategoryId): number => categoryIds.indexOf(category);

/** The input of one checker, filled as the Elixir scanner fills its options. */
const checkerInput = (
  checker: Checker,
  url: string,
  page: PageResult,
  completed: ReadonlyArray<CategoryResult>,
  rules: CheckerRules,
  target: ScanTarget,
  failure: PageFailure | undefined,
): CheckerInput => ({
  url: checker.category === "agent_protocols" ? page.final_url : url,
  requestedUrl: url,
  finalUrl: page.final_url,
  html: page.body,
  headers: page.headers,
  pageStatus: page.status,
  ...(failure === undefined ? {} : { pageFailure: failure }),
  surfaces: surfaceClassifier.classify(page.body, completed, rules.surfaces),
  apiEndpoint:
    checker.category === "security" ? verifiedApiEndpoint(completed, page.final_url) : null,
  fetchResult: {
    final_url: page.final_url,
    original_url: url,
    redirect_chain: [],
    ssl_valid: Str.startsWith(page.final_url, "https://"),
  },
  completed,
  rules,
  target,
});

/**
 * The category result with each site value within the limits of
 * `site-values.ts`. Each checker cuts the values that it knows. This step
 * gives every checker the same bound on the size of its result.
 */
const limitCategory = (result: CategoryResult): CategoryResult => ({
  ...result,
  checkpoints: Arr.map(result.checkpoints, limitCheckpoint),
});

/**
 * The category result without the checkpoints that the version retires. A
 * checker can still compute a retired checkpoint that another one reads.
 */
const withoutRetired = (result: CategoryResult, rules: CheckerRules): CategoryResult => {
  if (rules.retired.length === 0) {
    return result;
  }
  const checkpoints = Arr.filter(
    result.checkpoints,
    (checkpoint) => !Arr.contains(rules.retired, checkpoint.id),
  );
  return { ...result, ...checkpointTotals(checkpoints), checkpoints };
};

/** The category result of one isolated checker run, with its log entry and progress event. */
const checkerOutcome = (
  checker: Checker,
  outcome: Isolated<CategoryResult>,
  target: Readonly<Record<string, string>>,
  timeoutMillis: number,
  progress: (message: string) => Effect.Effect<void>,
): Effect.Effect<CategoryResult> => {
  const label = categoryLabels[checker.category];
  switch (outcome._tag) {
    case "Ok":
      return Effect.as(progress(`${label} complete`), limitCategory(outcome.value));
    case "Timeout":
      return Effect.logWarning("Checker timed out").pipe(
        Effect.annotateLogs({
          category: checker.category,
          ...target,
          timeout_ms: timeoutMillis,
        }),
        Effect.andThen(progress(`${label} timed out`)),
        Effect.as(errorResult(checker.category, `Checker timed out after ${timeoutMillis}ms`)),
      );
    case "Crash":
      return Effect.logError("Checker crashed").pipe(
        Effect.annotateLogs({
          category: checker.category,
          ...target,
          reason: outcome.reason,
        }),
        Effect.andThen(progress(`${label} failed`)),
        Effect.as(errorResult(checker.category, `Checker crashed: ${outcome.reason}`)),
      );
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** The informational training exposure checker. A timeout or crash gives `null`. */
const runTrainingExposure = (
  url: string,
  page: PageResult,
  options: ScanOptions,
  rules: CheckerRules,
  withCache: <A>(effect: Effect.Effect<A, never, Fetcher>) => Effect.Effect<A>,
): Effect.Effect<TrainingExposure | null> =>
  Effect.gen(function* () {
    yield* publish(options.scanId, "training_exposure", "Checking AI Training Exposure...", 95);
    const training = options.trainingExposure ?? trainingExposureChecker;
    const exposure = yield* runIsolated(
      withCache(
        Effect.suspend(() =>
          training.check({
            url,
            finalUrl: page.final_url,
            html: page.body,
            headers: page.headers,
            includeCommonCrawl: false,
            rules,
            target: options.target ?? "site",
          }),
        ),
      ),
    );
    if (exposure._tag === "Ok") {
      yield* publish(options.scanId, "training_exposure", "AI Training Exposure complete", 98);
      const checks = Arr.filter(
        exposure.value.checks,
        (check) => !Arr.contains(rules.retired, check.id),
      );
      return { ...exposure.value, checks: Arr.map(checks, limitCheckpoint) };
    }
    yield* Effect.logWarning("Training exposure checker timed out").pipe(
      Effect.annotateLogs(logTarget(url, options)),
    );
    yield* publish(options.scanId, "training_exposure", "AI Training Exposure timed out", 98);
    return null;
  });

/**
 * The checker rules of a version. `scan` and the runner validate the version
 * before they start, so an unknown version here is a defect of the caller.
 * It gets the rules of the Elixir versions.
 */
const checkerRulesOf = (version: string): CheckerRules =>
  methodologyRegistry.rules(version)?.checker ?? elixirCheckerRules(version);

const runCheckers = (
  url: string,
  page: PageResult,
  waf: WafInfo,
  fetcher: FetcherShape,
  options: ScanOptions,
  failure?: PageFailure,
): Effect.Effect<ScanRun> =>
  Effect.gen(function* () {
    const scanId = options.scanId;
    const checkers = options.checkers ?? defaultCheckers;
    const rules = checkerRulesOf(options.methodologyVersion);
    const target = options.target ?? "site";
    const cached = makeCachedFetcher(fetcher, yield* makeFetchCache);
    const withCache = <A>(effect: Effect.Effect<A, never, Fetcher>): Effect.Effect<A> =>
      Effect.provideService(effect, Fetcher, cached);

    yield* publish(scanId, null, `Running ${checkers.length} checkers...`, 5);

    let completed: ReadonlyArray<CategoryResult> = [];
    for (const [index, checker] of executionOrder(checkers).entries()) {
      const percentDone = round(10 + ((index + 1) / checkers.length) * 80);
      const timeoutMillis = checkerTimeoutOf(checker.category, rules);
      const outcome = yield* runIsolated(
        Effect.andThen(
          publish(
            scanId,
            checker.category,
            `Checking ${categoryLabels[checker.category]}...`,
            null,
          ),
          // A checker can throw before it returns an Effect. The suspend makes that a defect of this run.
          withCache(
            Effect.suspend(() =>
              checker.check(checkerInput(checker, url, page, completed, rules, target, failure)),
            ),
          ),
        ),
        timeoutMillis,
      );
      const result = withoutRetired(
        yield* checkerOutcome(checker, outcome, logTarget(url, options), timeoutMillis, (message) =>
          publish(scanId, checker.category, message, percentDone),
        ),
        rules,
      );
      completed = [result, ...completed];
    }

    const sorted = [...completed].sort(
      (left, right) => categoryOrder(left.category) - categoryOrder(right.category),
    );
    const surfaces = surfaceClassifier.classify(page.body, sorted, rules.surfaces);
    const trainingExposure = yield* runTrainingExposure(url, page, options, rules, withCache);
    yield* publish(scanId, null, "Scan complete", 100);

    return {
      categories: Arr.map(sorted, (result) => applyFinalSurfaces(result, surfaces, rules)),
      surfaces,
      training_exposure: trainingExposure,
      waf_info: waf,
      methodology_version: options.methodologyVersion,
      page,
    };
  });

/** The wait before the second homepage fetch of the gate rule. */
export const homepageRetryDelayMillis = 2_000;

/**
 * The homepage fetch would fail the gate: a recoverable error, an error
 * status, a bot challenge, or a page of another site that sends visitors back.
 */
const failsGate = (url: string, fetched: Result.Result<PageResult, FetchError>): boolean =>
  Result.isFailure(fetched)
    ? fatalReason(fetched.failure) === undefined
    : fetched.success.status >= 400 ||
      detectWaf(fetched.success).detected ||
      interstitialHost(url, fetched.success.final_url) !== undefined;

/** Whether the fetch gave a page that passes the gate. */
const passesGate = (url: string, fetched: Result.Result<PageResult, FetchError>): boolean =>
  Result.isSuccess(fetched) && !failsGate(url, fetched);

/**
 * The homepage fetch. Under the gate rule (`botAccess: "gate"`) a fetch that
 * would fail the gate runs one more time after a short wait, so one WAF
 * hiccup does not make the scan not measurable. The first answer stays unless
 * the second one passes the gate.
 */
const fetchHomepage = (
  fetcher: FetcherShape,
  url: string,
  rule: CheckerRules["botAccess"],
  delayMillis: number,
): Effect.Effect<Result.Result<PageResult, FetchError>> => {
  const once = Effect.result(fetcher.fetchPage(url));
  switch (rule) {
    case "elixir":
      return once;
    case "gate":
      // The second fetch replaces the first only when it passes the gate, so
      // a failed retry never changes the reason of the first answer. A fatal
      // error of the retry does not end a scan that has a first answer.
      return Effect.filterOrElse(
        once,
        (first) => !failsGate(url, first),
        (first) =>
          Effect.map(Effect.andThen(Effect.sleep(delayMillis), once), (second) =>
            passesGate(url, second) ? second : first,
          ),
      );
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/**
 * `Scanner.scan/2` without scoring. A fatal page fetch error (timeout, DNS
 * failure, refused connection, invalid URL) fails with `ScanFetchFailed`. A
 * recoverable error runs the checkers on an empty page, so endpoint checks
 * still give results, with shorter timeouts and no retries.
 */
export const runScan = (
  url: string,
  options: ScanOptions,
): Effect.Effect<ScanRun, ScanFetchFailed, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Effect.service(Fetcher);
    yield* publish(options.scanId, null, "Fetching page...", 0);
    const fetched = yield* fetchHomepage(
      fetcher,
      url,
      checkerRulesOf(options.methodologyVersion).botAccess,
      options.homepageRetryDelayMillis ?? homepageRetryDelayMillis,
    );
    if (fetched._tag === "Success") {
      return yield* runCheckers(url, fetched.success, detectWaf(fetched.success), fetcher, options);
    }
    const error = fetched.failure;
    const fatal = fatalReason(error);
    if (fatal !== undefined) {
      const probe = options.reachabilityProbe ?? fetcher.tcpReachable;
      const reason: FatalFetchReason =
        fatal === "timeout" && (yield* probe(url)) ? "blocked_access" : fatal;
      yield* Effect.logWarning("Page fetch failed with fatal error, aborting scan").pipe(
        Effect.annotateLogs({ ...logTarget(url, options), reason }),
      );
      return yield* new ScanFetchFailed({ reason });
    }
    yield* Effect.logWarning("Page fetch failed, running checkers with empty page").pipe(
      Effect.annotateLogs({ ...logTarget(url, options), reason: error._tag }),
    );
    yield* publish(options.scanId, null, "Page blocked, checking endpoints...", 5);
    const emptyPage: PageResult = { body: "", headers: {}, status: 0, final_url: url };
    // The site likely blocks automated access, so retries only waste time.
    return yield* runCheckers(
      url,
      emptyPage,
      wafFromFetchError(error),
      fetcher,
      options,
      pageFailure(error),
    ).pipe(
      Effect.provideService(FetcherConfigOverride, { maxRetries: 0, receiveTimeoutMillis: 5_000 }),
    );
  });

/** The result of `Scanner.scan/2`: the scored scan. */
export interface ScanResult extends MethodologyScore {
  /** The profiles of an Elixir version, or of a version of the 2027 generation. */
  readonly profiles: ProfileScores | HeadlineScore["profiles"];
  readonly methodology_version: string;
  readonly surface_classification: { readonly surfaces: Surfaces };
  readonly training_exposure: TrainingExposure | null;
  readonly waf_info: WafInfo;
  readonly industry: string | null;
}

/**
 * Scores a `ScanRun` as `Scanner.scan/2` does: the stable-core score under the
 * methodology of the run, the readiness profiles, and the industry of the
 * page. A profile that depends on a failed or missing category is unavailable.
 * An unknown checkpoint status fails, where Elixir raises.
 */
export const scoreRun = (run: ScanRun, url: string): Result.Result<ScanResult, ProfileScoreError> =>
  Result.flatMap(
    scoreScanWithMethodology(run.categories, {
      methodologyVersion: run.methodology_version,
      surfaces: run.surfaces,
    }),
    (scored): Result.Result<ScanResult, ProfileScoreError> => {
      const common = {
        methodology_version: run.methodology_version,
        surface_classification: { surfaces: run.surfaces },
        training_exposure: run.training_exposure,
        waf_info: run.waf_info,
        industry: classifyWebsite(run.page.body, url),
      };
      if (scored.headline !== undefined) {
        return Result.succeed({ ...scored, ...common, profiles: scored.headline.profiles });
      }
      const stableCore = scored.score_components.stable_core;
      const profiles = profileScores(scored.categories, {
        methodologyVersion: run.methodology_version,
        unavailableCategories: [...stableCore.failed_categories, ...stableCore.missing_categories],
      });
      return Result.map(profiles, (scores) => ({ ...scored, ...common, profiles: scores }));
    },
  );

/** The profiles of an Elixir version (four profiles with their totals). */
export const isElixirProfiles = (profiles: ScanResult["profiles"]): profiles is ProfileScores =>
  "agentic_commerce" in profiles;

/**
 * The options of `scan` and `scanPage`. The methodology defaults to the
 * current version. There is no target: `scan` always scans a site, because
 * `scoreRun` needs each checkpoint of the version, and `scanPage` a page.
 */
export interface ScanWithScoreOptions extends Omit<ScanOptions, "methodologyVersion" | "target"> {
  readonly methodologyVersion?: string;
}

/**
 * `Scanner.scan/2`: rejects an unsupported methodology before it fetches the
 * page, runs the checkers (`runScan`) and scores the result (`scoreRun`).
 */
export const scan = (
  url: string,
  options: ScanWithScoreOptions = {},
): Effect.Effect<ScanResult, ScanFetchFailed | ProfileScoreError, Fetcher> =>
  Effect.gen(function* () {
    const version = yield* Effect.fromResult(
      methodologyRegistry.validate(options.methodologyVersion ?? currentMethodologyVersion),
    );
    const run = yield* runScan(url, {
      ...options,
      methodologyVersion: version,
      // The type omits the target, but a value of a wider type can still hold one.
      target: "site",
    });
    return yield* Effect.fromResult(scoreRun(run, url));
  });

/** The result of a page scan: the page score, the evidence and the final URL. */
export interface PageScanResult {
  readonly target: "page";
  readonly url: string;
  readonly final_url: string;
  readonly methodology_version: string;
  readonly score: PageScore;
  readonly categories: ReadonlyArray<CategoryResult>;
  readonly training_exposure: TrainingExposure | null;
  readonly waf_info: WafInfo;
}

/**
 * Scans one page and scores it: the page counterpart of `scan`. It rejects a
 * version without a page score before it fetches the page. The local tools call
 * this function. The scan runner calls `runScan` and scores the run itself.
 */
export const scanPage = (
  url: string,
  options: ScanWithScoreOptions = {},
): Effect.Effect<PageScanResult, ScanFetchFailed | PageScoreUnsupported, Fetcher> =>
  Effect.gen(function* () {
    const version = yield* Effect.fromResult(
      validatePageVersion(options.methodologyVersion ?? currentMethodologyVersion),
    );
    const run = yield* runScan(url, { ...options, methodologyVersion: version, target: "page" });
    const score = yield* Effect.fromResult(
      scorePageWithMethodology(run.categories, {
        methodologyVersion: version,
        surfaces: run.surfaces,
      }),
    );
    return {
      target: "page",
      url,
      final_url: run.page.final_url,
      methodology_version: version,
      score,
      categories: run.categories,
      training_exposure: run.training_exposure,
      waf_info: run.waf_info,
    };
  });
