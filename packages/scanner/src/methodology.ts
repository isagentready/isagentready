/**
 * Port of `Isagentready.Scanning.Methodology`: the scoring metadata of each
 * checkpoint per methodology version, and the readiness profiles.
 *
 * Elixir distinguishes atom keys and atom values from string keys and string
 * values. Stored scans are JSON, so the port has only strings: a category, a
 * status and a profile are strings, and each input map has one key per field.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { round } from "./elixir.ts";
import { fieldOf, listOf, numberOrZero, truthyOr } from "./fields.ts";
import {
  type Applicability,
  type CheckpointDiagnostic,
  type CheckpointRule,
  contractDiagnostics,
  defineMethodology,
  gradeBands,
  type MethodologyRules,
  ruleApplies,
  type ScoreRole,
} from "./scoring.ts";

export type { Applicability, CheckpointDiagnostic, ScoreRole } from "./scoring.ts";

/** `@version`: the current methodology. */
export const methodologyVersion = "2026-10-30";

const scoringReformVersion = "2026-09-02";
const docsWebsiteApplicabilityVersion = "2026-10-30";

/** `@supported_versions`: every version whose stored reports this registry can still read. */
export const supportedVersions: ReadonlyArray<string> = [
  methodologyVersion,
  "2026-10-22",
  "2026-09-02",
  "2026-08-29",
  "2026-08-27",
  "2026-08-25",
  "2026-08-24",
];

/** One entry of `@updates`: the checkpoint changes of one version. */
export interface MethodologyUpdate {
  readonly version: string;
  readonly introduced: ReadonlyArray<string>;
  readonly revised: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<string>;
}

const words = (text: string): ReadonlyArray<string> =>
  Arr.filter(Str.split(text, " "), (word) => word !== "");

/** `@updates`, oldest first. */
export const methodologyUpdates: ReadonlyArray<MethodologyUpdate> = [
  {
    version: "2026-08-25",
    introduced: words("1.13 1.14 2.9 3.16 4.22 4.23 4.24"),
    revised: [],
    retired: [],
  },
  { version: "2026-08-27", introduced: [], revised: [], retired: words("4.2 4.8") },
  { version: "2026-08-29", introduced: [], revised: words("2.7 4.9 4.17"), retired: [] },
  {
    version: "2026-09-02",
    introduced: [],
    revised: words("1.1 1.2 1.6 1.9 1.10 2.3 2.8 2.9 3.2 3.3 3.4 3.7 3.9 3.10 4.23 4.24 5.7"),
    retired: words("2.5 3.8 3.16"),
  },
  {
    version: "2026-10-22",
    introduced: words("1.15 4.25 4.26 4.27 4.28 4.29 4.30"),
    revised: [],
    retired: [],
  },
  {
    version: "2026-10-30",
    introduced: [],
    revised: words("1.1 1.2 1.3 1.7 1.8 1.9 1.13 4.20 4.21 4.23 4.26 4.28 4.29 4.30 5.14"),
    retired: [],
  },
];

const retiredIds: ReadonlyArray<string> = words("2.5 3.8 3.16 4.2 4.8");

export const Profile = Schema.Literals([
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
]);
export type Profile = typeof Profile.Type;

/** `@profiles`, in output order. */
export const profiles: ReadonlyArray<Profile> = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
];

export type EvidenceTier = "standard" | "supported" | "emerging" | "experimental";
export type Maturity = "essential" | "recommended" | "emerging";

/** `checkpoint_metadata()`. */
export interface CheckpointMetadata {
  readonly evidence_tier: EvidenceTier;
  readonly profiles: ReadonlyArray<Profile>;
  readonly maturity: Maturity;
  readonly surfaces: ReadonlyArray<string>;
  readonly applicability: Applicability;
  readonly score_role: ScoreRole;
}

const stableTiers: ReadonlyArray<string> = ["standard", "supported", "emerging"];

const preReformCoreIds: ReadonlyArray<string> = words("1.6 1.9 2.5");

const preReformMetadata: ReadonlyMap<string, CheckpointMetadata> = new Map([
  [
    "4.23",
    {
      evidence_tier: "supported",
      profiles: ["api_tool_readiness"],
      score_role: "core",
      maturity: "recommended",
      surfaces: ["api"],
      applicability: "detected_surface",
    },
  ],
  [
    "4.24",
    {
      evidence_tier: "standard",
      profiles: ["api_tool_readiness"],
      score_role: "core",
      maturity: "recommended",
      surfaces: ["api", "mcp"],
      applicability: "detected_surface",
    },
  ],
  [
    "5.7",
    {
      evidence_tier: "standard",
      profiles: ["browser_agent_usability", "api_tool_readiness", "agentic_commerce"],
      score_role: "core",
      maturity: "essential",
      surfaces: ["website"],
      applicability: "always",
    },
  ],
]);

