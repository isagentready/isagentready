/**
 * Port of `Isagentready.Scanning.CheckpointCatalog.Definition`: the public
 * definition of one checkpoint for one methodology version.
 *
 * The data file gives the spec fields. `methodology.ts` gives the scoring
 * metadata of the version. The spec fields never change a score.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import type { CheckpointScope } from "../headline-scoring.ts";
import { checkpointMetadata, isRegisteredCheckpoint } from "../methodology.ts";
import type { RawDefinition, Strength } from "./loader.ts";

export interface DefinitionApplicability {
  readonly mode: string;
  readonly surfaces: ReadonlyArray<string>;
  readonly condition: null;
}

/** A checkpoint definition in the shape of section 3.3 of the agent data contract. */
export interface Definition extends Omit<RawDefinition, "verify"> {
  readonly verify: RawDefinition["verify"] & { readonly rescan: string };
  readonly evidence_tier: string | null;
  readonly score_role: string;
  /** What the checkpoint judges. Only a definition of `2027-01` has a scope. */
  readonly scope?: CheckpointScope;
  readonly maturity: string | null;
  readonly profiles: ReadonlyArray<string>;
  readonly applicability: DefinitionApplicability;
  readonly methodology_version: string;
  readonly detail_url: string;
  readonly strength_source: "agentready" | "isagentready_policy" | null;
  readonly ar_strengths: Readonly<Record<string, Strength>>;
}

/** `detail_url/2`: the public detail page of a stable id. */
export const detailUrl = (host: string, id: string, locale = "en"): string =>
  `https://${host}/${locale}/methodology/checkpoints/${id}`;

export const rescanCommand = (id: string): string =>
  `isagentready results {domain} --checkpoint ${id}`;

const strengthSource = (raw: RawDefinition): Definition["strength_source"] =>
  raw.strength === null ? null : raw.ar_mapping === "full" ? "agentready" : "isagentready_policy";

/** `scoring_metadata/2`. Training exposure checks are not in the registry and never score. */
const scoringMetadata = (
  legacyId: string,
  version: string,
): Pick<Definition, "evidence_tier" | "score_role" | "maturity" | "profiles" | "applicability"> => {
  const metadata = isRegisteredCheckpoint(legacyId)
    ? checkpointMetadata(legacyId, version)
    : undefined;
  if (metadata === undefined) {
    return {
      evidence_tier: null,
      score_role: "informational",
      maturity: null,
      profiles: [],
      applicability: { mode: "always", surfaces: ["website"], condition: null },
    };
  }
  return {
    evidence_tier: metadata.evidence_tier,
    score_role: metadata.score_role,
    maturity: metadata.maturity,
    profiles: metadata.profiles,
    applicability: { mode: metadata.applicability, surfaces: metadata.surfaces, condition: null },
  };
};

/** `Map.take(@ar_strengths, ids)`. */
export const takeStrengths = (
  ids: ReadonlyArray<string>,
  strengths: ReadonlyMap<string, Strength>,
): Readonly<Record<string, Strength>> =>
  Rec.fromEntries(
    Arr.flatMap(ids, (id) => {
      const strength = strengths.get(id);
      return strength === undefined ? [] : [[id, strength] as const];
    }),
  );

/** `build/2`: merges the scoring metadata, the rescan command and the links into a raw definition. */
export const buildDefinition = (
  raw: RawDefinition,
  version: string,
  host: string,
  strengths: ReadonlyMap<string, Strength>,
): Definition => ({
  ...raw,
  ...scoringMetadata(raw.legacy_id, version),
  verify: { ...raw.verify, rescan: rescanCommand(raw.id) },
  methodology_version: version,
  detail_url: detailUrl(host, raw.id),
  strength_source: strengthSource(raw),
  ar_strengths: takeStrengths(raw.ar_practice_ids, strengths),
});

/**
 * `localize/2`: the definition with the human texts in the locale. Machine
 * surfaces use English. The web UI asks for `nl`.
 */
export const localizeDefinition = (definition: Definition, locale: string): Definition => {
  if (locale !== "nl") {
    return definition;
  }
  const nl = definition.i18n.nl;
  // `Enum.zip/2` stops at the shorter list. The loader makes the lists equal.
  const steps = Arr.flatMap(definition.fix.steps, (step, index) => {
    const action = nl.steps[index];
    return action === undefined ? [] : [{ ...step, action }];
  });
  return {
    ...definition,
    name: nl.name,
    why: nl.why,
    fix: { ...definition.fix, summary: nl.fix_summary, steps },
    verify: { ...definition.verify, expect: nl.verify_expect },
  };
};
