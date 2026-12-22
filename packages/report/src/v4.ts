/**
 * Report contract 4.0: the public report of a scan under methodology
 * `2027-01` (docs/architecture/public-report.md, "Report contract 4.0").
 *
 * The version data of the scanner decides every structural part: the
 * headline categories, the panels, the roles, the points and the grade
 * bands. A page or a client reads the categories and panels from the report,
 * not from a fixed list. A stored scan keeps the contract of its version:
 * `isContractV4Scan` is true only for a scan of the 2027 generation, and the
 * v3 builder keeps every older scan.
 *
 * The parts that do not depend on the methodology (surfaces, access
 * blockers, the stage summary, the spec alignment and the AR assessment)
 * come from the v3 builder of the same scan.
 */
import { headlineCategoryLabels } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type CheckpointScore,
  type HeadlineScore,
  headlineImpact,
  scoreHeadline,
  type VersionCheckpoint,
} from "@isagentready/scanner/headline-scoring";
import { localizeDefinition } from "@isagentready/scanner/checkpoint-catalog/definition";
import { titleText } from "@isagentready/scanner/html/parser";
import { translate } from "@isagentready/scanner/messages";
import { reasonTermCause } from "@isagentready/scanner/reason-codes";
import { causeMessage, reasonMessage } from "@isagentready/scanner/reason-messages";
import {
  methodology202701,
  notMeasuredReasonCodes,
  retired202701,
  version202701,
} from "@isagentready/scanner/methodology-2027-01";
import {
  type GateMessage,
  gateBlocker,
  gateReasonOf,
  remedyMessageOf,
  withInterstitialFix,
  robotsGroups,
} from "./access-gate.ts";
import type { ReportBuilder, ReportDependencies } from "./build.ts";
import type { ReportV3 } from "./schema.ts";
import { storedCheckpoints, storedEvidence, storedSurfaces } from "./generation.ts";
import { fieldOf } from "./values.ts";
import { fillVerify, type Locale } from "./routes.ts";
import type { InvalidPublicDomain } from "./routes.ts";
import {
  type CheckpointV4 as CheckpointV4Schema,
  type HeadlineCategoryV4 as HeadlineCategoryV4Schema,
  type IssueV4 as IssueV4Schema,
  type MessageV4 as MessageV4Schema,
  type PanelV4 as PanelV4Schema,
  ReportV4,
} from "./next/report-v4.ts";

type CheckpointV4 = typeof CheckpointV4Schema.Type;
type HeadlineCategoryV4 = typeof HeadlineCategoryV4Schema.Type;
type IssueV4 = typeof IssueV4Schema.Type;
type PanelV4 = typeof PanelV4Schema.Type;
type MessageV4 = typeof MessageV4Schema.Type;
import { FixStep } from "./schema.ts";
import type { StoredCheckpoint, StoredScan } from "./stored-scan.ts";

/** The legacy id whose catalog definition gives the fix and verify texts of a new checkpoint. */
const definitionSource: ReadonlyMap<string, string> = new Map([
  ["ia.site-identity-schema", "2.2"],
  ["ia.semantic-structure", "3.3"],
  ["ia.agent-auth-metadata", "5.13"],
  ["te.6", "1.10"],
  ["te.7", "te.2"],
]);

/** The checkpoint ids of 2027-01 whose rule changed against 2026-10-30. */
const revisedIds: ReadonlyArray<string> = [
  "1.1",
  "1.2",
  "1.3",
  "1.8",
  "1.13",
  "2.9",
  "4.5",
  "4.9",
  "4.18",
  "4.20",
  "4.29",
  "5.11",
];

const decodeStoredV4 = Schema.decodeUnknownOption(ReportV4);
const isLanguage = Schema.is(FixStep.fields.language);

interface Context {
  readonly dependencies: ReportDependencies;
  readonly locale: Locale;
  readonly headline: HeadlineScore;
  readonly stored: ReadonlyMap<string, StoredCheckpoint>;
  readonly usage: ReadonlyMap<string, UsageCheck>;
  readonly detailPrefix: string;
  /** The domain of the report, for the verify commands. */
  readonly domain: string;
}

/** One stored check of the AI usage preferences (the training exposure checks). */
interface UsageCheck {
  readonly name: string;
  readonly status: unknown;
  readonly details: string | null;
  readonly details_bindings: unknown;
  readonly recommendation: string | null;
}