export const MethodologyCategory = Schema.Literals([
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
]);
export type MethodologyCategory = typeof MethodologyCategory.Type;

/** `@categories` of `Methodology`: the scored categories and training exposure. */
const methodologyCategories: ReadonlyArray<MethodologyCategory> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
];

export const CheckpointStatus = Schema.Literals(["pass", "partial", "fail", "skip"]);
export type CheckpointStatus = typeof CheckpointStatus.Type;

const checkpointStatuses: ReadonlyArray<CheckpointStatus> = ["pass", "partial", "fail", "skip"];

const commerceAnchors: ReadonlyArray<string> = words("4.12 4.13 4.14 4.15 4.16");

const essentialIds: ReadonlyArray<string> = words(
  "1.1 1.2 1.3 1.5 1.6 1.8 2.1 2.2 2.3 2.4 3.1 3.2 3.3 3.5 3.6 3.7 3.8 3.12 5.1 5.3 5.4 5.5 5.6 5.7 5.9",
);

const detectedSurfaces: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["4.1", ["mcp"]],
  ["4.2", ["api"]],
  ["4.3", ["api"]],
  ["4.4", ["api"]],
  ["4.5", ["api"]],
  ["4.6", ["api"]],
  ["4.7", ["mcp"]],
  ["4.8", ["api"]],
  ["4.9", ["mcp"]],
  ["4.10", ["api"]],
  ["4.11", ["api"]],
  ["4.12", ["commerce"]],
  ["4.13", ["commerce"]],
  ["4.14", ["commerce"]],
  ["4.15", ["commerce"]],
  ["4.16", ["commerce"]],
  ["4.17", ["api", "commerce"]],
  ["4.18", ["api"]],
  ["4.19", ["api"]],
  ["4.20", ["mcp"]],
  ["4.22", ["api"]],
  ["4.23", ["api"]],
  ["4.24", ["api", "mcp"]],
  ["4.25", ["mcp"]],
  ["4.27", ["commerce"]],
  ["4.29", ["api", "mcp", "commerce", "auth"]],
  ["4.30", ["website"]],
  ["5.7", ["api"]],
  ["5.10", ["auth"]],
  ["5.11", ["auth"]],
  ["5.12", ["auth"]],
  ["5.13", ["auth"]],
  ["5.14", ["auth"]],
]);

const expectedIds: ReadonlyArray<string> = words(
  Arr.join(
    [
      "1.1 1.2 1.3 1.4 1.5 1.6 1.7 1.8 1.9 1.10 1.11 1.12 1.13 1.14 1.15",
      "2.1 2.2 2.3 2.4 2.6 2.7 2.8 2.9",
      "3.1 3.2 3.3 3.4 3.5 3.6 3.7 3.9 3.10 3.11 3.12 3.13 3.14 3.15",
      "4.1 4.3 4.4 4.5 4.6 4.7 4.9 4.10 4.11 4.12 4.13 4.14 4.15 4.16 4.17 4.18 4.19 4.20 4.21",
      "4.22 4.23 4.24 4.25 4.26 4.27 4.28 4.29 4.30",
      "5.1 5.3 5.4 5.5 5.6 5.7 5.9 5.10 5.11 5.12 5.13 5.14",
      "1.error 2.error 3.error 4.error 5.error",
    ],
    " ",
  ),
);

type RegistryEntry = readonly [string, EvidenceTier, ReadonlyArray<Profile>];

const search = "ai_search_visibility";
const browser = "browser_agent_usability";
const api = "api_tool_readiness";
const commerce = "agentic_commerce";

