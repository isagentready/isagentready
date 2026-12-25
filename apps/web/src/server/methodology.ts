/**
 * The data of the methodology and checkpoint pages, from the catalog of `packages/scanner`.
 * Server code only: the scanner uses Effect, and the browser bundle must not import it. A page
 * gets the data through a server function.
 *
 * A methodology version is data. The page renders the version that `version` names. Without a
 * version, it renders the current version, as `MethodologyLive` does.
 */
import {
  arPractices,
  arSpecVersion,
  localize,
  makeCheckpointCatalog,
  stableId,
} from "@isagentready/scanner/checkpoint-catalog";
import {
  changelogWith202701,
  definitions202701,
  scoring202701,
} from "@isagentready/scanner/checkpoint-catalog-2027-01";
import {
  localizeDefinition,
  type Definition,
} from "@isagentready/scanner/checkpoint-catalog/definition";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import {
  checkpoints as checkpointMetadata,
  isStableCheckpoint,
  profiles,
  scannerCheckpointIds,
} from "@isagentready/scanner/methodology";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { headlineSpecOf, versionGeneration } from "@isagentready/scanner/version-generation";
import * as Result from "effect/Result";

const catalog = makeCheckpointCatalog({ host: "isagentready.com" });

export type CheckpointLink = { readonly id: string; readonly name: string };

type CheckpointRow = CheckpointLink & {
  readonly arPracticeIds: ReadonlyArray<string>;
  readonly strength: string | null;
  readonly strengthSource: string | null;
};

type PracticeRow = {
  readonly id: string;
  readonly name: string;
  readonly strength: string | null;
  readonly scope: string;
  readonly limitations: string;
  readonly checkpoints: ReadonlyArray<CheckpointLink>;
};

type ChangelogRow = {
  readonly version: string;
  readonly summary: string;
  readonly introduced: ReadonlyArray<CheckpointLink>;
  readonly revised: ReadonlyArray<CheckpointLink>;
  readonly retired: ReadonlyArray<CheckpointLink>;
};

type ProfileRow = {
  readonly profile: string;
  readonly scored: ReadonlyArray<{ readonly legacyId: string; readonly id: string }>;
  readonly experimental: ReadonlyArray<{ readonly legacyId: string; readonly id: string }>;
};

type AccessGateInfo = {
  readonly id: string;
  readonly legacyId: string;
  readonly name: string;
};

export type MethodologyPageData = {
  readonly version: string;
  readonly currentVersion: string;
  readonly specVersion: string;
  readonly stages: ReadonlyArray<"find" | "read" | "act">;
  readonly byStage: Readonly<Record<string, ReadonlyArray<CheckpointRow>>>;
  readonly practices: ReadonlyArray<PracticeRow>;
  readonly changelog: ReadonlyArray<ChangelogRow>;
  readonly accessGate: AccessGateInfo | null;
  readonly scoring: {
    readonly version: string;
    readonly weights: ReadonlyArray<{ readonly category: string; readonly weight: number }>;
    readonly gradeBands: ReadonlyArray<{ readonly grade: string; readonly minScore: number }>;
  };
  readonly profileMapping: ReadonlyArray<ProfileRow>;
};

/**
 * `MethodologyLive.verification_text/2`: the localized text, else the text of the verification.
 * The Dutch translation of a practice holds `scope` and `limitations` at the top level.
 */
const verificationText = (
  practice: { readonly verification: { readonly scope: string; readonly limitations: string } },
  key: "scope" | "limitations",
): string => {
  const localized: unknown = Reflect.get(practice, key);
  return typeof localized === "string" ? localized : practice.verification[key];
};

const names = (locale: string): ReadonlyMap<string, string> => {
  const entries = new Map<string, string>();
  for (const definition of catalog.list({ includeRetired: true })) {
    entries.set(definition.id, localizeDefinition(definition, locale).name);
  }
  for (const definition of definitions202701(catalog, true)) {
    entries.set(definition.id, localizeDefinition(definition, locale).name);
  }
  return entries;
};

const links = (
  ids: ReadonlyArray<string>,
  byId: ReadonlyMap<string, string>,
): ReadonlyArray<CheckpointLink> => ids.map((id) => ({ id, name: byId.get(id) ?? id }));

const row = (definition: Definition): CheckpointRow => ({
  id: definition.id,
  name: definition.name,
  arPracticeIds: definition.ar_practice_ids,
  strength: definition.strength,
  strengthSource: definition.strength_source,
});

const profileMapping202701 = (): ReadonlyArray<ProfileRow> => {
  const byId = new Map(version202701.checkpoints.map((rule) => [rule.id, rule.stableId] as const));
  return Object.entries(version202701.profiles).map(([profile, ids]) => ({
    profile,
    scored: ids.map((legacyId) => ({ legacyId, id: byId.get(legacyId) ?? legacyId })),
    experimental: [],
  }));
};

