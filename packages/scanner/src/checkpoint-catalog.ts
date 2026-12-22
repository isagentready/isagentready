/**
 * Port of `Isagentready.Scanning.CheckpointCatalog`: the single source of
 * per-checkpoint spec metadata.
 *
 * The catalog reads the files of `priv/methodology` (`checkpoint-catalog/data.ts`):
 *
 * - `checkpoints/<stable-id>.json`: one definition per checkpoint, also for
 *   retired checkpoints.
 * - `versions/<version>.json`: the changelog note and the maximum points per
 *   checkpoint of one methodology version.
 * - `ar_practices.json`: the practices of the agentready.org spec.
 *
 * The spec fields (`stage`, `strength`, `evidence_type`, `ar_practice_ids`)
 * never change a score. The scoring metadata comes from `methodology.ts`.
 *
 * Elixir reads the public host from the site configuration and the benchmark
 * rows from the database. The port takes both from the caller
 * (`makeCheckpointCatalog`).
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Aggregate } from "./checkpoint-catalog/aggregate.ts";
import { arPracticesFile, checkpointFiles, versionFiles } from "./checkpoint-catalog/data.ts";
import {
  buildDefinition,
  type Definition,
  takeStrengths,
} from "./checkpoint-catalog/definition.ts";
import {
  type ArPractice,
  type CatalogFileInvalid,
  type DataFile,
  loadArPractices,
  loadCheckpoints,
  loadVersions,
  type RawDefinition,
  type Strength,
  type VersionNote,
} from "./checkpoint-catalog/loader.ts";
import {
  scoringDocument,
  type ScoringDocument,
  specDocument,
} from "./checkpoint-catalog/methodology-document.ts";
import { buildResult, type CheckpointResult } from "./checkpoint-catalog/result.ts";
import { methodologyVersion } from "./methodology.ts";

/** The validated data files. */
export interface CatalogData {
  readonly specVersion: string;
  readonly practices: ReadonlyArray<ArPractice>;
  readonly definitions: ReadonlyArray<RawDefinition>;
  readonly notes: ReadonlyArray<VersionNote>;
}

/** Loads and validates the three kinds of data files. */
export const loadCatalogData = (files: {
  readonly arPractices: DataFile;
  readonly checkpoints: ReadonlyArray<DataFile>;
  readonly versions: ReadonlyArray<DataFile>;
}): Result.Result<CatalogData, CatalogFileInvalid> =>
  Result.gen(function* () {
    const ar = yield* loadArPractices(files.arPractices);
    const definitions = yield* loadCheckpoints(files.checkpoints, ar.practices);
    const notes = yield* loadVersions(
      files.versions,
      Arr.map(definitions, (definition) => definition.legacy_id),
    );
    return { specVersion: ar.spec_version, practices: ar.practices, definitions, notes };
  });

/** The load result of the shipped files. A unit test asserts that it succeeds. */
export const shippedCatalogData = loadCatalogData({
  arPractices: arPracticesFile,
  checkpoints: checkpointFiles,
  versions: versionFiles,
});

/**
 * The shipped catalog. Elixir stops the build when a data file is invalid.
 * The port stops at module load: an invalid file must never give a partial
 * catalog. The unit tests load this module first.
 */
const data: CatalogData = Result.getOrThrowWith(shippedCatalogData, (error) => error);

/** The failed lookup of `lookup` (`fetch/2`), `methodology/1` and `scoring/1`. */
export class CatalogLookupFailed extends Schema.TaggedError<CatalogLookupFailed>()(
  "@isagentready/scanner/CatalogLookupFailed",
  { reason: Schema.Literals(["not_found", "not_in_version", "unknown_version"]) },
) {}

export interface ListOptions {
  readonly version?: string | null;
  readonly stage?: string | null;
  readonly strength?: string | null;
  readonly category?: string | null;
  readonly ar?: string | null;
  readonly includeRetired?: boolean;
}

/** A changelog entry: the version note with stable ids. */
export interface ChangelogEntry {
  readonly version: string;
  readonly date: string;
  readonly summary: string;
  readonly introduced: ReadonlyArray<string>;
  readonly revised: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<string>;
  readonly i18n: VersionNote["i18n"];
}

export interface CatalogOptions {
  /** The public host of the site (`SiteConfig.get!(:isagentready).host`). */
  readonly host: string;
  /** The benchmark aggregate of a legacy id (`Aggregate.for_legacy_id/1`). Default: none. */
  readonly aggregate?: (legacyId: string) => Aggregate | null;
}

const byId: ReadonlyMap<string, RawDefinition> = new Map(
  Arr.map(data.definitions, (definition) => [definition.id, definition] as const),
);
const idByLegacy: ReadonlyMap<string, string> = new Map(
  Arr.map(data.definitions, (definition) => [definition.legacy_id, definition.id] as const),
);
const arStrengths: ReadonlyMap<string, Strength> = new Map(
  Arr.map(data.practices, (practice) => [practice.id, practice.strength] as const),
);