/** `@checkpoint_registry`: the evidence tier and the profiles of each checkpoint. */
const registry: ReadonlyArray<RegistryEntry> = [
  ["1.1", "standard", [search]],
  ["1.2", "standard", [search]],
  ["1.3", "standard", [search]],
  ["1.4", "emerging", [search]],
  ["1.5", "standard", [search]],
  ["1.6", "emerging", [search]],
  ["1.7", "emerging", [search]],
  ["1.8", "standard", [search]],
  ["1.9", "emerging", [search, api]],
  ["1.10", "emerging", [search]],
  ["1.11", "emerging", [search]],
  ["1.12", "emerging", [search, api]],
  ["1.13", "standard", [search, browser, api]],
  ["1.14", "emerging", [api]],
  ["1.15", "emerging", [search, commerce]],
  ["2.1", "standard", [search]],
  ["2.2", "standard", [search]],
  ["2.3", "standard", [search, commerce]],
  ["2.4", "standard", [search]],
  ["2.5", "standard", [search]],
  ["2.6", "standard", [search]],
  ["2.7", "standard", [search]],
  ["2.8", "standard", [search]],
  ["2.9", "standard", [search, commerce]],
  ["3.1", "standard", [search, browser]],
  ["3.2", "standard", [search, browser]],
  ["3.3", "standard", [search, browser]],
  ["3.4", "standard", [browser]],
  ["3.5", "standard", [search, browser]],
  ["3.6", "standard", [search, browser]],
  ["3.7", "standard", [search, browser]],
  ["3.8", "standard", [search, browser]],
  ["3.9", "standard", [browser]],
  ["3.10", "standard", [browser]],
  ["3.11", "standard", [browser]],
  ["3.12", "standard", [search, browser]],
  ["3.13", "standard", [browser]],
  ["3.14", "standard", [browser]],
  ["3.15", "standard", [browser]],
  ["3.16", "standard", [search, browser]],
  ["4.1", "experimental", [browser, api]],
  ["4.2", "experimental", [api]],
  ["4.3", "emerging", [api]],
  ["4.4", "emerging", [api]],
  ["4.5", "standard", [api, commerce]],
  ["4.6", "experimental", [api]],
  ["4.7", "experimental", [browser, api]],
  ["4.8", "experimental", [api]],
  ["4.9", "experimental", [browser, api]],
  ["4.10", "emerging", [api]],
  ["4.11", "emerging", [api]],
  ["4.12", "experimental", [commerce]],
  ["4.13", "experimental", [commerce]],
  ["4.14", "experimental", [commerce]],
  ["4.15", "experimental", [commerce]],
  ["4.16", "experimental", [commerce]],
  ["4.17", "standard", [api, commerce]],
  ["4.18", "emerging", [api]],
  ["4.19", "supported", [api]],
  ["4.20", "supported", [api]],
  ["4.21", "emerging", [api]],
  ["4.22", "supported", [api, commerce]],
  ["4.23", "emerging", [api]],
  ["4.24", "emerging", [api]],
  ["4.25", "emerging", [api]],
  ["4.26", "experimental", [search, api]],
  ["4.27", "experimental", [commerce]],
  ["4.28", "emerging", [api]],
  ["4.29", "emerging", [api, commerce]],
  ["4.30", "emerging", [api]],
  ["5.1", "standard", [browser, api, commerce]],
  ["5.3", "standard", [browser, api, commerce]],
  ["5.4", "standard", [browser, api, commerce]],
  ["5.5", "standard", [browser, api, commerce]],
  ["5.6", "standard", [browser, api, commerce]],
  ["5.7", "emerging", [api]],
  ["5.9", "standard", [browser, api, commerce]],
  ["5.10", "experimental", [api, commerce]],
  ["5.11", "experimental", [browser, commerce]],
  ["5.12", "standard", [api, commerce]],
  ["5.13", "emerging", [api, commerce]],
  ["5.14", "standard", [api, commerce]],
  ["1.error", "experimental", []],
  ["2.error", "experimental", []],
  ["3.error", "experimental", []],
  ["4.error", "experimental", []],
  ["5.error", "experimental", []],
];

const scoreRoleOf = (tier: EvidenceTier): ScoreRole => {
  switch (tier) {
    case "standard":
    case "supported":
      return "core";
    case "emerging":
      return "bonus";
    case "experimental":
      return "informational";
    default: {
      const exhaustive: never = tier;
      return exhaustive;
    }
  }
};

const maturityOf = (id: string, role: ScoreRole): Maturity =>
  role !== "core" ? "emerging" : Arr.contains(essentialIds, id) ? "essential" : "recommended";

/** `@checkpoints`: the registry with the derived score role, maturity and applicability. */
const checkpointMap: ReadonlyMap<string, CheckpointMetadata> = new Map(
  Arr.map(registry, ([id, tier, mapped]): readonly [string, CheckpointMetadata] => {
    const role = scoreRoleOf(tier);
    const surfaces = detectedSurfaces.get(id);
    return [
      id,
      {
        evidence_tier: tier,
        profiles: mapped,
        maturity: maturityOf(id, role),
        surfaces: surfaces ?? ["website"],
        applicability: surfaces === undefined ? "always" : "detected_surface",
        score_role: role,
      },
    ];
  }),
);

/** `checkpoints/0`: the metadata of each registered checkpoint id under the current version. */
export const checkpoints = (): ReadonlyMap<string, CheckpointMetadata> => checkpointMap;