const textField = (value: unknown, key: string): string | null => {
  const field: unknown =
    typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
  return typeof field === "string" ? field : null;
};

/** The stored training exposure checks of a scan by id. */
const storedUsage = (scan: StoredScan): ReadonlyMap<string, UsageCheck> => {
  const exposure = scan.training_exposure;
  const checks: unknown =
    typeof exposure === "object" && exposure !== null ? Reflect.get(exposure, "checks") : undefined;
  return new Map(
    Arr.flatMap(Arr.isArray(checks) ? checks : [], (check: unknown) => {
      const id = textField(check, "id");
      return id === null
        ? []
        : [
            [
              id,
              {
                name: textField(check, "name") ?? id,
                status:
                  typeof check === "object" && check !== null
                    ? Reflect.get(check, "status")
                    : undefined,
                details: textField(check, "details"),
                details_bindings:
                  typeof check === "object" && check !== null
                    ? Reflect.get(check, "details_bindings")
                    : undefined,
                recommendation: textField(check, "recommendation"),
              },
            ] as const,
          ];
    }),
  );
};

/**
 * The status of a usage preference in contract 4.0. A declared preference
 * is `pass`, a missing one is `skip` (no preference is not an error), and a
 * check without an answer is `not_measured`.
 */
const usageStatuses: Readonly<Record<string, CheckpointV4["status"]>> = {
  found: "pass",
  partial: "partial",
  not_found: "skip",
  unknown: "not_measured",
};

/** A scanner message in the locale of the report. */
const scannerText = (
  context: Context,
  msgid: string,
  bindings: Readonly<Record<string, Schema.Json>>,
): string =>
  translate(
    {
      lookup: (domain: "scanner" | "methodology", locale: string, id: string) =>
        context.dependencies.texts.lookup(domain, locale, id),
    },
    context.locale,
    msgid,
    bindings,
  );

/**
 * The message for a count of one of a scanner message that says "%{n} ...s".
 * The scanner writes one message for every count; the 4.0 report picks the
 * singular message when the count is 1.
 */
const singularMessages: ReadonlyMap<string, { readonly count: string; readonly msgid: string }> =
  new Map([
    [
      "%{disallowed_count} AI crawlers are blocked. Consider allowing them to improve AI discoverability.",
      {
        count: "disallowed_count",
        msgid: "One AI crawler is blocked. Consider allowing it to improve AI discoverability.",
      },
    ],
    [
      "%{restricted_count} AI crawlers have targeted path restrictions: %{restricted}.",
      {
        count: "restricted_count",
        msgid: "One AI crawler has targeted path restrictions: %{restricted}.",
      },
    ],
    [
      "%{restricted_count} AI crawlers have targeted path restrictions: %{restricted}. Not mentioned (default allow): %{not_mentioned}.",
      {
        count: "restricted_count",
        msgid:
          "One AI crawler has targeted path restrictions: %{restricted}. Not mentioned (default allow): %{not_mentioned}.",
      },
    ],
  ]);

/** The message of a value and its bindings, with the singular message for a count of one. */
const countedMsgid = (value: string, bindings: Readonly<Record<string, unknown>>): string => {
  const singular = singularMessages.get(value);
  const count = singular === undefined ? undefined : bindings[singular.count];
  return singular !== undefined && (count === "1" || count === 1) ? singular.msgid : value;
};

/** The bindings of 1.2 that list AI crawlers. `*` in such a list is the group of all other agents. */
const agentListBindings: ReadonlySet<string> = new Set([
  "allowed",
  "disallowed",
  "restricted",
  "not_mentioned",
]);

/** An agent list with `*` named for people. */
const agentList = (context: Context, list: string): string =>
  Arr.join(
    Arr.map(Str.split(list, ", "), (agent) =>
      agent === "*" ? scannerText(context, "all other agents", {}) : agent,
    ),
    ", ",
  );

/** The bindings that hold the reason term of a checker, for example `:invalid_resources_list`. */
const reasonBindings: ReadonlySet<string> = new Set(["reason", "skip_reason"]);

