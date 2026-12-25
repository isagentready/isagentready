/**
 * The checker rules of a methodology version.
 *
 * A methodology version can change the rule of a checkpoint, not only its
 * points. A stored scan keeps its version for ever, and the scanner must give
 * the same result for that version on the same input. So a checker never
 * reads the version string. It reads one named variant per rule from
 * `CheckerRules`. A version that changes a rule adds a variant to the union
 * of that rule and sets it in its record. The checker then handles the new
 * variant in a `switch` that ends with a `never` check, so the compiler finds
 * each place that must change.
 *
 * The scanner gives each checker the record of the scan version in
 * `CheckerInput.rules`.
 */
import { type Checkpoint, timeoutCheckpoint } from "./checkpoint.ts";
import type { FetchError } from "./fetch-errors.ts";
import type { SitemapReading } from "./sitemap-reading.ts";

/** The checker rules of one methodology version. */
export interface CheckerRules {
  /** The methodology version of the rules. */
  readonly version: string;
  /** The checkpoint ids that the scanner does not emit under the version. */
  readonly retired: ReadonlyArray<string>;
  /**
   * A probe that runs past its deadline: a fail with its full maximum
   * (`check_timed_out`), or a skip with `not_measured_timeout`.
   */
  readonly probeTimeout: "fail" | "not_measured";
  /**
   * 1.8 and the page fetch: `elixir` passes a page that the scanner did not
   * receive (status 0); `gate` fails it with `page_unreachable`, fails a page
   * of another site that sends visitors back with `homepage_interstitial`, and
   * fetches the homepage one more time before it concludes a fail.
   */
  readonly botAccess: "elixir" | "gate";
  /** 1.1: `elixir`, or the status rules of RFC 9309. */
  readonly robotsTxt: "elixir" | "rfc9309";
  /** 1.2: any path restriction is partial, or only a restriction of a linked path. */
  readonly crawlerPaths: "any_restriction" | "linked_paths";
  /**
   * The evidence of 1.2: the agent classes only, or also the robots.txt
   * groups that the AI crawlers follow, with their rules (bounded).
   */
  readonly robotsEvidence: "agent_classes" | "policy_groups";
  /**
   * The origin of the robots.txt of 1.1, 1.2 and the usage preferences, of the
   * file probes and of the missing-path probes: the requested URL, or the final homepage URL.
   */
  readonly discoveryOrigin: "requested" | "homepage";
  /**
   * 1.3: `elixir` reports the last invalid candidate. `protocol` reports the
   * best candidate, ignores a web page at a guessed path, and reads gzip files
   * and URLs with characters outside ASCII.
   */
  readonly sitemap: SitemapReading;
  /**
   * 1.13: one probe, or one more probe when the first cannot run. With
   * `retry`, a bot challenge with a 2xx status is no soft 404.
   */
  readonly soft404: "single" | "retry";
  /**
   * 2.3 and 2.8: the surface of the page from the HTML first, or from the
   * JSON-LD entity first, with the subtypes of schema.org.
   */
  readonly pageSurface: "html_first" | "schema_first";
  /**
   * 2.7: `exact` compares the plain text and counts every question heading.
   * `items` ignores quote styles and invisible characters, and lets the
   * schema leave out the section titles above the FAQ items.
   */
  readonly faqMatch: "exact" | "items";
  /**
   * 2.7: the texts of the FAQ schema can stand anywhere in the visible FAQ,
   * or each answer must stand below its own question, in complete words.
   */
  readonly faqAnswers: "anywhere" | "own_question";
  /**
   * How 1.5, 2.3, 2.4, 2.6, 2.7, 2.8 and the site identity read the robots
   * directives and the JSON-LD of the page: `patterns` on the source text as the Elixir checker,
   * or `document`: the elements of the parsed page, with the rules of the
   * robots specification of Google and of JSON-LD 1.1.
   */
  readonly pageMetadata: "patterns" | "document";
  /** 2.1 and 2.2, or the merged site identity checkpoint. */
  readonly siteIdentity: "split" | "merged";
  /** 2.9: the deadline of the category, or a deadline of its own for each page fetch. */
  readonly trustPages: "shared_deadline" | "own_deadline";
  /**
   * How 3.5, 3.6, 3.10, 3.12, 3.13, 3.14, 3.15 and the main region read the
   * page: with the patterns of the Elixir checker on the source text, or as a
   * browser reads the parsed document.
   */
  readonly semanticsReading: "patterns" | "document";
  /** 3.3 and 3.4, or the merged semantic structure checkpoint. */
  readonly semanticStructure: "split" | "merged";
  /**
   * The budgets of the agent protocol stages: the time that the category has
   * left, or a fixed budget per stage that does not depend on another stage.
   */
  readonly protocolBudgets: "time_left" | "fixed";
  /** The surfaces: from a passed checkpoint, or from an advertisement. */
  readonly surfaces: "passed_evidence" | "advertised";
  /**
   * 4.5: the fixed paths only, or also an API description that the API catalog
   * names. A catalog link to another kind of document is then no REST API.
   */
  readonly openApiDiscovery: "fixed_paths" | "api_catalog";
  /**
   * 4.22: the prefix of all documented paths, or of the API paths only. A web
   * file such as `/llms.txt` is no API path.
   */
  readonly errorProbeBase: "any_path" | "api_paths";
  /** 4.1 and 5.10: `execute` as a property only, or also as a method of the tool object. */
  readonly webMcpExecute: "property" | "property_or_method";
  /** 4.5 for an OpenAPI document without operations. */
  readonly openApiWithoutOperations: "pass" | "partial";
  /** 4.4, 4.18, 4.20 and 4.21 share the catalog and server card in this mode. */
  readonly mcpDiscovery: "legacy" | "catalog";
  readonly ap2Extension: "legacy" | "capabilities";
  readonly webMcpLabels: "legacy" | "explainer";
  /**
   * 4.1 script URLs: the Elixir `src` pattern joined to the origin, or the
   * `script[src]` elements of the parsed page, resolved against its base URL.
   */
  readonly scriptUrls: "elixir" | "document";
  /** 4.18: the auth part accepts any string, or a known scheme only. */
  readonly mcpCardAuth: "any_string" | "known_scheme";
  /** 4.29 without a task surface: partial with 0 points, or skip. */
  readonly taskAccessWithoutSurface: "partial" | "skip";
  /** 4.9 and 5.11 apply to every page with forms, or only to a page with WebMCP signals. */
  readonly webMcpScope: "every_form" | "webmcp_signal";
  /** 5.12, 5.13 and 5.14, or the merged agent auth metadata checkpoint. */
  readonly authMetadata: "split" | "merged";
  /**
   * The evidence texts of 1.1, 1.3, 1.13, 2.9, 3.15, 4.20 and 4.22: with the internal term of a
   * cause, as Elixir prints it, or in words that a site owner can act on.
   */
  readonly evidenceTexts: "elixir" | "plain";
  /** The training exposure checks, or the AI usage preferences (te.6 and te.7). */
  readonly usagePreferences: "training_exposure" | "usage_preferences";
}