/** True when the registry has the id (`Map.has_key?(Methodology.checkpoints(), id)`). */
export const isRegisteredCheckpoint = (id: unknown): id is string =>
  typeof id === "string" && checkpointMap.has(id);

/** `scanner_checkpoint_ids/0`: the ids that the current scanner emits. */
export const scannerCheckpointIds = (): ReadonlyArray<string> => expectedIds;

/** `retired_checkpoint_ids/0`. */
export const retiredCheckpointIds = (): ReadonlyArray<string> => retiredIds;

/** `validate_version/1`. */
export const isSupportedVersion = (version: unknown): version is string =>
  typeof version === "string" && Arr.contains(supportedVersions, version);

/** `{:error, :unsupported_methodology_version}`. */
export class UnsupportedMethodologyVersion extends Schema.TaggedError<UnsupportedMethodologyVersion>()(
  "@isagentready/scanner/UnsupportedMethodologyVersion",
  { version: Schema.Unknown },
) {}

/** The `ArgumentError` of `normalize_category!/1`. */
export class UnknownCategory extends Schema.TaggedError<UnknownCategory>()(
  "@isagentready/scanner/UnknownCategory",
  { category: Schema.Unknown },
) {}

/** The `ArgumentError` of `normalize_checkpoint_status!/1`. */
export class UnknownCheckpointStatus extends Schema.TaggedError<UnknownCheckpointStatus>()(
  "@isagentready/scanner/UnknownCheckpointStatus",
  { status: Schema.Unknown },
) {}

/** `validate_version/1`. */
export const validateVersion = (
  version: unknown,
): Result.Result<string, UnsupportedMethodologyVersion> =>
  isSupportedVersion(version)
    ? Result.succeed(version)
    : Result.fail(new UnsupportedMethodologyVersion({ version }));

/** `updates_between/2`: the checkpoint changes after `from` up to and including `to`. */
export const updatesBetween = (
  from: unknown,
  to: unknown,
): {
  readonly introduced: ReadonlyArray<string>;
  readonly revised: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<string>;
} => {
  if (typeof from !== "string" || typeof to !== "string") {
    return { introduced: [], revised: [], retired: [] };
  }
  const selected = Arr.filter(
    methodologyUpdates,
    (update) => update.version > from && update.version <= to,
  );
  return {
    introduced: Arr.dedupe(Arr.flatMap(selected, (update) => update.introduced)),
    revised: Arr.dedupe(Arr.flatMap(selected, (update) => update.revised)),
    retired: Arr.dedupe(Arr.flatMap(selected, (update) => update.retired)),
  };
};

/** The version that first lists a checkpoint as introduced or retired, by id. */
const firstUpdate = (
  pick: (update: MethodologyUpdate) => ReadonlyArray<string>,
): ReadonlyMap<string, string> => {
  const found = new Map<string, string>();
  for (const update of methodologyUpdates) {
    for (const id of pick(update)) {
      if (!found.has(id)) {
        found.set(id, update.version);
      }
    }
  }
  return found;
};

const introducedVersions = firstUpdate((update) => update.introduced);
const retiredVersions = firstUpdate((update) => update.retired);

const introducedAt = (id: string): string | undefined => introducedVersions.get(id);

const retiredAt = (id: string): string | undefined => retiredVersions.get(id);

/** `active_checkpoint?/2`: the checkpoint is registered and active in the version. */
export const isActiveCheckpoint = (id: unknown, version: unknown): id is string => {
  if (!isRegisteredCheckpoint(id) || !isSupportedVersion(version)) {
    return false;
  }
  const introduced = introducedAt(id);
  const retired = retiredAt(id);
  return (
    (introduced === undefined || version >= introduced) &&
    (retired === undefined || version < retired)
  );
};

/** `checkpoint_category/1`: the scored category that owns a checkpoint id. */
export const checkpointCategory = (id: unknown): MethodologyCategory | null => {
  if (typeof id !== "string") {
    return null;
  }
  if (Str.startsWith(id, "1.")) {
    return "discovery";
  }
  if (Str.startsWith(id, "2.")) {
    return "structured_data";
  }
  if (Str.startsWith(id, "3.")) {
    return "semantics";
  }
  if (Str.startsWith(id, "4.")) {
    return "agent_protocols";
  }
  return Str.startsWith(id, "5.") ? "security" : null;
};

/** `normalize_category!/1`, without the raise. */
export const normalizeMethodologyCategory = (
  category: unknown,
): Result.Result<MethodologyCategory, UnknownCategory> => {
  const found = Arr.findFirst(methodologyCategories, (known) => known === category);
  return found._tag === "Some"
    ? Result.succeed(found.value)
    : Result.fail(new UnknownCategory({ category }));
};

