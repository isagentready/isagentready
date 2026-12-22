/**
 * The parts that each report of contract 4.0 shares: a checkpoint with its
 * texts, the panels and the issues. `v4.ts` builds the
 * report of a site scan from them.
 */
import type { CheckpointScore, VersionCheckpoint } from "@isagentready/scanner/headline-scoring";
import { localizeDefinition } from "@isagentready/scanner/checkpoint-catalog/definition";
import { changelog202701, withOwnTexts } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import { titleText } from "@isagentready/scanner/html/parser";
import { translate } from "@isagentready/scanner/messages";
import {
  methodology202701,
  notMeasuredReasonCodes,
  version202701,
} from "@isagentready/scanner/methodology-2027-01";
import type { ScanTarget } from "@isagentready/scanner/checker";
import { reasonTermCause } from "@isagentready/scanner/reason-codes";
import { causeMessage, reasonMessage } from "@isagentready/scanner/reason-messages";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type GateMessage, withInterstitialFix } from "./access-gate.ts";
import type { ReportDependencies } from "./build.ts";
import type {
  CheckpointV4 as CheckpointV4Schema,
  HeadlineCategoryV4 as HeadlineCategoryV4Schema,
  IssueV4 as IssueV4Schema,
  MessageV4 as MessageV4Schema,
  PanelV4 as PanelV4Schema,
} from "./next/report-v4.ts";
import type { Locale, VerifyTexts } from "./routes.ts";
import { FixStep } from "./schema.ts";
import type { StoredCheckpoint, StoredScan } from "./stored-scan.ts";

export type CheckpointV4 = typeof CheckpointV4Schema.Type;
export type HeadlineCategoryV4 = typeof HeadlineCategoryV4Schema.Type;
export type IssueV4 = typeof IssueV4Schema.Type;
export type PanelV4 = typeof PanelV4Schema.Type;
type MessageV4 = typeof MessageV4Schema.Type;

/** The legacy id whose catalog definition gives the data of a new checkpoint. */
const definitionSource: ReadonlyMap<string, string> = new Map([
  ["ia.site-identity-schema", "2.2"],
  ["ia.semantic-structure", "3.3"],
  ["ia.agent-auth-metadata", "5.13"],
  ["te.6", "1.10"],
  ["te.7", "te.2"],
]);

const isLanguage = Schema.is(FixStep.fields.language);

/** What the parts of a report of contract 4.0 read. */
export interface Context {
  readonly dependencies: ReportDependencies;
  readonly locale: Locale;
  /** The scan target: a reason code can have another message for a page. */
  readonly target: ScanTarget;
  readonly scores: ReadonlyArray<CheckpointScore>;
  readonly adoption: number | null;
  readonly stored: ReadonlyMap<string, StoredCheckpoint>;
  readonly usage: ReadonlyMap<string, UsageCheck>;
  readonly detailPrefix: string;
  /** Fills the placeholders of the verify texts of a checkpoint, by its stable id. */
  readonly fillVerify: (verify: VerifyTexts, stableId: string) => VerifyTexts;
  /** Makes a value of the scanned site safe before it goes into a message. */
  readonly siteText: (value: string) => string;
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
export const storedUsage = (
  scan: Pick<StoredScan, "training_exposure">,
): ReadonlyMap<string, UsageCheck> => {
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
export const usageStatuses: Readonly<Record<string, CheckpointV4["status"]>> = {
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

/** The binding value with each of its texts made safe. */
const safeValue = (context: Context, value: Schema.Json): Schema.Json =>
  typeof value === "string"
    ? context.siteText(value)
    : Arr.isArray(value)
      ? Arr.map(value, (entry) => (isJson(entry) ? safeValue(context, entry) : null))
      : value;

export const textOf = (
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
      Arr.map(Rec.toEntries(safe), ([key, entry]) => [
        key,
        safeValue(context, bindingValue(context, key, entry)),
      ]),
    ),
  );
};

/** The message of a reason code in the locale of the report, or `null` for a code without one. */
const reasonText = (context: Context, code: string | null | undefined): string | null => {
  const message =
    code === null || code === undefined ? undefined : reasonMessage(code, context.target);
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
  context: Context,
  result: CatalogResult | null,
  stableId: string,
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
    verify: context.fillVerify(result.verify, stableId),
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
        expected: textOf(context, result.expected, null),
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
  revised: Arr.contains(changelog202701.revised, rule.stableId) ? [methodology202701] : [],
  retired: null,
  replaced_by: null,
});

export const safeReason = (reason: string | null): string | null =>
  reason !== null && /^[a-z0-9_]{1,64}$/u.test(reason) ? reason : null;

/** One checkpoint of the report. */
export const checkpointV4 = (context: Context, rule: VersionCheckpoint): CheckpointV4 | null => {
  const score = Arr.findFirst(context.scores, (entry) => entry.id === rule.id);
  const stored = context.stored.get(rule.id);
  if (score._tag === "None" || stored === undefined) {
    return null;
  }
  const catalogId = definitionSource.get(rule.id) ?? rule.id;
  const source = context.dependencies.catalog.result(
    { ...stored, id: catalogId, checkpoint_id: catalogId },
    "2026-10-30",
  );
  const reason = stored.reason_code ?? null;
  const recommendation = textOf(context, stored.recommendation, stored.recommendation_bindings);
  const result = withInterstitialFix(
    localizedResult(source === null ? null : withOwnTexts(source, rule), context.locale),
    reason,
    recommendation,
    context.target,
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
    ...catalogParts(context, result, rule.stableId),
    failure: failureOf(context, stored, result),
    lifecycle: lifecycleOf(rule, result),
    detail_url: `${context.detailPrefix}${rule.stableId}`,
  };
};

export const checkpointsOf = (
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
    ...catalogParts(context, null, rule.stableId),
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

export const isIssue = (
  checkpoint: CheckpointV4,
): checkpoint is CheckpointV4 & { readonly status: "fail" | "partial" } =>
  checkpoint.applicable && (checkpoint.status === "fail" || checkpoint.status === "partial");

export const issueOf = (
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
export const byGain: Order.Order<IssueV4> = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (issue: IssueV4) => issue.potential_gain),
  Order.mapInput(Order.String, (issue: IssueV4) => issue.checkpoint_id),
);

/** The URL prefix of the checkpoint pages, from a definition of the catalog. */
export const detailPrefixOf = (dependencies: ReportDependencies): string => {
  const definition = dependencies.catalog.definition("1.1");
  return definition === null
    ? "/en/methodology/checkpoints/"
    : Str.slice(definition.detail_url, 0, definition.detail_url.length - definition.id.length);
};

export const panelsOf = (context: Context): ReadonlyArray<PanelV4> => [
  panel(
    context,
    "bonus",
    "Emerging practices",
    "Emerging discovery files and protocols. They do not change the score.",
    roleCheckpoints(context, "bonus"),
    context.adoption,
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
export const messageV4 = (
  context: Context,
  message: GateMessage,
  bindings: Readonly<Record<string, string>>,
): MessageV4 => ({
  id: message.id,
  bindings,
  text: textOf(context, message.msgid, bindings) ?? message.msgid,
});