/** The rules of the Elixir versions `2026-08-24` to `2026-10-30`. */
export const elixirCheckerRules = (version: string): CheckerRules => ({
  version,
  retired: [],
  probeTimeout: "fail",
  botAccess: "elixir",
  robotsTxt: "elixir",
  crawlerPaths: "any_restriction",
  robotsEvidence: "agent_classes",
  discoveryOrigin: "requested",
  sitemap: "elixir",
  soft404: "single",
  pageSurface: "html_first",
  faqMatch: "exact",
  faqAnswers: "anywhere",
  pageMetadata: "patterns",
  siteIdentity: "split",
  trustPages: "shared_deadline",
  semanticsReading: "patterns",
  semanticStructure: "split",
  protocolBudgets: "time_left",
  surfaces: "passed_evidence",
  openApiDiscovery: "fixed_paths",
  errorProbeBase: "any_path",
  webMcpExecute: "property",
  openApiWithoutOperations: "pass",
  mcpDiscovery: "legacy",
  ap2Extension: "legacy",
  webMcpLabels: "legacy",
  scriptUrls: "elixir",
  mcpCardAuth: "any_string",
  taskAccessWithoutSurface: "partial",
  webMcpScope: "every_form",
  authMetadata: "split",
  evidenceTexts: "elixir",
  usagePreferences: "training_exposure",
});