const isErrorId = (id: unknown): boolean => typeof id === "string" && Str.endsWith(id, ".error");

/** `active_scanner_checkpoint_ids/2`: the non-diagnostic ids of one category in a version, sorted. */
export const activeScannerCheckpointIds = (
  category: MethodologyCategory,
  version: string,
): ReadonlyArray<string> => {
  if (!isSupportedVersion(version)) {
    return [];
  }
  const key = `${version}|${category}`;
  const cached = scannerIdCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const ids = Arr.filter(
    [...checkpointMap.keys()],
    (id) =>
      isActiveCheckpoint(id, version) && !isErrorId(id) && checkpointCategory(id) === category,
  ).sort();
  scannerIdCache.set(key, ids);
  return ids;
};

/** The answers of `activeScannerCheckpointIds`. The tables do not change, so an answer never expires. */
const scannerIdCache = new Map<string, ReadonlyArray<string>>();

/**
 * `exact_scanner_checkpoint_contract?/3`: under the current version, the
 * category evidence holds each scanner checkpoint of the category once. A
 * diagnostic `.error` id satisfies the contract. Other versions always pass.
 */
export const isExactScannerCheckpointContract = (
  category: MethodologyCategory,
  ids: ReadonlyArray<unknown>,
  version: string,
): boolean => {
  if (version !== methodologyVersion || Arr.some(ids, isErrorId)) {
    return true;
  }
  const expected = activeScannerCheckpointIds(category, version);
  const seen = new Set<unknown>(ids);
  return (
    ids.length === expected.length &&
    seen.size === ids.length &&
    Arr.every(expected, (id) => seen.has(id)) &&
    Arr.every(ids, (id) => checkpointCategory(id) === category)
  );
};

/**
 * `scanner_checkpoint_contract_diagnostics/3`: duplicate and foreign
 * checkpoint ids under the current version. Other versions give none.
 */
export const scannerCheckpointContractDiagnostics = (
  category: MethodologyCategory,
  ids: ReadonlyArray<unknown>,
  version: string,
): ReadonlyArray<CheckpointDiagnostic> =>
  isSupportedVersion(version) ? contractDiagnostics(elixirRules(version), category, ids) : [];

/**
 * The order in which the map of `Enum.group_by/2` iterates the category
 * atoms in `Scoring.missing_checkpoint_diagnostics/2`. It decides the order of
 * the `missing_checkpoint_evidence` diagnostics. `scoring-oracle.exs`
 * measured it in the Docker image of the application (Elixir 1.20, OTP 28),
 * and the property test checks it.
 */
const missingEvidenceOrder: ReadonlyArray<MethodologyCategory> = [
  "agent_protocols",
  "discovery",
  "security",
  "semantics",
  "structured_data",
];

/** `Scoring.@categories` and `Scoring.@category_weights`. */
const scoredCategoryRules = [
  { id: "discovery", weight: 0.3 },
  { id: "structured_data", weight: 0.2 },
  { id: "semantics", weight: 0.2 },
  { id: "agent_protocols", weight: 0.15 },
  { id: "security", weight: 0.15 },
] as const;

const checkpointRuleOf = (id: string, version: string): CheckpointRule | undefined => {
  const metadata = isActiveCheckpoint(id, version) ? checkpointMetadata(id, version) : undefined;
  const category = checkpointCategory(id);
  return metadata === undefined || category === null
    ? undefined
    : {
        category,
        score_role: metadata.score_role,
        applicability: metadata.applicability,
        surfaces: metadata.surfaces,
      };
};

const buildElixirRules = (version: string): MethodologyRules => {
  const rules = new Map(
    Arr.flatMap([...checkpointMap.keys()], (id) => {
      const rule = checkpointRuleOf(id, version);
      return rule === undefined ? [] : [[id, rule] as const];
    }),
  );
  const contractIds = new Map<string, ReadonlyArray<string>>(
    Arr.map(
      missingEvidenceOrder,
      (category) => [category, activeScannerCheckpointIds(category, version)] as const,
    ),
  );
  return defineMethodology({
    version,
    categories: scoredCategoryRules,
    gradeBands,
    checkpoints: rules,
    isKnownCheckpoint: isRegisteredCheckpoint,
    // Elixir checks the scanner contract only for its newest version.
    contract:
      version === methodologyVersion
        ? { order: missingEvidenceOrder, ids: (category) => contractIds.get(category) ?? [] }
        : null,
  });
};

// Built on first use: the tables above must be ready, and each version is built once.
const elixirRulesByVersion = new Map<string, MethodologyRules>();