/** `versions/0`: the methodology versions with version notes, newest first. */
export const catalogVersions: ReadonlyArray<string> = Arr.map(data.notes, (note) => note.version);

/** `known_version?/1`. */
export const isKnownVersion = (version: unknown): version is string =>
  typeof version === "string" && Arr.contains(catalogVersions, version);

/** `raw_definitions/0`. */
export const rawDefinitions = (): ReadonlyArray<RawDefinition> => data.definitions;

/** `ar_spec_version/0`. */
export const arSpecVersion = (): string => data.specVersion;

/** `ar_strengths/1`: the normative AR level of each known practice id. */
export const arStrengthsOf = (ids: ReadonlyArray<string>): Readonly<Record<string, Strength>> =>
  takeStrengths(ids, arStrengths);

/** `raw_definition/1`: by stable id or by legacy id. */
const rawDefinition = (id: unknown): RawDefinition | undefined => {
  if (typeof id !== "string") {
    return undefined;
  }
  const stable = idByLegacy.get(id);
  return byId.get(id) ?? (stable === undefined ? undefined : byId.get(stable));
};

/** `stable_id/1`. */
export const stableId = (id: unknown): string | null => rawDefinition(id)?.id ?? null;

/** `listed?/3`. */
const isListed = (raw: RawDefinition, version: string, includeRetired: boolean): boolean => {
  const { introduced, retired } = raw.lifecycle;
  return introduced <= version && (retired === null || version < retired || includeRetired);
};

/** One filter of `matches?/2`: no filter, or an equal value. */
const optionMatches = (expected: string | null | undefined, actual: unknown): boolean =>
  expected === undefined || expected === null || actual === expected;

/** `matches?/2`. */
export const matchesOptions = (
  raw: Pick<Definition, "stage" | "strength" | "category" | "ar_practice_ids">,
  options: ListOptions,
): boolean =>
  optionMatches(options.stage, raw.stage) &&
  optionMatches(options.strength, raw.strength) &&
  optionMatches(options.category, raw.category) &&
  (options.ar === undefined ||
    options.ar === null ||
    Arr.contains(raw.ar_practice_ids, options.ar));

/** `Integer.parse/1` with the whole string, else 0. */
const parseWholeInteger = (value: string): number => (/^[+-]?\d+$/.test(value) ? Number(value) : 0);

type SortKey = readonly [boolean, string, number];

/** `sort_key/1`: discovery to security by number, training exposure (`te.*`) last. */
const sortKey = (legacyId: string): SortKey => {
  const parts = Str.split(legacyId, ".");
  const [prefix, number] = parts;
  return parts.length === 2 && prefix !== undefined && number !== undefined
    ? [prefix === "te", prefix, parseWholeInteger(number)]
    : [true, legacyId, 0];
};

const compareSortKeys = (left: SortKey, right: SortKey): number => {
  if (left[0] !== right[0]) {
    return left[0] ? 1 : -1;
  }
  if (left[1] !== right[1]) {
    return left[1] < right[1] ? -1 : 1;
  }
  return left[2] - right[2];
};

/** `max_scores/1`: a version without a value inherits the value of the newest older version. */
const maxScoresAt = (version: string): ReadonlyMap<string, number> => {
  const merged = new Map<string, number>();
  for (const note of Arr.reverse(
    Arr.filter(data.notes, (candidate) => candidate.version <= version),
  )) {
    for (const [id, points] of Rec.toEntries(note.scoring.max_scores)) {
      merged.set(id, points);
    }
  }
  return merged;
};

/** `checkpoint_id/1` of the catalog: `checkpoint_id` before `id`. */
const resultCheckpointId = (checkpoint: unknown): unknown => {
  if (typeof checkpoint !== "object" || checkpoint === null) {
    return null;
  }
  for (const key of ["checkpoint_id", "id"]) {
    const value = Object.getOwnPropertyDescriptor(checkpoint, key)?.value;
    if (value !== null && value !== undefined && value !== false) {
      return value;
    }
  }
  return null;
};

/** `changelog/0`: newest version first, with stable ids. */
export const changelog = (): ReadonlyArray<ChangelogEntry> =>
  Arr.map(data.notes, (note) => {
    const stable = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
      Arr.map(ids, (id) => idByLegacy.get(id) ?? id);
    return {
      version: note.version,
      date: note.date,
      summary: note.summary,
      introduced: stable(note.introduced),
      revised: stable(note.revised),
      retired: stable(note.retired),
      i18n: note.i18n,
    };
  });

/**
 * `ar_practices/0`: the agentready.org practices with the catalog checkpoints
 * that map to them. `checkpoint_ids` lists only ids that exist in the catalog.
 */