const legacyProfileMapping = (): ReadonlyArray<ProfileRow> => {
  const metadata = checkpointMetadata();
  const ids = scannerCheckpointIds().filter((id) => metadata.has(id));
  const toLinks = (legacyIds: ReadonlyArray<string>): ProfileRow["scored"] =>
    legacyIds.map((legacyId) => ({ legacyId, id: stableId(legacyId) ?? legacyId }));
  return profiles.map((profile) => {
    const inProfile = ids.filter((id) => metadata.get(id)?.profiles.includes(profile) === true);
    return {
      profile,
      scored: toLinks(inProfile.filter((id) => isStableCheckpoint(id, profile))),
      experimental: toLinks(
        inProfile.filter((id) => metadata.get(id)?.evidence_tier === "experimental"),
      ),
    };
  });
};

const weightsOf = (
  version: string,
  categoryWeights: Readonly<Record<string, number>>,
): ReadonlyArray<{ readonly category: string; readonly weight: number }> => {
  const spec = headlineSpecOf(version);
  return spec !== undefined
    ? spec.categories.map((category) => ({
        category: category.id,
        weight: categoryWeights[category.id] ?? 0,
      }))
    : Object.entries(categoryWeights)
        .map(([category, weight]) => ({ category, weight }))
        // Elixir sorts a map with atom keys by key, then `Enum.sort_by/2` keeps that order for equal weights.
        .toSorted((left, right) => (left.category < right.category ? -1 : 1))
        .toSorted((left, right) => right.weight - left.weight);
};

/** The data of the methodology page for a locale. */
export const methodologyPage = (
  locale: string,
  version: string = currentMethodologyVersion,
): MethodologyPageData | null => {
  const generation = versionGeneration(version);
  const isHeadline = generation._tag === "headline";
  const scoringDoc = isHeadline
    ? scoring202701(catalog)
    : Result.getOrNull(catalog.scoring(version));
  if (scoringDoc === null) {
    return null;
  }
  const rawDefinitions = isHeadline ? definitions202701(catalog) : catalog.list({ version });
  const definitions = rawDefinitions.map((definition) => localizeDefinition(definition, locale));
  const byId = names(locale);
  const byStage: Record<string, Array<CheckpointRow>> = { find: [], read: [], act: [] };
  for (const definition of definitions) {
    byStage[definition.stage]?.push(row(definition));
  }
  const gateDefinition =
    generation._tag === "headline"
      ? definitions.find((definition) => definition.legacy_id === generation.spec.gate.id)
      : undefined;
  return {
    version,
    currentVersion: currentMethodologyVersion,
    specVersion: arSpecVersion(),
    stages: ["find", "read", "act"],
    byStage,
    practices: arPractices().map((practice) => {
      const localized = localize(practice, locale);
      const checkpointIds = isHeadline
        ? definitions
            .filter((definition) => definition.ar_practice_ids.includes(practice.id))
            .map((definition) => definition.id)
        : localized.checkpoint_ids;
      return {
        id: localized.id,
        name: localized.name,
        strength: localized.strength,
        scope: verificationText(localized, "scope"),
        limitations: verificationText(localized, "limitations"),
        checkpoints: links(checkpointIds, byId),
      };
    }),
    changelog: changelogWith202701().map((entry) => {
      const localized = localize(entry, locale);
      return {
        version: localized.version,
        summary: localized.summary,
        introduced: links(localized.introduced, byId),
        revised: links(localized.revised, byId),
        retired: links(localized.retired, byId),
      };
    }),
    accessGate:
      gateDefinition === undefined
        ? null
        : {
            id: gateDefinition.id,
            legacyId: gateDefinition.legacy_id,
            name: gateDefinition.name,
          },
    scoring: {
      version: scoringDoc.version,
      weights: weightsOf(version, scoringDoc.category_weights),
      gradeBands: scoringDoc.grade_bands.map((band) => ({
        grade: band.grade,
        minScore: band.min_score,
      })),
    },
    profileMapping: isHeadline ? profileMapping202701() : legacyProfileMapping(),
  };
};

/** The data of a checkpoint page. The definition holds only JSON values. */
export type CheckpointPageData = {
  readonly definition: {
    readonly id: string;
    readonly legacyId: string;
    readonly name: string;
    /** The headline category of the current version. A supplemental or retired one has none. */
    readonly category: string | null;
    readonly stage: string;
    readonly strength: string | null;
    readonly strengthSource: string | null;
    readonly evidenceType: string;
    readonly arPracticeIds: ReadonlyArray<string>;
    readonly arMapping: string;
    readonly evidenceSource: { readonly title: string; readonly url: string } | null;
    readonly why: string;
    readonly fix: {
      readonly summary: string;
      readonly steps: ReadonlyArray<{
        readonly action: string;
        readonly codeExample: string | null;
        readonly language: string | null;
      }>;
    };
    readonly verify: {
      readonly command: string | null;
      readonly expect: string | null;
      readonly rescan: string;
    };
    readonly scoreRole: string;
    readonly lifecycle: {
      readonly introduced: string;
      readonly revised: ReadonlyArray<string>;
      readonly retired: string | null;
      readonly replacedBy: CheckpointLink | null;
    };
    readonly methodologyVersion: string;
    readonly references: ReadonlyArray<{ readonly title: string; readonly url: string }>;
  };
  /** `id: limitations` of each AR practice that maps to the checkpoint. */
  readonly practices: ReadonlyArray<{ readonly id: string; readonly limitations: string }>;
};