/**
 * The scoring rules of an Elixir methodology version (2026-08-24 to
 * 2026-10-30): five weighted categories, the weighted average of the
 * applicable category percentages, the rounding that reserves 100 for a
 * perfect score, and the grade bands of `Scoring`.
 */
export const elixirRules = (version: string): MethodologyRules => {
  const cached = elixirRulesByVersion.get(version);
  if (cached !== undefined) {
    return cached;
  }
  const built = buildElixirRules(version);
  elixirRulesByVersion.set(version, built);
  return built;
};

/** `profile_label/1`. */
export const profileLabel = (profile: Profile): string => {
  switch (profile) {
    case "ai_search_visibility":
      return "AI search visibility";
    case "browser_agent_usability":
      return "Browser agent usability";
    case "api_tool_readiness":
      return "API and tool readiness";
    case "agentic_commerce":
      return "Agentic commerce";
    default: {
      const exhaustive: never = profile;
      return exhaustive;
    }
  }
};

/** `stored_profile/2`: a profile result from a stored snapshot, or `null`. */
export const storedProfile = (results: unknown, profile: Profile): unknown =>
  fieldOf(results, profile);

/** `checkpoint_metadata!/1,2`: the metadata of a checkpoint under a version, or `undefined`. */
export const checkpointMetadata = (
  id: unknown,
  version: string = methodologyVersion,
): CheckpointMetadata | undefined => {
  if (typeof id !== "string") {
    return undefined;
  }
  const metadata = checkpointMap.get(id);
  if (metadata === undefined || version === methodologyVersion) {
    return metadata;
  }
  if (!isSupportedVersion(version)) {
    return undefined;
  }
  if (id === "4.30" && version < docsWebsiteApplicabilityVersion) {
    return { ...metadata, surfaces: ["api", "mcp"] };
  }
  const historical = preReformMetadata.get(id);
  if (version < scoringReformVersion && historical !== undefined) {
    return historical;
  }
  if (version < scoringReformVersion && Arr.contains(preReformCoreIds, id)) {
    return {
      ...metadata,
      evidence_tier: "standard",
      score_role: "core",
      maturity: Arr.contains(essentialIds, id) ? "essential" : "recommended",
    };
  }
  return metadata;
};

/** `score_role/2`. */
export const scoreRole = (id: string, version: string): ScoreRole | undefined =>
  checkpointMetadata(id, version)?.score_role;

/** `applicable?/3`: the checkpoint belongs in a score denominator for the detected surfaces. */
export const isApplicable = (
  metadata: CheckpointMetadata,
  surfaces: ReadonlyArray<string>,
  status: unknown,
): boolean => ruleApplies(metadata, surfaces, status);

/** `stable_evidence_tier?/1`. */
export const isStableEvidenceTier = (tier: unknown): boolean =>
  typeof tier === "string" && Arr.contains(stableTiers, tier);

/** `stable_checkpoint?/2`. */
export const isStableCheckpoint = (id: unknown, profile: unknown): boolean => {
  if (typeof id !== "string" || !Arr.contains(expectedIds, id)) {
    return false;
  }
  const metadata = checkpointMap.get(id);
  return (
    metadata !== undefined &&
    isStableEvidenceTier(metadata.evidence_tier) &&
    Arr.some(metadata.profiles, (mapped) => mapped === profile)
  );
};

/** The `ArgumentError` of `validate!/0`. */
export class InvalidMethodologyRegistry extends Schema.TaggedError<InvalidMethodologyRegistry>()(
  "@isagentready/scanner/InvalidMethodologyRegistry",
  { message: Schema.String },
) {}

/** `validate!/0`: the registry matches the scanner contract. */
export const validateRegistry = (
  registryMap: ReadonlyMap<
    string,
    { readonly evidence_tier: string; readonly profiles: ReadonlyArray<string> }
  > = checkpointMap,
): Result.Result<void, InvalidMethodologyRegistry> => {
  const keys = new Set(registryMap.keys());
  const expected = new Set([...expectedIds, ...retiredIds]);
  if (keys.size !== expected.size || !Arr.every([...expected], (id) => keys.has(id))) {
    return Result.fail(
      new InvalidMethodologyRegistry({
        message: "checkpoint registry does not match the scanner contract",
      }),
    );
  }
  for (const [id, metadata] of registryMap) {
    if (
      !Arr.contains(["standard", "supported", "emerging", "experimental"], metadata.evidence_tier)
    ) {
      return Result.fail(
        new InvalidMethodologyRegistry({ message: `invalid evidence tier for ${id}` }),
      );
    }
    if (
      !Arr.every(metadata.profiles, (profile) => Arr.some(profiles, (known) => known === profile))
    ) {
      return Result.fail(
        new InvalidMethodologyRegistry({ message: `invalid profile mapping for ${id}` }),
      );
    }
  }
  return Result.void;
};

