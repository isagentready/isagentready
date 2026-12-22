/**
 * The API v1 shapes of a completed scan. Port of the private functions of
 * `Api.V1.ScanController`:
 * - `serialize_scan/2`: the legacy shape that `GET /api/v1/rankings` lists;
 * - `serialize_scan_report/3`: the legacy shape merged with the canonical v3
 *   report, for `GET /api/v1/scan/{domain}` and a scan in cooldown.
 *
 * The OpenAPI form of the merged shape is `scanResultOpenApi` (`openapi.ts`).
 */
import { Bindings } from "@isagentready/scanner/checkpoint";
import { interpolate } from "@isagentready/scanner/messages";
import { gradeIn } from "@isagentready/scanner/headline-scoring";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { categoryLabel } from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { failedGate, visibleScan } from "./access-gate.ts";
import type { BuildOptions, ReportBuilder } from "./build.ts";
import { isFailing } from "./contract.ts";
import { isContractV4Scan } from "./generation.ts";
import type { InvalidPublicDomain } from "./routes.ts";
import type { StoredCheckpoint, StoredScan } from "./stored-scan.ts";

/** The scan fields of the R2 document that only API v1 reads. */
export interface V1Timing {
  readonly scan_duration_ms: number | null;
  /** ISO 8601, as stored. */
  readonly started_at: string | null;
  /** ISO 8601, as stored. */
  readonly completed_at: string | null;
}

type Fields = Readonly<Record<string, unknown>>;

/** One checkpoint of `serialize_checkpoint/1`. */
export interface LegacyCheckpoint extends Fields {
  readonly id: string;
  readonly status: string;
}

/** One category of `serialize_category/1`. */
export interface LegacyCategory extends Fields {
  readonly category: string;
  readonly checkpoints: ReadonlyArray<LegacyCheckpoint>;
}

/** `serialize_scan/2`. */
export interface LegacyScan extends Fields {
  readonly categories: ReadonlyArray<LegacyCategory>;
}

/**
 * `serialize_scan_report/3`: the legacy shape with the v3 fields. The browser
 * probe is removed, so `browser_tasks` is always empty. The field stays,
 * because the published contract requires it.
 */
export interface V1Report extends Fields {
  readonly categories: ReadonlyArray<LegacyCategory>;
  readonly browser_tasks: ReadonlyArray<never>;
}

/** The query options of `GET /api/v1/scan/{domain}`. */
export interface V1Options {
  readonly checkpoints?: "all" | "failing";
  readonly includeContract?: boolean;
}

const isBindings = Schema.is(Bindings);

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** `ScanTranslations.interpolate_checkpoint/1` for one text. */
const interpolated = (text: string | null | undefined, bindings: unknown): string | null => {
  if (text === null || text === undefined) {
    return null;
  }
  return isBindings(bindings) && !Rec.isEmptyRecord(bindings) ? interpolate(text, bindings) : text;
};

/** `maybe_put/3`: a key with `nil` or `""` stays out. */
const present = (key: string, value: string | null | undefined): Fields =>
  value === null || value === undefined || value === "" ? {} : { [key]: value };

const millisOf = (iso: string | null): Option.Option<number> =>
  iso === null ? Option.none() : Option.map(DateTime.make(iso), DateTime.toEpochMillis);

/** `ranking_duration_ms/2`. */
const durationOf = (timing: V1Timing): number => {
  if (timing.scan_duration_ms !== null && timing.scan_duration_ms >= 0) {
    return timing.scan_duration_ms;
  }
  const started = millisOf(timing.started_at);
  const completed = millisOf(timing.completed_at);
  return Option.isSome(started) && Option.isSome(completed)
    ? Math.max(completed.value - started.value, 0)
    : 0;
};

/** `serialize_checkpoint/1`. */
const legacyCheckpoint = (checkpoint: StoredCheckpoint): LegacyCheckpoint => ({
  id: checkpoint.checkpoint_id,
  name: checkpoint.name,
  status: checkpoint.status,
  score: checkpoint.score,
  max_score: checkpoint.max_score,
  evidence_tier: checkpoint.evidence_tier ?? null,
  profile_applicability: checkpoint.profile_applicability ?? [],
  details: interpolated(checkpoint.details, checkpoint.details_bindings),
  ...present(
    "recommendation",
    interpolated(checkpoint.recommendation, checkpoint.recommendation_bindings),
  ),
  ...present("why", checkpoint.why),
  ...present("code_example", checkpoint.code_example),
});

const byWeightDesc = Order.flip(
  Order.mapInput(Order.Number, (category: { readonly weight: number }) => category.weight),
);

/** `Scanning.methodology_label/1`. */
const methodologyLabel = (scan: StoredScan): string => scan.methodology_version ?? "legacy";

/**
 * The v1 fields for each profile state of contract 4.0. A scan under 2027-01
 * stores the state, not `applicable`.
 */
const profileStates = {
  scored: { applicable: true, completeness: "complete" },
  not_applicable: { applicable: false, completeness: "not_applicable" },
  unavailable: { applicable: false, completeness: "incomplete" },
} as const;

const profilesOf202701: ReadonlyArray<string> = Rec.keys(version202701.profiles);