/**
 * The words of a reason term without a listed cause: `invalid_lastmod`
 * becomes `invalid lastmod`, `resolver_error::nxdomain` becomes `resolver
 * error nxdomain`. A list keeps its commas. The detail of the checker stays,
 * and no Elixir term or code reaches the text.
 */
const termWords = (term: string): string =>
  Arr.join(
    Arr.filter(
      Arr.map(Str.split(term, ","), (part) =>
        Str.replace(Str.trim(Str.replace(part, /[^\p{L}\p{N}.()'/-]+/gu, " ")), /\s+/gu, " "),
      ),
      (part) => part !== "",
    ),
    ", ",
  );

/**
 * The value of a binding for people. A reason term becomes the message of its
 * cause. A reason term without a listed cause becomes its words, or the
 * message of an unknown cause when it has no words.
 */
const isJson = Schema.is(Schema.Json);

/** A reason term as text for people: the message of its cause, or its words. */
const reasonValue = (context: Context, term: string): string => {
  const cause = reasonTermCause(term);
  const message = cause === undefined ? undefined : causeMessage(cause);
  if (message !== undefined) {
    return scannerText(context, message, {});
  }
  const words = termWords(term);
  const unknown = causeMessage("unknown");
  return words !== "" || unknown === undefined ? words : scannerText(context, unknown, {});
};

const bindingValue = (context: Context, key: string, value: unknown): Schema.Json => {
  if (typeof value !== "string") {
    return isJson(value) ? value : null;
  }
  if (agentListBindings.has(key)) {
    return agentList(context, value);
  }
  // The title check stores the raw content of the `title` element, with its character references.
  if (key === "title") {
    return titleText(value);
  }
  return reasonBindings.has(key) ? reasonValue(context, value) : value;
};

const textOf = (
  context: Context,
  value: string | null | undefined,
  bindings: unknown,
): string | null => {
  if (value === null || value === undefined || value === "") {
    return value ?? null;
  }
  const safe =
    typeof bindings === "object" && bindings !== null && !Arr.isArray(bindings) ? bindings : {};
  return scannerText(
    context,
    countedMsgid(value, Rec.fromEntries(Rec.toEntries(safe))),
    Rec.fromEntries(
      Arr.map(Rec.toEntries(safe), ([key, entry]) => [key, bindingValue(context, key, entry)]),
    ),
  );
};

/** The message of a reason code in the locale of the report, or `null` for a code without one. */
const reasonText = (context: Context, code: string | null | undefined): string | null => {
  const message = code === null || code === undefined ? undefined : reasonMessage(code);
  if (message === undefined) {
    return null;
  }
  return scannerText(
    context,
    message.msgid,
    message.cause === null ? {} : { cause: scannerText(context, message.cause, {}) },
  );
};

const v4Status = (score: CheckpointScore, reason: string | null): CheckpointV4["status"] =>
  score.status === "skip" && reason !== null && Arr.contains(notMeasuredReasonCodes, reason)
    ? "not_measured"
    : score.status;

type CatalogResult = NonNullable<ReturnType<ReportDependencies["catalog"]["result"]>>;

const emptyFix = (anchor: string): CheckpointV4["fix"] => ({
  summary: "",
  steps: [],
  skill: { name: "", anchor },
});

/** The catalog result with its human texts (fix and verify) in the locale of the report. */
const localizedResult = (result: CatalogResult | null, locale: Locale): CatalogResult | null =>
  result === null ? null : { ...result, ...localizeDefinition(result, locale) };

/** The catalog parts of a checkpoint: references, stage, strength, fix and verify. */
const catalogParts = (
  result: CatalogResult | null,
  stableId: string,
  domain: string,
): Pick<CheckpointV4, "references" | "stage" | "strength" | "fix" | "verify"> => {
  if (result === null) {
    return {
      references: [],
      stage: "find",
      strength: null,
      fix: emptyFix(stableId),
      verify: { command: null, expect: null, rescan: "" },
    };
  }
  return {
    references: Arr.flatMap(result.references, (reference) =>
      reference.title.length <= 240 && reference.url.length <= 2048
        ? [{ title: reference.title, url: reference.url }]
        : [],
    ),
    stage: result.stage === "read" || result.stage === "act" ? result.stage : "find",
    strength: result.strength,
    fix: {
      ...result.fix,
      steps: Arr.map(result.fix.steps, (step) => ({
        ...step,
        language: isLanguage(step.language) ? step.language : null,
      })),
    },
    verify: fillVerify(result.verify, domain),
  };
};

/** The failure of a failing checkpoint, or `null`. */
const failureOf = (
  context: Context,
  stored: StoredCheckpoint,
  result: CatalogResult | null,
): CheckpointV4["failure"] => {
  const failing = stored.status === "fail" || stored.status === "partial";
  return failing && result !== null && result.failure !== null
    ? {
        reason_code: stored.reason_code ?? "unspecified",
        message:
          reasonText(context, stored.reason_code) ??
          textOf(context, stored.details, stored.details_bindings),
        observed: {},
        expected: result.failure.expected,
      }
    : null;
};

const lifecycleOf = (
  rule: VersionCheckpoint,
  result: CatalogResult | null,
): CheckpointV4["lifecycle"] => ({
  introduced: definitionSource.has(rule.id)
    ? methodology202701
    : (result?.lifecycle.introduced ?? methodology202701),
  revised: Arr.contains(revisedIds, rule.id) ? [methodology202701] : [],
  retired: null,
  replaced_by: null,
});

const safeReason = (reason: string | null): string | null =>
  reason !== null && /^[a-z0-9_]{1,64}$/u.test(reason) ? reason : null;

/** One checkpoint of the report. */
const checkpointV4 = (context: Context, rule: VersionCheckpoint): CheckpointV4 | null => {
  const score = Arr.findFirst(context.headline.checkpoints, (entry) => entry.id === rule.id);
  const stored = context.stored.get(rule.id);
  if (score._tag === "None" || stored === undefined) {
    return null;
  }
  const catalogId = definitionSource.get(rule.id) ?? rule.id;
  const reason = stored.reason_code ?? null;
  const recommendation = textOf(context, stored.recommendation, stored.recommendation_bindings);
  const result = withInterstitialFix(
    localizedResult(
      context.dependencies.catalog.result(
        { ...stored, id: catalogId, checkpoint_id: catalogId },
        "2026-10-30",
      ),
      context.locale,
    ),
    reason,
    recommendation,
  );
  return {
    checkpoint_id: rule.stableId,
    legacy_ids: [...rule.legacyIds],
    name: textOf(context, stored.name, null) ?? stored.name,
    role: rule.role,
    status: v4Status(score.value, reason),
    share: score.value.share,
    score: score.value.earned,
    max_score: score.value.points,
    applicable: score.value.applicable,
    reason_code: safeReason(reason),
    details: textOf(context, stored.details, stored.details_bindings),
    recommendation,
    why: textOf(context, stored.why, null),
    ...catalogParts(result, rule.stableId, context.domain),
    failure: failureOf(context, stored, result),
    lifecycle: lifecycleOf(rule, result),
    detail_url: `${context.detailPrefix}${rule.stableId}`,
  };
};

const checkpointsOf = (
  context: Context,
  include: (rule: VersionCheckpoint) => boolean,
): ReadonlyArray<CheckpointV4> =>
  Arr.flatMap(version202701.checkpoints, (rule) => {
    if (!include(rule)) {
      return [];
    }
    const checkpoint = checkpointV4(context, rule);
    return checkpoint === null ? [] : [checkpoint];
  });

/** One AI usage preference of the report. It has no points. */
const usageCheckpointV4 = (context: Context, rule: VersionCheckpoint): CheckpointV4 | null => {
  const stored = context.usage.get(rule.id);
  const status =
    stored !== undefined && typeof stored.status === "string"
      ? usageStatuses[stored.status]
      : undefined;
  if (stored === undefined || status === undefined) {
    return null;
  }
  return {
    checkpoint_id: rule.stableId,
    legacy_ids: [...rule.legacyIds],
    name: textOf(context, stored.name, null) ?? stored.name,
    role: rule.role,
    status,
    share: null,
    score: null,
    max_score: null,
    applicable: status !== "skip",
    reason_code: null,
    details: textOf(context, stored.details, stored.details_bindings),
    recommendation: textOf(context, stored.recommendation, null),
    why: null,
    ...catalogParts(null, rule.stableId, context.domain),
    failure: null,
    lifecycle: lifecycleOf(rule, null),
    detail_url: `${context.detailPrefix}${rule.stableId}`,
  };
};

const panel = (
  context: Context,
  id: PanelV4["id"],
  label: string,
  note: string,
  checkpoints: ReadonlyArray<CheckpointV4>,
  adoption: number | null,
): PanelV4 => ({
  id,
  label: textOf(context, label, null) ?? label,
  note: textOf(context, note, null) ?? note,
  adoption_percentage: adoption,
  affects_headline: false,
  checkpoints,
});

const roleCheckpoints = (
  context: Context,
  role: VersionCheckpoint["role"],
): ReadonlyArray<CheckpointV4> => checkpointsOf(context, (rule) => rule.role === role);

const usageCheckpoints = (context: Context): ReadonlyArray<CheckpointV4> =>
  Arr.flatMap(version202701.checkpoints, (rule) => {
    const checkpoint = rule.role === "usage_preference" ? usageCheckpointV4(context, rule) : null;
    return checkpoint === null ? [] : [checkpoint];
  });

const isIssue = (
  checkpoint: CheckpointV4,
): checkpoint is CheckpointV4 & { readonly status: "fail" | "partial" } =>
  checkpoint.applicable && (checkpoint.status === "fail" || checkpoint.status === "partial");

/** The score impact of fixing one checkpoint, or `null` without a headline. */
const impactOf = (
  stableId: string,
  evidence: ReadonlyArray<Readonly<Record<string, unknown>>>,
  surfaces: ReadonlyArray<string>,
): IssueV4["score_impact"] => {
  const rule = Arr.findFirst(version202701.checkpoints, (entry) => entry.stableId === stableId);
  const impact =
    rule._tag === "None" ? null : headlineImpact(version202701, evidence, surfaces, rule.value.id);
  return impact === null ? null : { ...impact, exact_score_delta: Math.max(0, impact.score_delta) };
};

const issueOf = (
  category: HeadlineCategoryV4["id"],
  checkpoint: CheckpointV4 & { readonly status: "fail" | "partial" },
  impact: IssueV4["score_impact"],
): IssueV4 => {
  const gain = (checkpoint.max_score ?? 0) - (checkpoint.score ?? 0);
  return {
    checkpoint_id: checkpoint.checkpoint_id,
    legacy_ids: checkpoint.legacy_ids,
    category,
    name: checkpoint.name,
    status: checkpoint.status,
    priority: gain >= 10 ? "high" : "medium",
    potential_gain: gain,
    score_impact: impact,
    recommendation: checkpoint.recommendation,
    evidence: checkpoint.details,
    references: checkpoint.references,
    stage: checkpoint.stage,
    strength: checkpoint.strength,
    fix: checkpoint.fix,
    verify: checkpoint.verify,
  };
};

/** Issues by potential gain, highest first, then by stable id. */
const byGain: Order.Order<IssueV4> = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (issue: IssueV4) => issue.potential_gain),
  Order.mapInput(Order.String, (issue: IssueV4) => issue.checkpoint_id),
);

const issuesOf = (
  categories: ReadonlyArray<HeadlineCategoryV4>,
  evidence: ReadonlyArray<Readonly<Record<string, unknown>>>,
  surfaces: ReadonlyArray<string>,
): ReadonlyArray<IssueV4> =>
  Arr.sort(
    Arr.flatMap(categories, (category) =>
      Arr.map(Arr.filter(category.checkpoints, isIssue), (checkpoint) =>
        issueOf(category.id, checkpoint, impactOf(checkpoint.checkpoint_id, evidence, surfaces)),
      ),
    ),
    byGain,
  );

/** The URL prefix of the checkpoint pages, from a definition of the catalog. */
const detailPrefixOf = (dependencies: ReportDependencies): string => {
  const definition = dependencies.catalog.definition("1.1");
  return definition === null
    ? "/en/methodology/checkpoints/"
    : Str.slice(definition.detail_url, 0, definition.detail_url.length - definition.id.length);
};

const categoryOf = (
  context: Context,
  category: HeadlineScore["categories"][number],
): HeadlineCategoryV4 => ({
  id: category.id,
  label:
    textOf(context, headlineCategoryLabels[category.id], null) ??
    headlineCategoryLabels[category.id],
  weight: category.weight,
  state: category.state,
  score: category.score,
  max_score: category.max_score,
  percentage: category.percentage,
  grade: category.grade === null ? null : gradeOf(category.grade),
  unavailable_reason: category.unavailable_reason,
  checkpoints: checkpointsOf(
    context,
    (rule) => rule.role === "headline" && rule.category === category.id,
  ),
});

const panelsOf = (context: Context): ReadonlyArray<PanelV4> => [
  panel(
    context,
    "bonus",
    "Emerging practices",
    "Emerging discovery files and protocols. They do not change the score.",
    roleCheckpoints(context, "bonus"),
    context.headline.bonus.adoption_percentage,
  ),
  panel(
    context,
    "informational",
    "Experimental protocols",
    "Drafts with low adoption. They do not change the score.",
    roleCheckpoints(context, "informational"),
    null,
  ),
  panel(
    context,
    "hygiene",
    "Web security hygiene",
    "Browser security, not used by agents. It does not change the score.",
    roleCheckpoints(context, "hygiene"),
    null,
  ),
  panel(
    context,
    "usage_preferences",
    "AI usage preferences",
    "The preferences that the site declares for AI use. They do not change the score.",
    usageCheckpoints(context),
    null,
  ),
];

/** A catalog message with its bindings and its text in the locale of the report. */
const messageV4 = (
  context: Context,
  message: GateMessage,
  bindings: Readonly<Record<string, string>>,
): MessageV4 => ({
  id: message.id,
  bindings,
  text: textOf(context, message.msgid, bindings) ?? message.msgid,
});

/**
 * The access gate: its checkpoint and, when it fails, the blocker, the one
 * remedy and the robots.txt policy.
 */
const accessGateOf = (context: Context): ReportV4["access_gate"] => {
  const rule = Arr.findFirst(version202701.checkpoints, (entry) => entry.role === "gate");
  const gate = rule._tag === "None" ? null : checkpointV4(context, rule.value);
  const stored = rule._tag === "None" ? undefined : context.stored.get(rule.value.id);
  if (gate === null || stored === undefined || stored.status !== "fail") {
    return {
      passed: gate === null ? null : gate.status !== "fail",
      checkpoint: gate,
      blocker: null,
      remedy: null,
      robots_policy: null,
    };
  }
  const blocker = gateBlocker(stored, gateReasonOf(stored));
  const remedy = remedyMessageOf(stored, blocker.remedy);
  const status = (id: string): CheckpointV4["status"] | null =>
    context.stored.get(id)?.status ?? null;
  return {
    passed: false,
    checkpoint: gate,
    blocker: {
      reason: blocker.reason,
      reason_code: safeReason(blocker.reason_code),
      http_status: blocker.http_status,
      message: messageV4(context, blocker.message, blocker.bindings),
    },
    remedy: {
      id: blocker.remedy,
      message: messageV4(context, remedy.message, remedy.bindings),
    },
    robots_policy: {
      robots_txt: status("1.1"),
      ai_crawler_directives: status("1.2"),
      ...robotsGroups(context.stored.get("1.2")),
    },
  };
};

const unavailableProfile = { score: null, grade: null, state: "unavailable" } as const;

/**
 * A report whose gate failed keeps no checkpoint, panel entry or issue
 * behind the gate: the scanner read the page that blocked it, not the site.
 * It also makes no claim of applicability: each category and each profile
 * is unavailable for the gate reason, and the detected surfaces are
 * unknown. A category keeps its weight. The rule follows the gate
 * checkpoint, so it also holds when a checker failed too (`incomplete`).
 */
const withoutEvidenceBehindGate = (report: ReportV4): ReportV4 => {
  if (report.access_gate.passed !== false) {
    return report;
  }
  const reason = report.access_gate.blocker?.reason ?? "access_error";
  return {
    ...report,
    categories: Arr.map(report.categories, (category) => ({
      ...category,
      state: "unavailable",
      score: null,
      max_score: null,
      percentage: null,
      grade: null,
      unavailable_reason: reason,
      checkpoints: [],
    })),
    panels: [],
    issues: [],
    profiles: {
      ai_search_visibility: unavailableProfile,
      browser_agent_usability: unavailableProfile,
      api_tool_readiness: unavailableProfile,
    },
    surfaces: { ...report.surfaces, detected: null },
  };
};

const profilesOf = (headline: HeadlineScore): ReportV4["profiles"] => ({
  ai_search_visibility: profileOf(headline.profiles.ai_search_visibility),
  browser_agent_usability: profileOf(headline.profiles.browser_agent_usability),
  api_tool_readiness: profileOf(headline.profiles.api_tool_readiness),
});

/** The parts of the v3 report that do not depend on the methodology. */
const sharedParts = (v3: ReportV3) => ({
  id: v3.id,
  domain: v3.domain,
  status: v3.status,
  surfaces: v3.surfaces,
  access_blockers: v3.access_blockers,
  ...(v3.stage_summary === undefined ? {} : { stage_summary: v3.stage_summary }),
  ...(v3.spec_alignment === undefined ? {} : { spec_alignment: v3.spec_alignment }),
  ...(v3.ar_assessment === undefined ? {} : { ar_assessment: v3.ar_assessment }),
  scanned_at: v3.scanned_at,
  report_url: v3.report_url,
  snapshot_url: v3.snapshot_url,
});

/**
 * Builds the 4.0 report of a stored scan under `2027-01`. It fails with
 * `InvalidPublicDomain` only when the domain has no host. A result that does
 * not decode with the contract schema is a defect of this module; the tests
 * decode every built report.
 */
export const buildV4 = (
  builder: ReportBuilder,
  dependencies: ReportDependencies,
  scan: StoredScan,
  domain: string,
  options: { readonly locale?: Locale } = {},
): Result.Result<ReportV4, InvalidPublicDomain> =>
  Result.map(builder.buildV3(scan, domain, { locale: options.locale ?? "en" }), (v3): ReportV4 => {
    const byLocale = fieldOf(fieldOf(scan.public_snapshot, "reports"), options.locale ?? "en");
    // The decode keeps only the fields of contract 4.0. A report that a
    // snapshot stored before the browser probe was removed loses its
    // `browser_journeys` field.
    const frozen = Option.getOrNull(decodeStoredV4(fieldOf(byLocale, "4")));
    if (
      frozen !== null &&
      frozen.id === scan.id &&
      frozen.domain === v3.domain &&
      frozen.methodology_version === scan.methodology_version
    ) {
      return withoutEvidenceBehindGate(frozen);
    }
    const evidence = storedEvidence(scan);
    const surfaces = storedSurfaces(scan);
    const headline = scoreHeadline(version202701, evidence, surfaces);
    const context: Context = {
      dependencies,
      locale: options.locale ?? "en",
      headline,
      stored: storedCheckpoints(scan),
      usage: storedUsage(scan),
      detailPrefix: detailPrefixOf(dependencies),
      domain: v3.domain,
    };
    const categories = Arr.map(headline.categories, (category) => categoryOf(context, category));
    return withoutEvidenceBehindGate({
      schema_version: "4",
      contract_version: "4.0",
      methodology_version: methodology202701,
      outcome: headline.outcome,
      overall_score: headline.overall_score,
      letter_grade: headline.letter_grade === null ? null : gradeOf(headline.letter_grade),
      grade_bands: Arr.map(version202701.gradeBands, ([min_score, grade]) => ({
        grade: gradeOf(grade),
        min_score,
      })),
      access_gate: accessGateOf(context),
      categories,
      panels: panelsOf(context),
      issues: issuesOf(categories, evidence, surfaces),
      profiles: profilesOf(headline),
      ...sharedParts(v3),
    });
  });

const grades = ["A", "B", "C", "D", "F"] as const;

/** A grade of the bands of 2027-01. The version data holds only these five. */
const gradeOf = (grade: string): (typeof grades)[number] =>
  Arr.findFirst(grades, (known) => known === grade).pipe((found) =>
    found._tag === "Some" ? found.value : "F",
  );

const profileOf = (
  profile: HeadlineScore["profiles"]["ai_search_visibility"],
): ReportV4["profiles"]["ai_search_visibility"] => ({
  score: profile.score,
  grade: profile.grade === null ? null : gradeOf(profile.grade),
  state: profile.state,
});

/** The retired ids of 2027-01 with their replacement, for the catalog and the checkpoint pages. */
export const retiredUnder202701: ReadonlyMap<string, string | null> = retired202701;