type CheckpointLookup =
  | { readonly kind: "found"; readonly data: CheckpointPageData }
  | { readonly kind: "redirect"; readonly id: string }
  | { readonly kind: "missing" };

const resolveCheckpointDefinition = (
  id: string,
):
  | { readonly kind: "found"; readonly definition: Definition }
  | { readonly kind: "redirect"; readonly id: string }
  | { readonly kind: "missing" } => {
  const all202701 = definitions202701(catalog, true);
  const direct = all202701.find((definition) => definition.id === id);
  if (direct !== undefined) {
    return { kind: "found", definition: direct };
  }
  const byLegacy = all202701.find((definition) => definition.legacy_id === id);
  if (byLegacy !== undefined) {
    return byLegacy.id === id
      ? { kind: "found", definition: byLegacy }
      : { kind: "redirect", id: byLegacy.id };
  }
  const stable = stableId(id);
  if (stable === null) {
    return { kind: "missing" };
  }
  if (stable !== id) {
    return { kind: "redirect", id: stable };
  }
  const historical = catalog.definition(id);
  return historical === null ? { kind: "missing" } : { kind: "found", definition: historical };
};

const rescanCommand = (rescan: string, id: string): string =>
  rescan.replace(/--checkpoint\s+\S+/, `--checkpoint ${id}`);

const role202701 = new Map(
  version202701.checkpoints.map((rule) => [rule.stableId, rule.role] as const),
);

const category202701 = new Map(
  version202701.checkpoints.map((rule) => [rule.stableId, rule.category] as const),
);

/**
 * `CheckpointLive.mount/3`: a stable id gives the page, a legacy id gives a redirect to the
 * stable id, and an unknown id gives a 404.
 */
export const checkpointPage = (locale: string, id: string): CheckpointLookup => {
  const resolved = resolveCheckpointDefinition(id);
  if (resolved.kind !== "found") {
    return resolved;
  }
  const definition = localizeDefinition(resolved.definition, locale);
  const byId = names(locale);
  const replacedById = definition.lifecycle.replaced_by;
  const scoreRole =
    definition.lifecycle.retired === null
      ? (role202701.get(definition.id) ?? definition.score_role)
      : definition.score_role;
  return {
    kind: "found",
    data: {
      definition: {
        id: definition.id,
        legacyId: definition.legacy_id,
        name: definition.name,
        category:
          definition.lifecycle.retired === null
            ? (category202701.get(definition.id) ?? null)
            : null,
        stage: definition.stage,
        strength: definition.strength,
        strengthSource: definition.strength_source,
        evidenceType: definition.evidence_type,
        arPracticeIds: definition.ar_practice_ids,
        arMapping: definition.ar_mapping,
        evidenceSource: definition.evidence_source,
        why: definition.why,
        fix: {
          summary: definition.fix.summary,
          steps: definition.fix.steps.map((step) => ({
            action: step.action,
            codeExample: step.code_example,
            language: step.language,
          })),
        },
        verify: {
          command: definition.verify.command,
          expect: definition.verify.expect,
          rescan: rescanCommand(definition.verify.rescan, definition.id),
        },
        scoreRole,
        lifecycle: {
          introduced: definition.lifecycle.introduced,
          revised: definition.lifecycle.revised,
          retired: definition.lifecycle.retired,
          replacedBy:
            replacedById === null
              ? null
              : { id: replacedById, name: byId.get(replacedById) ?? replacedById },
        },
        methodologyVersion: definition.methodology_version,
        references: definition.references.map((reference) => ({
          title: reference.title,
          url: reference.url,
        })),
      },
      practices: arPractices()
        .filter(
          (practice) =>
            definition.ar_practice_ids.includes(practice.id) ||
            practice.checkpoint_ids.includes(definition.id),
        )
        .map((practice) => {
          const localized = localize(practice, locale);
          return { id: localized.id, limitations: verificationText(localized, "limitations") };
        }),
    },
  };
};

/** The stable ids of the checkpoints of the current version, for the sitemap. */
export const currentCheckpointIds = (): ReadonlyArray<string> =>
  definitions202701(catalog).map((definition) => definition.id);