export const arPractices = (): ReadonlyArray<ArPractice> =>
  Arr.map(data.practices, (practice) => {
    const mapped = Arr.flatMap(data.definitions, (raw) =>
      Arr.contains(raw.ar_practice_ids, practice.id) ? [raw.id] : [],
    );
    const ids = Arr.dedupe(
      Arr.filter([...practice.checkpoint_ids, ...mapped], (id) => byId.has(id)),
    );
    return { ...practice, checkpoint_ids: [...ids].sort() };
  });

/**
 * `localize/2` for a changelog entry or an AR practice: the texts in
 * `i18n.nl` replace the English fields with the same name for `nl`.
 */
export const localize = <A extends { readonly i18n: { readonly nl: object } }>(
  item: A,
  locale: string,
): A => (locale === "nl" ? { ...item, ...item.i18n.nl } : item);

export interface CheckpointCatalog {
  /** `list/1`: the definitions that are active in a version. `[]` for an unknown version. */
  readonly list: (options?: ListOptions) => ReadonlyArray<Definition>;
  /** `fetch/2`: one definition by stable id or legacy id. Retired checkpoints resolve. */
  readonly lookup: (
    id: string,
    version?: string | null,
  ) => Result.Result<Definition, CatalogLookupFailed>;
  /** `definition/2`: one definition, or `null`. */
  readonly definition: (id: string, version?: string | null) => Definition | null;
  /** `result/2`: the result shape of one scan checkpoint, or `null` for a diagnostic or unknown id. */
  readonly result: (checkpoint: unknown, version?: string | null) => CheckpointResult | null;
  /** `methodology/1`: the public spec document. It holds no weights or points. */
  readonly methodology: (
    version?: string | null,
  ) => Result.Result<Readonly<Record<string, unknown>>, CatalogLookupFailed>;
  /** `scoring/1`: the scoring policy document. */
  readonly scoring: (
    version?: string | null,
  ) => Result.Result<ScoringDocument, CatalogLookupFailed>;
  /** `aggregate/1`: the benchmark aggregate of a checkpoint, or `null`. */
  readonly aggregate: (id: string) => Aggregate | null;
}

/** The catalog functions for one site host and one aggregate source. */
export const makeCheckpointCatalog = (options: CatalogOptions): CheckpointCatalog => {
  const aggregateOf = (legacyId: string): Aggregate | null => options.aggregate?.(legacyId) ?? null;
  const build = (raw: RawDefinition, version: string): Definition =>
    buildDefinition(raw, version, options.host, arStrengths);

  const list = (listOptions: ListOptions = {}): ReadonlyArray<Definition> => {
    const version = listOptions.version ?? methodologyVersion;
    if (!isKnownVersion(version)) {
      return [];
    }
    const includeRetired = listOptions.includeRetired === true;
    const selected = Arr.filter(
      data.definitions,
      (raw) => isListed(raw, version, includeRetired) && matchesOptions(raw, listOptions),
    );
    return Arr.map(
      [...selected].sort((left, right) =>
        compareSortKeys(sortKey(left.legacy_id), sortKey(right.legacy_id)),
      ),
      (raw) => build(raw, version),
    );
  };

  const lookup = (
    id: string,
    requested?: string | null,
  ): Result.Result<Definition, CatalogLookupFailed> => {
    const version = requested ?? methodologyVersion;
    if (!isKnownVersion(version)) {
      return Result.fail(new CatalogLookupFailed({ reason: "unknown_version" }));
    }
    const raw = rawDefinition(id);
    if (raw === undefined) {
      return Result.fail(new CatalogLookupFailed({ reason: "not_found" }));
    }
    return raw.lifecycle.introduced <= version
      ? Result.succeed(build(raw, version))
      : Result.fail(new CatalogLookupFailed({ reason: "not_in_version" }));
  };

  const definition = (id: string, version?: string | null): Definition | null => {
    const found = lookup(id, version);
    return Result.isSuccess(found) ? found.success : null;
  };

  return {
    list,
    lookup,
    definition,
    result: (checkpoint, version) => {
      const id = resultCheckpointId(checkpoint);
      const found = typeof id === "string" ? definition(id, version) : null;
      return found === null ? null : buildResult(found, checkpoint, aggregateOf(found.legacy_id));
    },
    methodology: (requested) => {
      const version = requested ?? methodologyVersion;
      return isKnownVersion(version)
        ? Result.succeed(
            specDocument(version, {
              supported_versions: catalogVersions,
              spec_version: data.specVersion,
              ar_practices: arPractices(),
              changelog: changelog(),
              checkpoints: list({ version }),
            }),
          )
        : Result.fail(new CatalogLookupFailed({ reason: "unknown_version" }));
    },
    scoring: (requested) => {
      const version = requested ?? methodologyVersion;
      return isKnownVersion(version)
        ? Result.succeed(scoringDocument(version, list({ version }), maxScoresAt(version)))
        : Result.fail(new CatalogLookupFailed({ reason: "unknown_version" }));
    },
    aggregate: (id) => {
      // A later version can introduce an id that these files do not hold. Its row has that id.
      return aggregateOf(rawDefinition(id)?.legacy_id ?? id);
    },
  };
};
