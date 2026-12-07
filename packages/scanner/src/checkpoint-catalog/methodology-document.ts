/**
 * Port of `Isagentready.Scanning.CheckpointCatalog.MethodologyDocument`: the
 * two public methodology documents.
 *
 * - The spec document: stages, the strength rule, evidence types, the AR
 *   practices, the changelog and the definitions. It holds no weights and no
 *   points.
 * - The scoring document: category weights, points per checkpoint, score
 *   roles and grade bands.
 *
 * The documents stay separate, so the spec can change without a score
 * change, and the reverse.
 */
import * as Arr from "effect/Array";
import { categoryWeights } from "../checkpoint.ts";
import { gradeBands } from "../scoring.ts";
import type { Definition } from "./definition.ts";
import { evidenceTypes } from "./loader.ts";

const specUrl = "https://www.agentready.org/";
const specLicense = "MIT";

/** `@strength_rule`. */
export const strengthRule =
  "strength preserves the checkpoint priority: full relations use the strongest mapped AR level; other priorities use IsAgentReady maturity. strength_source identifies that origin; ar_strengths gives each practice's normative level. A relation is not complete verification or conformance.";

/** `@stages`. */
export const specStages: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly summary: string;
}> = [
  {
    id: "find",
    name: "Find",
    summary: "Agents can reach the site and discover its pages and machine-readable entry points.",
  },
  {
    id: "read",
    name: "Read",
    summary:
      "Agents can fetch and parse the content without JavaScript, with real status codes and clear structure.",
  },
  {
    id: "act",
    name: "Act",
    summary:
      "Agents can do tasks through forms, APIs, MCP, authentication and payments that they can finish.",
  },
];

const scoreRoles = {
  core: "Counts in the overall score, the letter grade and the rankings.",
  bonus: "Shows progress in score_components. It never changes the overall score.",
  informational: "Shows evidence only. It never changes a score.",
};

export interface SpecDocumentData {
  readonly supported_versions: ReadonlyArray<string>;
  readonly spec_version: string;
  readonly ar_practices: ReadonlyArray<unknown>;
  readonly changelog: ReadonlyArray<unknown>;
  readonly checkpoints: ReadonlyArray<Definition>;
}

/** `spec/2`: the spec document of a version. */
export const specDocument = (
  version: string,
  data: SpecDocumentData,
): Readonly<Record<string, unknown>> => ({
  version,
  supported_versions: data.supported_versions,
  spec_alignment: { agentready_spec: data.spec_version, url: specUrl, license: specLicense },
  stages: specStages,
  strength_rule: strengthRule,
  evidence_types: evidenceTypes,
  ar_practices: data.ar_practices,
  changelog: data.changelog,
  scoring: { href: `/api/v2/methodology/${version}/scoring` },
  checkpoints: data.checkpoints,
});

/** One checkpoint of the scoring document. */
export interface ScoringDocumentCheckpoint {
  readonly id: string;
  readonly legacy_id: string;
  readonly category: string;
  readonly max_score: number | null;
  readonly score_role: string;
  readonly evidence_tier: string | null;
  readonly maturity: string | null;
}

export interface ScoringDocument {
  readonly version: string;
  readonly spec: { readonly href: string };
  readonly category_weights: Readonly<Record<string, number>>;
  readonly grade_bands: ReadonlyArray<{ readonly min_score: number; readonly grade: string }>;
  readonly score_roles: Readonly<Record<string, string>>;
  readonly checkpoints: ReadonlyArray<ScoringDocumentCheckpoint>;
}

/** `scoring/3`: the scoring document of a version. */
export const scoringDocument = (
  version: string,
  definitions: ReadonlyArray<Definition>,
  maxScores: ReadonlyMap<string, number>,
): ScoringDocument => ({
  version,
  spec: { href: `/api/v2/methodology/${version}` },
  category_weights: categoryWeights,
  grade_bands: Arr.map(gradeBands, ([minScore, grade]) => ({ min_score: minScore, grade })),
  score_roles: scoreRoles,
  checkpoints: Arr.map(definitions, (definition) => ({
    id: definition.id,
    legacy_id: definition.legacy_id,
    category: definition.category,
    max_score: maxScores.get(definition.legacy_id) ?? null,
    score_role: definition.score_role,
    evidence_tier: definition.evidence_tier,
    maturity: definition.maturity,
  })),
});