/** `profile_requires_category?/3`: the profile depends on stable-core evidence from the category. */
export const profileRequiresCategory = (
  profile: unknown,
  category: unknown,
  version: string,
): boolean => {
  if (!isSupportedVersion(version)) {
    return false;
  }
  const foundProfile = Arr.findFirst(profiles, (known) => known === profile);
  const foundCategory = Arr.findFirst(methodologyCategories, (known) => known === category);
  if (foundProfile._tag === "None" || foundCategory._tag === "None") {
    return false;
  }
  const key = `${version}|${foundProfile.value}|${foundCategory.value}`;
  const cached = requirementCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const required = Arr.some([...checkpointMap.keys()], (id) => {
    if (!isActiveCheckpoint(id, version)) {
      return false;
    }
    const metadata = checkpointMetadata(id, version);
    return (
      metadata !== undefined &&
      metadata.score_role === "core" &&
      Arr.contains(metadata.profiles, foundProfile.value) &&
      checkpointCategory(id) === foundCategory.value
    );
  });
  requirementCache.set(key, required);
  return required;
};

/** The answers of `profileRequiresCategory`. The tables do not change, so an answer never expires. */
const requirementCache = new Map<string, boolean>();

/** A category result as `profile_scores/2` reads it: a fresh result or a stored JSON map. */
export interface ProfileCategoryInput {
  readonly category?: unknown;
  readonly checkpoints?: unknown;
  readonly available?: unknown;
  readonly completeness?: unknown;
  readonly [key: string]: unknown;
}

/** One profile result (`score_profile/2`, plus the unavailable fields). */
export interface ProfileScore {
  readonly score: number | null;
  readonly applicable_score: number;
  readonly applicable_max_score: number;
  readonly applicable: boolean;
  readonly methodology_version: string;
  readonly complete?: false;
  readonly unavailable_categories?: ReadonlyArray<string>;
}

export type ProfileScores = Readonly<Record<Profile, ProfileScore>>;

export interface ProfileScoreOptions {
  readonly methodologyVersion?: string;
  readonly includeExperimental?: boolean;
  readonly unavailableCategories?: ReadonlyArray<unknown>;
}

interface EnrichedCheckpoint {
  readonly id: string;
  readonly status: CheckpointStatus;
  readonly score: number;
  readonly max_score: number;
  readonly evidence_tier: EvidenceTier;
  readonly profiles: ReadonlyArray<Profile>;
}

/**
 * `field/2` of `Methodology`: `Map.get(value, key) || Map.get(value, to_string(key))`.
 * A stored JSON map has one key, so the result is the value of that key.
 */
const field = fieldOf;

/** `checkpoint_id/1` of `Methodology`: `checkpoint_id` before `id`. */
const profileCheckpointId = (checkpoint: unknown): unknown =>
  truthyOr(checkpoint, "checkpoint_id", field(checkpoint, "id"));

const normalizeStatus = (
  status: unknown,
): Result.Result<CheckpointStatus, UnknownCheckpointStatus> => {
  const found = Arr.findFirst(checkpointStatuses, (known) => known === status);
  return found._tag === "Some"
    ? Result.succeed(found.value)
    : Result.fail(new UnknownCheckpointStatus({ status }));
};

const isCategoryIncomplete = (
  category: ProfileCategoryInput,
  name: MethodologyCategory,
  version: string,
): boolean => {
  const checkpointList = listOf(field(category, "checkpoints"));
  const ids = Arr.map(checkpointList, profileCheckpointId);
  const checkerFailed = Arr.some(ids, isErrorId);
  const invalidContract = !checkerFailed && !isExactScannerCheckpointContract(name, ids, version);
  return (
    category.available === false ||
    field(category, "completeness") === "incomplete" ||
    checkerFailed ||
    invalidContract ||
    Arr.some(ids, (id) => !isActiveCheckpoint(id, version))
  );
};

const scoreProfile = (
  relevant: ReadonlyArray<EnrichedCheckpoint>,
  version: string,
): ProfileScore => {
  const earned = Arr.reduce(relevant, 0, (sum, checkpoint) => sum + checkpoint.score);
  const maximum = Arr.reduce(relevant, 0, (sum, checkpoint) => sum + checkpoint.max_score);
  return {
    score: maximum > 0 ? round((earned / maximum) * 100) : null,
    applicable_score: earned,
    applicable_max_score: maximum,
    applicable: maximum > 0,
    methodology_version: version,
  };
};