/** The reason code of a probe that ran past its deadline under `probeTimeout: "not_measured"`. */
export const notMeasuredTimeout = "not_measured_timeout";

/** The reason code of a probe that got a transient or unstable answer under `probeTimeout: "not_measured"`. */
export const notMeasuredUnstable = "not_measured_unstable_response";

/** True for an HTTP status that indicates a transient failure (408, 429, or 5xx). */
export const isTransient = (status: number): boolean =>
  status === 408 || status === 429 || (Number.isInteger(status) && status >= 500 && status <= 599);

/** A probe fault that makes a checkpoint not measured instead of a site judgment. */
export type ProbeFault = "timeout" | "unstable";

/** A probe result with either an HTTP status or a fetch error. */
export type ProbeOutcome =
  | { readonly ok: true; readonly value: { readonly status: number } }
  | { readonly ok: false; readonly error: FetchError };

const unstableTransportReasons: ReadonlySet<string> = new Set([
  "closed",
  "econnreset",
  "econnaborted",
  "epipe",
  "enotconn",
  "transport_error",
]);

const transportFault = (reason: string): ProbeFault | undefined =>
  reason === "timeout" || reason === "etimedout"
    ? "timeout"
    : unstableTransportReasons.has(reason)
      ? "unstable"
      : undefined;

const fetchErrorFault = (error: FetchError): ProbeFault | undefined => {
  if (error._tag === "@isagentready/scanner/TransportError") {
    return transportFault(error.reason);
  }
  if (error._tag === "@isagentready/scanner/UnexpectedStatus") {
    return isTransient(error.status) ? "unstable" : undefined;
  }
  return undefined;
};

/** Classifies a probe outcome as a timeout fault, an unstable fault, or `undefined`. */
export const probeFaultOf = (result: ProbeOutcome): ProbeFault | undefined =>
  result.ok
    ? isTransient(result.value.status)
      ? "unstable"
      : undefined
    : fetchErrorFault(result.error);

const faultReasonCode = (fault: ProbeFault): string => {
  switch (fault) {
    case "timeout":
      return notMeasuredTimeout;
    case "unstable":
      return notMeasuredUnstable;
    default: {
      const exhaustive: never = fault;
      return exhaustive;
    }
  }
};

/**
 * Marks a checkpoint as a not-measured skip (0/0) with the fault reason code
 * under `probeTimeout: "not_measured"`. Under `"fail"`, returns it unchanged.
 */
export const notMeasuredCheckpoint = (
  rules: Pick<CheckerRules, "probeTimeout">,
  checkpoint: Checkpoint,
  fault: ProbeFault,
): Checkpoint => {
  switch (rules.probeTimeout) {
    case "fail":
      return checkpoint;
    case "not_measured":
      return {
        ...checkpoint,
        status: "skip",
        score: 0,
        max_score: 0,
        reason_code: faultReasonCode(fault),
      };
    default: {
      const exhaustive: never = rules.probeTimeout;
      return exhaustive;
    }
  }
};

/** The result of a probe that ran past its deadline, under the rules of a version. */
export const probeTimeoutCheckpoint = (
  rules: CheckerRules,
  id: string,
  maxScore: number,
): Checkpoint => {
  switch (rules.probeTimeout) {
    case "fail":
      return timeoutCheckpoint(id, maxScore);
    case "not_measured":
      return {
        ...timeoutCheckpoint(id, 0),
        status: "skip",
        reason_code: notMeasuredTimeout,
        details: "The check did not finish within its time limit, so it is not measured.",
      };
    default: {
      const exhaustive: never = rules.probeTimeout;
      return exhaustive;
    }
  }
};

/**
 * Marks the surfaces that a checkpoint advertises (`evidence.advertises`)
 * under the rule `surfaces: "advertised"`. Under another rule the
 * checkpoint stays the same, so a stored result of an older version keeps
 * its shape.
 */
export const advertise = (
  rules: CheckerRules,
  checkpoint: Checkpoint,
  surfaces: ReadonlyArray<string>,
): Checkpoint =>
  rules.surfaces === "advertised" && surfaces.length > 0
    ? { ...checkpoint, evidence: { ...checkpoint.evidence, advertises: [...surfaces] } }
    : checkpoint;
