/**
 * Port of `PublicReport.Contract` and `PublicReport.PracticeEvidence`: the
 * per-checkpoint agent contract of a v3 report (contract version 3.2).
 *
 * The contract fields come from the checkpoint catalog of the scanner. This
 * module copies no definition text. It selects catalog fields, fills the
 * `{domain}` and `{origin}` placeholders, counts statuses per stage and
 * summarizes the AgentReady practices without a claim of conformance.
 */
import {
  arPractices,
  arSpecVersion,
  type CheckpointCatalog,
  isKnownVersion,
} from "@isagentready/scanner/checkpoint-catalog";
import { withOwnTexts } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import type { CheckpointResult as CatalogResult } from "@isagentready/scanner/checkpoint-catalog/result";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import { methodology202701, version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { withInterstitialFix } from "./access-gate.ts";
import { fillVerify, verifyDomain } from "./routes.ts";
import {
  type Aggregate,
  type ArAssessment,
  ArMapping,
  CheckpointResult,
  EvidenceType,
  FixStep,
  type CategoryV3,
  type CheckpointStatus,
  type CheckpointV3,
  contractVersion,
  type Failure,
  type IssueV3,
  type PracticeAssessment,
  type PracticeCheck,
  type ReportV3,
  type SpecAlignment,
  type Stage,
  type StageSummary,
} from "./schema.ts";
import type { StoredScan } from "./stored-scan.ts";
import { type Fields, fieldOf, fieldsOf, isFields } from "./values.ts";

const stages: ReadonlyArray<Stage> = ["find", "read", "act"];

/** `Contract.failing_statuses/0`. */
export const failingStatuses: ReadonlyArray<string> = ["fail", "partial"];

/** `Contract.failing?/1`. */
export const isFailing = (checkpoint: { readonly status: unknown }): boolean =>
  typeof checkpoint.status === "string" && Arr.contains(failingStatuses, checkpoint.status);

/** `Contract.definition_version/1`: the label when the catalog knows it, else the current version. */
export const definitionVersion = (label: unknown): string =>
  isKnownVersion(label) ? label : methodologyVersion;

/** `Contract.spec_alignment/1`. */
export const specAlignment = (catalog: CheckpointCatalog, version: string): SpecAlignment => {
  const document = catalog.methodology(version);
  const alignment = Result.isSuccess(document)
    ? fieldsOf(fieldOf(document.success, "spec_alignment"))
    : {};
  const text = (key: string): string => {
    const value = alignment[key];
    return typeof value === "string" ? value : "";
  };
  return {
    agentready_spec: text("agentready_spec"),
    url: text("url"),
    license: text("license"),
    methodology_version: version,
    methodology_url: `/api/v2/methodology/${version}`,
    scoring_url: `/api/v2/methodology/${version}/scoring`,
    checkpoints_url: `/api/v2/checkpoints?version=${version}`,
    changelog_url: "/api/v2/methodology/changelog",
  };
};

const isStage = (value: unknown): value is Stage =>
  typeof value === "string" && Arr.some(stages, (stage) => stage === value);

/**
 * The failure of a catalog result in the contract shape. The reason code and
 * the observed values come from the stored checkpoint: a value that is not a
 * string or a map becomes the default of the catalog (`"unspecified"`, `{}`).
 */
const failureOf = (result: CatalogResult): Failure => {
  const failure = result.failure;
  if (failure === null) {
    return null;
  }
  return {
    reason_code: typeof failure.reason_code === "string" ? failure.reason_code : "unspecified",
    message: failure.message,
    observed: isFields(failure.observed) ? failure.observed : {},
    expected: result.expected ?? null,
  };
};

const decodeResult = Schema.decodeUnknownResult(CheckpointResult);
const isArMapping = Schema.is(ArMapping);
const isEvidenceType = Schema.is(EvidenceType);

/**
 * The full result of `include_contract`: the catalog result without `i18n`.
 * A result that does not fit the contract (only possible with a broken
 * catalog file) leaves the field out.
 */
const fullContract = (result: CatalogResult): CheckpointResult | undefined => {
  const { i18n: _i18n, ...rest } = result;
  const decoded = decodeResult({
    ...rest,
    failure: failureOf(result),
    aggregate: publishedAggregate(result.aggregate),
    score_impact: isFields(rest.score_impact) ? rest.score_impact : null,
    priority: typeof rest.priority === "string" ? rest.priority : null,
  });
  return Result.isSuccess(decoded) ? decoded.success : undefined;
};

/**
 * The aggregate in its published shape. The catalog adds
 * `applicable_denominator` and `applicable_fail_rate`; the contract of
 * version 3.2 has no place for them, so they stay out.
 */
const publishedAggregate = (aggregate: CatalogResult["aggregate"]): Aggregate => {
  if (aggregate === null) {
    return null;
  }
  const rate = (status: string): number => aggregate.rates[status] ?? 0;
  return {
    benchmark_version: aggregate.benchmark_version,
    denominator: aggregate.denominator,
    rates: { pass: rate("pass"), partial: rate("partial"), fail: rate("fail"), skip: rate("skip") },
    source_url: aggregate.source_url,
  };
};

/** The contract fields of one checkpoint (`contract_fields/2`). */
const contractFields = (result: CatalogResult, full: boolean): Partial<CheckpointV3> => {
  const contract = full ? fullContract(result) : undefined;
  return {
    checkpoint_id: result.id,
    legacy_id: result.legacy_id,
    ar_practice_ids: result.ar_practice_ids,
    ar_mapping: isArMapping(result.ar_mapping) ? result.ar_mapping : "none",
    stage: isStage(result.stage) ? result.stage : "find",
    strength: result.strength,
    strength_source: result.strength_source,
    ar_strengths: result.ar_strengths,
    evidence_type: isEvidenceType(result.evidence_type) ? result.evidence_type : "recommendation",
    fix: { ...result.fix, steps: Arr.map(result.fix.steps, fixStep) },
    verify: result.verify,
    failure: failureOf(result),
    aggregate: publishedAggregate(result.aggregate),
    lifecycle: result.lifecycle,
    detail_url: result.detail_url,
    methodology_version: result.methodology_version,
    ...(contract === undefined ? {} : { contract }),
  };
};

const isLanguage = Schema.is(FixStep.fields.language);

const fixStep = (step: CatalogResult["fix"]["steps"][number]): FixStep => ({
  ...step,
  language: isLanguage(step.language) ? step.language : null,
});

/** The stored checkpoints by category and legacy id (`source_checkpoints/1`); the last duplicate wins. */
const sourceCheckpoints = (scan: StoredScan): ReadonlyMap<string, Fields> =>
  new Map<string, Fields>(
    Arr.flatMap(scan.categories, (category) =>
      Arr.map(category.checkpoints, (checkpoint) => [
        sourceKey(category.category, checkpoint.checkpoint_id),
        checkpoint,
      ]),
    ),
  );

const sourceKey = (category: string, id: string): string => `${category}\u0000${id}`;

const rules202701 = new Map(Arr.map(version202701.checkpoints, (rule) => [rule.id, rule] as const));

/**
 * The definitions of contract 3.2 come from an older methodology. A scan
 * under `2027-01` gets the fix and verify texts of its own rules.
 */
const ownTexts = (result: CatalogResult, version: unknown): CatalogResult => {
  const rule = version === methodology202701 ? rules202701.get(result.legacy_id) : undefined;
  return rule === undefined ? result : withOwnTexts(result, rule);
};

interface EnrichContext {
  readonly catalog: CheckpointCatalog;
  readonly version: string;
  /** The methodology of the scan. */
  readonly scanVersion: unknown;
  readonly domain: string | null;
  readonly sources: ReadonlyMap<string, Fields>;
  readonly full: boolean;
}

/** `enrich_checkpoint/3`. A diagnostic or unknown id keeps its checkpoint unchanged. */
const enrichCheckpoint = (
  checkpoint: CheckpointV3,
  categoryId: string,
  context: EnrichContext,
): CheckpointV3 => {
  const source = context.sources.get(sourceKey(categoryId, checkpoint.id)) ?? {};
  const outcome = {
    checkpoint_id: checkpoint.id,
    status: checkpoint.status,
    score: checkpoint.score,
    max_score: checkpoint.max_score,
    details: checkpoint.details,
    reason_code: fieldOf(source, "reason_code"),
    observed: fieldOf(source, "observed"),
  };
  const found = context.catalog.result(outcome, context.version);
  if (found === null) {
    return checkpoint;
  }
  const result = withInterstitialFix(
    ownTexts(found, context.scanVersion),
    outcome.reason_code,
    checkpoint.recommendation,
  );
  const filled: CatalogResult = {
    ...result,
    // The catalog does not know the detected surfaces. The report does.
    ...(context.scanVersion === methodology202701 ? { applicable: checkpoint.applicable } : {}),
    verify: fillVerify(result.verify, context.domain),
  };
  return { ...checkpoint, ...contractFields(filled, context.full) };
};

/** `checkpoint_contracts/1`: the issue fields of each enriched checkpoint. */
const checkpointContracts = (
  categories: ReadonlyArray<CategoryV3>,
): ReadonlyMap<string, Partial<IssueV3>> =>
  new Map(
    Arr.flatMap(categories, (category) =>
      Arr.flatMap(category.checkpoints, (checkpoint) => {
        if (checkpoint.checkpoint_id === undefined) {
          return [];
        }
        const fields: Partial<IssueV3> = {
          checkpoint_id: checkpoint.checkpoint_id,
          ...(checkpoint.ar_practice_ids === undefined
            ? {}
            : { ar_practice_ids: checkpoint.ar_practice_ids }),
          ...(checkpoint.stage === undefined ? {} : { stage: checkpoint.stage }),
          ...(checkpoint.strength === undefined ? {} : { strength: checkpoint.strength }),
          ...(checkpoint.strength_source === undefined
            ? {}
            : { strength_source: checkpoint.strength_source }),
          ...(checkpoint.ar_strengths === undefined
            ? {}
            : { ar_strengths: checkpoint.ar_strengths }),
          ...(checkpoint.fix === undefined ? {} : { fix: checkpoint.fix }),
          ...(checkpoint.verify === undefined ? {} : { verify: checkpoint.verify }),
        };
        return [[sourceKey(category.id, checkpoint.id), fields] as const];
      }),
    ),
  );

/** `stage_summary/1`: a checkpoint that does not apply counts as skip. */
const stageSummary = (categories: ReadonlyArray<CategoryV3>): StageSummary => {
  const counts = new Map<string, number>();
  for (const category of categories) {
    for (const checkpoint of category.checkpoints) {
      const stage = checkpoint.stage;
      if (stage === undefined) {
        continue;
      }
      const status = checkpoint.applicable === false ? "skip" : checkpoint.status;
      const key = `${stage}:${status}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const row = (stage: Stage) => ({
    pass: counts.get(`${stage}:pass`) ?? 0,
    partial: counts.get(`${stage}:partial`) ?? 0,
    fail: counts.get(`${stage}:fail`) ?? 0,
    skip: counts.get(`${stage}:skip`) ?? 0,
  });
  return { find: row("find"), read: row("read"), act: row("act") };
};

const interpretation =
  "Checkpoint outcomes describe technical observations only. Missing optional surfaces do not establish an informational product. Find, then Read, then Act require reachable pages, expected answers and product intent that this scan does not fully verify.";

const discoveryStatus = (links: unknown): PracticeCheck["status"] => {
  const status = fieldOf(links, "status");
  return status === "pass" || status === "fail" ? status : "unverified";
};

/** `PracticeEvidence.checks/3`. */
const practiceChecks = (
  practice: { readonly id: string; readonly checkpoint_ids: ReadonlyArray<string> },
  outcomes: ReadonlyMap<string, CheckpointStatus>,
  sources: ReadonlyMap<string, Fields>,
): ReadonlyArray<PracticeCheck> => {
  // API-specific Link validation and guessed-path fetches cannot establish
  // discovery from content. Only the independent general-link observation can.
  if (practice.id === "AR-READ-06") {
    const observed = fieldOf(sources.get(sourceKey("discovery", "1.9")), "observed");
    const links = fieldOf(observed, "discovery_links");
    return [
      {
        checkpoint_id: "ia.link-headers",
        status: discoveryStatus(links),
        evidence_basis: "discovery_links",
        observed: isFields(links) ? links : {},
      },
    ];
  }
  return Arr.map(practice.checkpoint_ids, (id) => ({
    checkpoint_id: id,
    status: outcomes.get(id) ?? "unverified",
    evidence_basis: "checkpoint_outcome",
  }));
};

const idsWithStatus = (
  checks: ReadonlyArray<PracticeCheck>,
  wanted: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  Arr.map(
    Arr.filter(checks, (check) => Arr.contains(wanted, check.status)),
    (check) => check.checkpoint_id,
  );

/** `PracticeEvidence.build/3`: summarizes outcomes without a claim of conformance. */
const arAssessment = (
  categories: ReadonlyArray<CategoryV3>,
  version: string,
  sources: ReadonlyMap<string, Fields>,
): ArAssessment => {
  const outcomes = new Map<string, CheckpointStatus>();
  for (const category of categories) {
    for (const checkpoint of category.checkpoints) {
      if (checkpoint.checkpoint_id !== undefined) {
        outcomes.set(checkpoint.checkpoint_id, checkpoint.status);
      }
    }
  }
  return {
    conformance: "not_verified",
    methodology_version: version,
    evidence_scope: version === methodologyVersion ? "bounded_scan" : "historical_scan",
    stage_order: stages,
    act_applicability: "unknown",
    interpretation,
    practices: Arr.map(arPractices(), (practice): PracticeAssessment => {
      const checks = practiceChecks(practice, outcomes, sources);
      return {
        id: practice.id,
        stage: isStage(practice.stage) ? practice.stage : "find",
        strength: practice.strength,
        verification_status: "not_verified",
        prerequisite_status: practice.stage === "find" ? "not_applicable" : "not_verified",
        coverage: "partial",
        scope: practice.verification.scope,
        limitations: practice.verification.limitations,
        checks,
        failed_checkpoint_ids: idsWithStatus(checks, ["fail"]),
        partial_checkpoint_ids: idsWithStatus(checks, ["partial"]),
        unverified_checkpoint_ids: idsWithStatus(checks, ["skip", "unverified"]),
      };
    }),
  };
};

/** The options of `enrich/3` and `build_v3/3`. */
export interface ContractOptions {
  /** `include_contract`: each checkpoint also gets `contract`. */
  readonly includeContract?: boolean;
  /** `checkpoints: :failing`: keep only the checkpoints with `fail` or `partial`. */
  readonly checkpoints?: "all" | "failing";
}

/**
 * `Contract.enrich/3`: adds the contract fields to the checkpoints and the
 * issues, and the top-level contract version, stage summary, spec alignment
 * and AR assessment.
 */
export const enrich = (
  catalog: CheckpointCatalog,
  report: ReportV3,
  scan: StoredScan,
  options: ContractOptions = {},
): ReportV3 => {
  const version = definitionVersion(report.methodology_version);
  const sources = sourceCheckpoints(scan);
  const context: EnrichContext = {
    catalog,
    version,
    scanVersion: report.methodology_version,
    domain: verifyDomain(report.domain),
    sources,
    full: options.includeContract === true,
  };
  const categories = Arr.map(report.categories, (category) => ({
    ...category,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
      enrichCheckpoint(checkpoint, category.id, context),
    ),
  }));
  const contracts = checkpointContracts(categories);
  return {
    ...report,
    categories,
    issues: Arr.map(report.issues, (issue) => ({
      ...issue,
      ...contracts.get(sourceKey(issue.category, issue.id)),
    })),
    contract_version: contractVersion,
    stage_summary: stageSummary(categories),
    spec_alignment: specAlignment(catalog, version),
    ar_assessment: arAssessment(categories, report.methodology_version, sources),
  };
};

/** `Contract.only_failing/1`: keeps only the checkpoints with `fail` or `partial`. */
export const onlyFailing = (report: ReportV3): ReportV3 => ({
  ...report,
  categories: Arr.map(report.categories, (category) => ({
    ...category,
    checkpoints: Arr.filter(category.checkpoints, isFailing),
  })),
});

export { arSpecVersion };