type ProfileState = keyof typeof profileStates;

const stateOf = (name: string, profile: unknown): ProfileState => {
  // The version has no result for a profile that it does not contain.
  if (!Arr.contains(profilesOf202701, name)) {
    return "not_applicable";
  }
  const state = isFields(profile) ? profile["state"] : undefined;
  return state === "scored" || state === "not_applicable" ? state : "unavailable";
};

/** A stored profile with its own `applicable` and no state, as the older versions write it. */
const hasOwnApplicability = (profile: unknown): boolean =>
  isFields(profile) && profile["state"] === undefined && typeof profile["applicable"] === "boolean";

/** `normalize_v1_profiles/2`: `applicable` is `true` or `false`, never `null`. */
const v1Profiles = (builder: ReportBuilder, scan: StoredScan): Fields => {
  const profiles = builder.normalizeProfiles(scan.profile_results, methodologyLabel(scan));
  if (!isContractV4Scan(scan)) {
    return Rec.map(profiles, (result) => ({ ...result, applicable: result.applicable === true }));
  }
  const stored = isFields(scan.profile_results) ? scan.profile_results : {};
  return Rec.map(profiles, (result, name) => ({
    ...result,
    ...(hasOwnApplicability(stored[name]) ? {} : profileStates[stateOf(name, stored[name])]),
    grade: result.score === null ? null : gradeIn(version202701.gradeBands, result.score),
  }));
};

/** `serialize_scan/2`. */
export const legacyScan = (
  builder: ReportBuilder,
  scan: StoredScan,
  domain: string,
  timing: V1Timing,
): LegacyScan => {
  const version = methodologyLabel(scan);
  return {
    id: scan.id,
    domain,
    status: scan.status,
    overall_score: scan.overall_score,
    letter_grade: scan.letter_grade,
    methodology_version: version,
    profiles: v1Profiles(builder, scan),
    scan_duration_ms: durationOf(timing),
    completed_at: timing.completed_at,
    // A scan whose access gate failed shows only its gate checkpoint (access-gate.ts).
    categories: Arr.map(Arr.sort(visibleScan(scan).categories, byWeightDesc), (category) => ({
      category: category.category,
      label: categoryLabel(category.category),
      score: category.score,
      max_score: category.max_score,
      weight: category.weight,
      checkpoints: Arr.map(category.checkpoints, legacyCheckpoint),
    })),
  };
};

const byId = <A>(items: ReadonlyArray<A>, id: (item: A) => unknown): ReadonlyMap<unknown, A> =>
  new Map(Arr.map(items, (item) => [id(item), item] as const));

/** `merge_report_categories/2` and `merge_report_checkpoints/2`: the v3 fields win. */
const mergeCategories = (
  canonical: ReadonlyArray<Fields>,
  legacy: ReadonlyArray<LegacyCategory>,
): ReadonlyArray<LegacyCategory> => {
  const categories = byId(canonical, (category) => category["id"]);
  return Arr.map(legacy, (category) => {
    const match = categories.get(category.category) ?? {};
    const canonicalCheckpoints = match["checkpoints"];
    const checkpoints = byId(
      Arr.isArray(canonicalCheckpoints) ? Arr.filter(canonicalCheckpoints, isFields) : [],
      (checkpoint) => checkpoint["id"],
    );
    return {
      ...category,
      ...match,
      category: category.category,
      checkpoints: Arr.map(category.checkpoints, (checkpoint) => {
        const merged = checkpoints.get(checkpoint.id) ?? {};
        const status = merged["status"];
        return {
          ...checkpoint,
          ...merged,
          id: checkpoint.id,
          status: typeof status === "string" ? status : checkpoint.status,
        };
      }),
    };
  });
};

/** `Contract.only_failing/1` on the merged shape: after the merge, as in Phoenix. */
const onlyFailing = (report: V1Report): V1Report => ({
  ...report,
  categories: Arr.map(report.categories, (category) => ({
    ...category,
    checkpoints: Arr.filter(category.checkpoints, isFailing),
  })),
});

/** `serialize_scan_report/3`. The report is English, as in Phoenix. */
export const buildV1 = (
  builder: ReportBuilder,
  scan: StoredScan,
  domain: string,
  timing: V1Timing,
  options: V1Options = {},
): Result.Result<V1Report, InvalidPublicDomain> => {
  const buildOptions: BuildOptions = {
    locale: "en",
    includeContract: options.includeContract === true,
  };
  return Result.map(builder.buildV3(scan, domain, buildOptions), (canonical) => {
    const legacy = legacyScan(builder, scan, domain, timing);
    const report: V1Report = {
      ...legacy,
      ...canonical,
      // A failed gate makes no profile claim. The v1 contract has no `null` for
      // `applicable`, so the profile says `false` with `completeness: "incomplete"`.
      profiles:
        failedGate(scan) === undefined
          ? legacy["profiles"]
          : Rec.map(canonical.profiles, (profile) => ({ ...profile, applicable: false })),
      categories: mergeCategories(canonical.categories, legacy.categories),
      browser_tasks: [],
    };
    return options.checkpoints === "failing" ? onlyFailing(report) : report;
  });
};
