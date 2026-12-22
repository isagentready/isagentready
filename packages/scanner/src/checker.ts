/**
 * The checker interface (`Checkers.Behaviour`) and the hooks that the
 * orchestrator calls between checkers.
 *
 * Each Elixir checker receives `check(url, html, headers, opts)` with options
 * that depend on the category. The port gives every checker one
 * `CheckerInput` with all of them. The scanner fills each field as the Elixir
 * scanner fills the options, so a checker reads only the fields its Elixir
 * version reads. The comments name the Elixir option.
 */
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CheckerRules } from "./checker-rules.ts";
import type { CategoryId, CategoryResult, TrainingExposure } from "./checkpoint.ts";
import type { PageFailure } from "./fetch-errors.ts";
import type { Fetcher, Headers } from "./fetcher.ts";

/**
 * The classified surfaces (`SurfaceClassifier.classify/2`): `website` and the
 * optional surfaces `api`, `auth`, `mcp` and `commerce`, in that order.
 */
export type Surfaces = ReadonlyArray<string>;

/** The `fetch_result` option of the security checker. */
export interface FetchResultSummary {
  readonly final_url: string;
  readonly original_url: string;
  readonly redirect_chain: ReadonlyArray<string>;
  readonly ssl_valid: boolean;
}

/**
 * What a scan measures. `site` runs each checkpoint and takes the scanned page
 * as the home page. `page` runs only the checkpoints with the scope `page`
 * (`VersionCheckpoint.scope`) on one URL with a path.
 */
export type ScanTarget = "site" | "page";

export interface CheckerInput {
  /**
   * The first argument of `check/4`: the final URL for `agent_protocols`, the
   * requested URL for every other category.
   */
  readonly url: string;
  /** The requested URL (`fetch_result.original_url`). */
  readonly requestedUrl: string;
  /** The final URL of the page fetch (`final_url`, `page_url`, `fetch_result.final_url`). */
  readonly finalUrl: string;
  /** The page body. Empty when the page fetch failed with a recoverable error. */
  readonly html: string;
  readonly headers: Headers;
  /** The page status (`page_status`). 0 when the page fetch failed with a recoverable error. */
  readonly pageStatus: number;
  /** The cause of a recoverable page fetch failure (status 0). Absent when the fetch succeeded. */
  readonly pageFailure?: PageFailure;
  /** The surfaces from the checkers that ran before this one (`surfaces`). */
  readonly surfaces: Surfaces;
  /** The security checker gets the same-origin URL of a verified API from checkpoint 4.19 (`api_endpoint`). */
  readonly apiEndpoint: string | null;
  /** `fetch_result` of the security checker. */
  readonly fetchResult: FetchResultSummary;
  /** The results of the checkers that ran before this one, newest first, as in Elixir. */
  readonly completed: ReadonlyArray<CategoryResult>;
  /** The checker rules of the methodology version of the scan. */
  readonly rules: CheckerRules;
  /** Default: `site`. */
  readonly target?: ScanTarget;
}

/**
 * A scored checker. It reads the scan cache through the `Fetcher` service. A
 * checker does not fail: a crash is a defect, and the scanner turns a defect
 * or a timeout into an error result for the category.
 */
export interface Checker {
  readonly category: CategoryId;
  readonly check: (input: CheckerInput) => Effect.Effect<CategoryResult, never, Fetcher>;
}

export interface TrainingExposureInput {
  readonly url: string;
  /** The URL after redirects. A page target judges this URL. Default: `url`. */
  readonly finalUrl?: string;
  readonly html: string;
  readonly headers: Headers;
  /** `include_common_crawl`. The scanner passes `false`. */
  readonly includeCommonCrawl: boolean;
  /** The checker rules of the methodology version of the scan. */
  readonly rules: CheckerRules;
  /** Default: `site`. */
  readonly target?: ScanTarget;
}

/** The informational training exposure checker. */
export interface TrainingExposureChecker {
  readonly check: (input: TrainingExposureInput) => Effect.Effect<TrainingExposure, never, Fetcher>;
}

/**
 * The surface hooks of the orchestrator: `SurfaceClassifier.classify/2`
 * before each checker and after all of them.
 */
export interface SurfaceClassifier {
  readonly classify: (
    html: string,
    completed: ReadonlyArray<CategoryResult>,
    rule?: CheckerRules["surfaces"],
  ) => Surfaces;
}

/** `AgentProtocolChecker.apply_final_surfaces/2`: rechecks 4.29 with the final surfaces. */
export type FinalSurfacesHook = (
  result: CategoryResult,
  surfaces: Surfaces,
  rules?: CheckerRules,
) => CategoryResult;

/** The defect of a registry stub whose checker is not ported yet. */
export class CheckerNotPorted extends Schema.TaggedError<CheckerNotPorted>()(
  "@isagentready/scanner/CheckerNotPorted",
  { checker: Schema.String },
) {}