const isProfileApplicable = (checkpoint: EnrichedCheckpoint): boolean =>
  checkpoint.status !== "skip" && checkpoint.max_score > 0;

export type ProfileScoreError =
  | UnsupportedMethodologyVersion
  | UnknownCategory
  | UnknownCheckpointStatus;

const collectCategories = (
  categories: ReadonlyArray<ProfileCategoryInput>,
): Result.Result<
  ReadonlyArray<readonly [ProfileCategoryInput, MethodologyCategory]>,
  UnknownCategory
> =>
  Result.all(
    Arr.map(categories, (category) =>
      Result.map(
        normalizeMethodologyCategory(field(category, "category")),
        (name) => [category, name] as const,
      ),
    ),
  );

const enrichCheckpoints = (
  named: ReadonlyArray<readonly [ProfileCategoryInput, MethodologyCategory]>,
  version: string,
): Result.Result<ReadonlyArray<EnrichedCheckpoint>, UnknownCheckpointStatus> =>
  Result.all(
    Arr.flatMap(named, ([category, name]) =>
      name === "training_exposure"
        ? []
        : Arr.flatMap(listOf(field(category, "checkpoints")), (checkpoint) => {
            const id = profileCheckpointId(checkpoint);
            const metadata = checkpointMetadata(id, version);
            if (!isActiveCheckpoint(id, version) || metadata === undefined) {
              return [];
            }
            return [
              Result.map(
                normalizeStatus(field(checkpoint, "status")),
                (status): EnrichedCheckpoint => ({
                  id,
                  status,
                  score: numberOrZero(field(checkpoint, "score")),
                  max_score: numberOrZero(field(checkpoint, "max_score")),
                  evidence_tier: metadata.evidence_tier,
                  profiles: metadata.profiles,
                }),
              ),
            ];
          }),
    ),
  );

/**
 * `profile_scores/2`: the score of each readiness profile from the mapped
 * checkpoint points. Experimental evidence counts only with
 * `includeExperimental`. A profile that depends on an unavailable category
 * gets `score: null`.
 */
export const profileScores = (
  categories: ReadonlyArray<ProfileCategoryInput>,
  options: ProfileScoreOptions = {},
): Result.Result<ProfileScores, ProfileScoreError> => {
  const version = options.methodologyVersion ?? methodologyVersion;
  if (!isSupportedVersion(version)) {
    return Result.fail(new UnsupportedMethodologyVersion({ version }));
  }
  const explicit = Result.all(
    Arr.map(options.unavailableCategories ?? [], normalizeMethodologyCategory),
  );
  if (Result.isFailure(explicit)) {
    return Result.fail(explicit.failure);
  }
  const named = collectCategories(categories);
  if (Result.isFailure(named)) {
    return Result.fail(named.failure);
  }
  const inferred = Arr.flatMap(named.success, ([category, name]) =>
    name !== "training_exposure" && isCategoryIncomplete(category, name, version) ? [name] : [],
  );
  const unavailable = Arr.dedupe([...explicit.success, ...inferred]);
  const enriched = enrichCheckpoints(named.success, version);
  if (Result.isFailure(enriched)) {
    return Result.fail(enriched.failure);
  }
  const checkpointsList = enriched.success;
  const commerceApplicable = Arr.some(
    checkpointsList,
    (checkpoint) => Arr.contains(commerceAnchors, checkpoint.id) && isProfileApplicable(checkpoint),
  );
  const includeExperimental = options.includeExperimental === true;
  const scoreFor = (profile: Profile): ProfileScore => {
    const relevant =
      profile === "agentic_commerce" && !commerceApplicable
        ? []
        : Arr.filter(
            checkpointsList,
            (checkpoint) =>
              Arr.contains(checkpoint.profiles, profile) &&
              (includeExperimental || isStableEvidenceTier(checkpoint.evidence_tier)) &&
              isProfileApplicable(checkpoint),
          );
    const missing = Arr.filter(unavailable, (category) =>
      profileRequiresCategory(profile, category, version),
    );
    const scored = scoreProfile(relevant, version);
    return missing.length === 0
      ? scored
      : { ...scored, score: null, complete: false, unavailable_categories: missing };
  };
  return Result.succeed({
    ai_search_visibility: scoreFor("ai_search_visibility"),
    browser_agent_usability: scoreFor("browser_agent_usability"),
    api_tool_readiness: scoreFor("api_tool_readiness"),
    agentic_commerce: scoreFor("agentic_commerce"),
  });
};
