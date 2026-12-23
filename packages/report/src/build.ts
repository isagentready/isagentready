/**
 * Port of `Isagentready.Scanning.PublicReport`: the presentation-ready
 * projection of a completed scan, under the methodology version of the scan.
 *
 * - `buildV3` is the canonical public representation (API, MCP, A2A, scan
 *   page, Markdown, PDF, compare). `buildV2` serves the interactive views and
 *   the v1 ranking profiles.
 * - A stored snapshot (`public_snapshot`) takes precedence: its scores stay
 *   frozen, and the checkpoint text is translated again from the stored
 *   source strings. A v2 snapshot is upgraded to v3.
 * - Every output is a value of the contract schemas of `schema.ts`. A stored
 *   value that breaks the contract never reaches a consumer: a snapshot that
 *   does not decode is rebuilt from the stored rows, and an open stored value
 *   that has the wrong type becomes `null` (see "Deliberate differences" in
 *   docs/architecture/public-report.md).
 *
 * The builder is pure. The caller supplies the message catalog and the
 * checkpoint catalog (`makeReportBuilder`).
 */
import type { CheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import { round, trim } from "@isagentready/scanner/elixir";
import { requirementsHold } from "@isagentready/scanner/headline-scoring";
import type { MessageDomain } from "@isagentready/scanner/messages";
import { methodology202701, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { translate } from "@isagentready/scanner/messages";
import { blockerAccessTitle, failedGate, isVisibleBehindFailedGate } from "./access-gate.ts";
import { headlineProjection, isContractV4Scan, storedSurfaces } from "./generation.ts";
import { profileOf202701 } from "./profiles-2027-01.ts";
import { buildV4 } from "./v4.ts";
import {
  checkpointMetadata,
  type CheckpointDiagnostic,
  checkpoints as currentMetadata,
  isActiveCheckpoint,
  isApplicable,
  isExactScannerCheckpointContract,
  isSupportedVersion,
  type MethodologyCategory,
  methodologyVersion,
  profileRequiresCategory,
  profiles as profileNames,
  scannerCheckpointContractDiagnostics,
  storedProfile,
} from "@isagentready/scanner/methodology";
import { actionImpact } from "@isagentready/scanner/methodology-registry";
import { Bindings } from "@isagentready/scanner/checkpoint";
import { letterGrade } from "@isagentready/scanner/scoring";
import { truncateBytes } from "@isagentready/scanner/text";
import { categoryLabel } from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type ContractOptions, enrich, onlyFailing } from "./contract.ts";
import {
  InvalidPublicDomain,
  type Locale,
  latestPath,
  normalizeDomain,
  snapshotPath,
} from "./routes.ts";
import {
  type AccessBlocker,
  type BrowserJourneysV2,
  type BrowserJourneysV3,
  type CategoryV2,
  type CategoryV3,
  type CheckpointV2,
  type Grade,
  type IssueV2,
  type ProfileResult,
  type Reference,
  ReportV2,
  ReportV3,
  type ScoreComponentV2,
  type ScoreComponentV3,
  type ScoreContext,
  type Surfaces,
} from "./schema.ts";
import type { StoredCategory, StoredCheckpoint, StoredScan } from "./stored-scan.ts";
import {
  booleanOrNull,
  compareStrings,
  countOrNull,
  type Fields,
  fieldOf,
  fieldsOf,
  greaterThanZero,
  integerOrNull,
  isFields,
  jsonKey,
  keyOr,
  presentKey,
  stringOrNull,
  stringsOf,
  wrapList,
} from "./values.ts";

/** The text domains that the report reads. `default` holds the category labels. */
export type TextDomain = MessageDomain | "default";

/**
 * The message catalogs (converted Gettext `.po` files). `lookup` returns the
 * `msgstr` for an exact `msgid`, or `undefined`.
 */
export interface ReportTexts {
  readonly lookup: (domain: TextDomain, locale: string, msgid: string) => string | undefined;
}

/** What the caller supplies to the builder. */
export interface ReportDependencies {
  readonly texts: ReportTexts;
  /** The checkpoint catalog of the scanner with the public host and the benchmark aggregates. */
  readonly catalog: CheckpointCatalog;
}

export interface BuildOptions extends ContractOptions {
  readonly locale?: Locale;
}

/** The canonical headline and profiles of a scan (`canonical_scan_projection/3`). */
export interface ScanProjection {
  readonly headline?: ReturnType<typeof headlineProjection>["headline"];
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly profile_results: unknown;
}

/** The locale-complete payload of `snapshot_bundle/2`. */
export interface SnapshotBundle {
  readonly version: "1";
  readonly reports: Readonly<Record<Locale, Readonly<Record<string, unknown>>>>;
}

const snapshotLocales: ReadonlyArray<Locale> = ["en", "nl"];
const scoredCategoryIds: ReadonlyArray<MethodologyCategory> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];
const maxReferenceTitleBytes = 240;
const maxReferenceUrlBytes = 2048;
const knownSurfaces = ["website", "api", "auth", "mcp", "commerce"] as const;

type SchemaVersion = "2" | "3";

// ── Small helpers ───────────────────────────────────────────────────────

const key = (category: string, id: string): string => `${category}\u0000${id}`;

const isScoredCategory = (value: unknown): value is MethodologyCategory =>
  typeof value === "string" && Arr.some(scoredCategoryIds, (id) => id === value);

const isBindings = Schema.is(Bindings);
const isGrade = Schema.is(Schema.Literals(["F", "D", "C", "B", "A", "A+"]));

/** `Scanning.methodology_label/1`. */
export const methodologyLabel = (scan: Pick<StoredScan, "methodology_version">): string =>
  scan.methodology_version ?? "legacy";

/** `percentage/2`. */
const percentage = (score: number, maxScore: number): number =>
  maxScore <= 0 ? 0 : round((score / maxScore) * 100);

/** `checkpoint_id || id`: the id of a stored row or of a report checkpoint. */
const publicCheckpointId = (checkpoint: unknown): unknown => {
  for (const name of ["checkpoint_id", "id"]) {
    const value = fieldOf(checkpoint, name);
    if (value !== null && value !== false) {
      return value;
    }
  }
  return null;
};

/** `checker_failure?/1`: a `.error` checkpoint marks a crashed checker. */
const isCheckerFailure = (checkpoints: ReadonlyArray<unknown>): boolean =>
  Arr.some(checkpoints, (checkpoint) => {
    const id = publicCheckpointId(checkpoint);
    return typeof id === "string" && Str.endsWith(id, ".error");
  });

/** A set of stored values with the equality of Elixir terms. */
class TermSet {
  private readonly entries = new Map<string, unknown>();
  add(value: unknown): void {
    this.entries.set(typeof value === "string" ? `s${value}` : `j${jsonKey(value)}`, value);
  }
  has(value: string): boolean {
    return this.entries.has(`s${value}`);
  }
  get size(): number {
    return this.entries.size;
  }
  values(): ReadonlyArray<unknown> {
    return [...this.entries.values()];
  }
}

/** `bounded_reference/2`. */
const boundedReference = (title: unknown, url: unknown): Reference | null => {
  if (typeof title !== "string" || typeof url !== "string") {
    return null;
  }
  const boundedTitle = truncateBytes(trim(title), maxReferenceTitleBytes);
  const boundedUrl = truncateBytes(trim(url), maxReferenceUrlBytes);
  return boundedTitle === "" || boundedUrl === "" ? null : { title: boundedTitle, url: boundedUrl };
};

/** `normalize_references/1`: strings and maps become bounded `{title, url}` entries. */
const normalizeReferences = (references: unknown): ReadonlyArray<Reference> =>
  Arr.isArray(references)
    ? Arr.flatMap(references, (reference) => {
        if (typeof reference === "string") {
          const bounded = boundedReference(reference, reference);
          return bounded === null ? [] : [bounded];
        }
        if (isFields(reference)) {
          const url = fieldOf(reference, "url");
          const title = fieldOf(reference, "title");
          const bounded = boundedReference(title === null || title === false ? url : title, url);
          return bounded === null ? [] : [bounded];
        }
        return [];
      })
    : [];

/**
 * The browser probe is removed, so a report has no browser evidence. Report
 * contracts 2 and 3 keep the field with an empty list for their clients.
 */
const noBrowserJourneys: BrowserJourneysV3 = {
  experimental: true,
  included_in_score: false,
  evidence: [],
};
const noLegacyBrowserJourneys: BrowserJourneysV2 = { included_in_score: false, evidence: [] };

// ── The builder ─────────────────────────────────────────────────────────

/** The functions that the Worker and the pages call. */
export interface ReportBuilder {
  /** `build_v3/3`: the canonical v3 report with the checkpoint contract. */
  readonly buildV3: (
    scan: StoredScan,
    domain: string,
    options?: BuildOptions,
  ) => Result.Result<ReportV3, InvalidPublicDomain>;
  /** `build_v2/3`: the v2 report, or `null` when the scan has no retained headline. */
  readonly buildV2: (
    scan: StoredScan,
    domain: string,
    options?: { readonly locale?: Locale },
  ) => Result.Result<ReportV2 | null, InvalidPublicDomain>;
  /** `snapshot_bundle/2`: the locale-complete payload of `public_snapshot`. */
  readonly snapshotBundle: (
    scan: StoredScan,
    domain: string,
  ) => Result.Result<SnapshotBundle, InvalidPublicDomain>;
  /** `canonical_scan_projection/3`: the headline and profiles of the canonical v3 report. */
  readonly canonicalScanProjection: (
    scan: StoredScan,
    domain: string,
  ) => Result.Result<ScanProjection, InvalidPublicDomain>;
  /** `canonical_scan_projection_from_report/2`: the same projection from a built v3 report. */
  readonly canonicalScanProjectionFromReport: (
    scan: StoredScan,
    report: ReportV3,
  ) => ScanProjection;
  /** `normalize_profiles/2`. */
  readonly normalizeProfiles: (
    results: unknown,
    version: string,
  ) => Readonly<Record<string, ProfileResult>>;
}

/** Builds the report functions for one message catalog and one checkpoint catalog. */
export const makeReportBuilder = (dependencies: ReportDependencies): ReportBuilder => {
  const { texts, catalog } = dependencies;

  const gettext = (domain: TextDomain, locale: Locale, msgid: string): string => {
    const translated = texts.lookup(domain, locale, msgid);
    return translated === undefined || translated === "" ? msgid : translated;
  };

  const messageCatalog = {
    lookup: (domain: MessageDomain, locale: string, msgid: string) =>
      texts.lookup(domain, locale, msgid),
  };

  /** `ScanTranslations.translate_checkpoint/1` for the four text fields. */
  const translateText = (
    locale: Locale,
    value: string | null | undefined,
    bindings: unknown,
  ): string | null => {
    if (value === null || value === undefined) {
      return null;
    }
    if (value === "") {
      return value;
    }
    return translate(messageCatalog, locale, value, isBindings(bindings) ? bindings : {});
  };

  interface CheckpointTexts {
    readonly name: string | null;
    readonly details: string | null;
    readonly recommendation: string | null;
    readonly why: string | null;
  }

  const checkpointTexts = (locale: Locale, checkpoint: StoredCheckpoint): CheckpointTexts => ({
    name: translateText(locale, checkpoint.name, {}),
    details: translateText(locale, checkpoint.details, checkpoint.details_bindings),
    recommendation: translateText(
      locale,
      checkpoint.recommendation,
      checkpoint.recommendation_bindings,
    ),
    why: translateText(locale, checkpoint.why, {}),
  });

  // ── Surfaces and applicability ───────────────────────────────────────

  /** `surfaces/1`. Only known surface names are published. */
  const surfaces = (scan: StoredScan): Surfaces => {
    const classification = scan.surface_classification;
    if (classification === null || classification === undefined) {
      return { detected: ["website"], classification: {} };
    }
    if (!isFields(classification)) {
      return { detected: null, classification: {} };
    }
    const detected = fieldOf(classification, "surfaces");
    return {
      detected: Arr.isArray(detected)
        ? Arr.dedupe(
            Arr.filter(detected, (surface): surface is (typeof knownSurfaces)[number] =>
              Arr.some(knownSurfaces, (known) => known === surface),
            ),
          )
        : null,
      classification,
    };
  };

  /** `detected_surfaces/1`: the raw stored names, as the applicability rule reads them. */
  const detectedSurfaces = (scan: StoredScan): ReadonlyArray<string> => {
    const classification = scan.surface_classification;
    if (classification === null || classification === undefined) {
      return ["website"];
    }
    return stringsOf(fieldOf(classification, "surfaces"));
  };

  /** `core_checkpoint?/2`. */
  const isCoreCheckpoint = (scan: StoredScan, checkpoint: StoredCheckpoint): boolean => {
    const version = scan.methodology_version;
    if (isSupportedVersion(version)) {
      return (
        isActiveCheckpoint(checkpoint.checkpoint_id, version) &&
        checkpointMetadata(checkpoint.checkpoint_id, version)?.score_role === "core"
      );
    }
    const role = checkpoint.score_role ?? null;
    return role === null || role === "core";
  };

  /** `checkpoint_applicable?/2`. */
  const isCheckpointApplicable = (
    scan: StoredScan,
    checkpoint: StoredCheckpoint,
    missing: ReadonlySet<string>,
  ): boolean => {
    const version = scan.methodology_version;
    if (isSupportedVersion(version)) {
      if (!isActiveCheckpoint(checkpoint.checkpoint_id, version)) {
        return false;
      }
      const metadata = checkpointMetadata(checkpoint.checkpoint_id, version);
      return (
        metadata !== undefined && isApplicable(metadata, detectedSurfaces(scan), checkpoint.status)
      );
    }
    return (
      checkpoint.status !== "skip" &&
      checkpoint.max_score > 0 &&
      !missing.has(checkpoint.checkpoint_id)
    );
  };

  interface CategoryApplicability {
    readonly score: number;
    readonly maxScore: number;
    readonly applicable: boolean;
  }

  interface Applicability {
    readonly categories: ReadonlyMap<string, CategoryApplicability>;
    readonly checkpoints: ReadonlyMap<string, boolean>;
  }

  /** `applicability_projection/1`. For a repeated category or checkpoint the last row wins. */
  /** The applicability of each checkpoint of one category; the last row of a repeated id wins. */
  const checkpointApplicability = (
    scan: StoredScan,
    category: StoredCategory,
    missing: ReadonlySet<string>,
  ): ReadonlyMap<string, boolean> =>
    new Map(
      Arr.map(
        category.checkpoints,
        (checkpoint) =>
          [checkpoint.checkpoint_id, isCheckpointApplicable(scan, checkpoint, missing)] as const,
      ),
    );

  /** The applicable core totals of one category; a crashed checker keeps the stored maximum. */
  const categoryApplicability = (
    scan: StoredScan,
    category: StoredCategory,
    applicable: ReadonlyMap<string, boolean>,
  ): CategoryApplicability => {
    if (isCheckerFailure(category.checkpoints)) {
      return { score: 0, maxScore: category.max_score, applicable: category.max_score > 0 };
    }
    const counted = Arr.filter(
      category.checkpoints,
      (checkpoint) =>
        isCoreCheckpoint(scan, checkpoint) && applicable.get(checkpoint.checkpoint_id) === true,
    );
    const maxScore = Arr.reduce(counted, 0, (sum, checkpoint) => sum + checkpoint.max_score);
    return {
      score: Arr.reduce(counted, 0, (sum, checkpoint) => sum + checkpoint.score),
      maxScore,
      applicable: maxScore > 0,
    };
  };

  /** `applicability_projection/1`. For a repeated category the last row wins. */
  const applicabilityOf = (scan: StoredScan): Applicability => {
    const categories = new Map<string, CategoryApplicability>();
    const perCategory = new Map<string, ReadonlyMap<string, boolean>>();
    const missing = checkpointsWithoutSurface(scan);
    for (const category of scan.categories) {
      const checkpoints = checkpointApplicability(scan, category, missing);
      categories.set(category.category, categoryApplicability(scan, category, checkpoints));
      perCategory.set(category.category, checkpoints);
    }
    const flat = new Map<string, boolean>();
    for (const [categoryId, checkpoints] of perCategory) {
      for (const [checkpointId, applicable] of checkpoints) {
        flat.set(key(categoryId, checkpointId), applicable);
      }
    }
    return { categories, checkpoints: flat };
  };

  // ── Unavailable evidence ─────────────────────────────────────────────

  const stableCoreOf = (components: unknown): Fields =>
    isFields(components) ? fieldsOf(keyOr(components, "stable_core", {})) : {};

  interface CategoryEntry {
    readonly name: unknown;
    readonly checkpoints: ReadonlyArray<unknown>;
  }

  /** `contract_unavailable_ids/4`. */
  const contractUnavailableIds = (
    categories: ReadonlyArray<CategoryEntry>,
    version: string,
  ): ReadonlyArray<unknown> => {
    const present = new TermSet();
    for (const category of categories) {
      present.add(category.name);
    }
    const unavailable: Array<unknown> = Arr.filter(scoredCategoryIds, (id) => !present.has(id));
    for (const category of categories) {
      const supplied = Arr.map(category.checkpoints, publicCheckpointId);
      const invalid =
        !isScoredCategory(category.name) ||
        isCheckerFailure(category.checkpoints) ||
        Arr.some(supplied, (id) => !isActiveCheckpoint(id, version)) ||
        !isExactScannerCheckpointContract(category.name, supplied, version);
      if (invalid) {
        unavailable.push(category.name);
      }
    }
    return unavailable;
  };

  const reportCategories = (
    report: Fields,
  ): ReadonlyArray<{
    readonly name: unknown;
    readonly checkpoints: ReadonlyArray<unknown>;
    readonly source: Fields;
  }> | null => {
    const categories = fieldOf(report, "categories");
    return Arr.isArray(categories)
      ? Arr.map(categories, (category) => ({
          name: fieldOf(category, "id"),
          checkpoints: wrapListOf(keyOr(category, "checkpoints", [])),
          source: fieldsOf(category),
        }))
      : null;
  };

  const wrapListOf = (value: unknown): ReadonlyArray<unknown> => (Arr.isArray(value) ? value : []);

  const scanCategoryEntries = (scan: StoredScan): ReadonlyArray<CategoryEntry> =>
    Arr.map(scan.categories, (category): CategoryEntry => ({
      name: category.category,
      checkpoints: category.checkpoints,
    }));

  const isIncompleteCategory = (category: Fields): boolean =>
    fieldOf(category, "available") === false ||
    fieldOf(category, "completeness") === "incomplete" ||
    isCheckerFailure(wrapListOf(keyOr(category, "checkpoints", [])));

  /** `unavailable_category_ids/2`: the report is `{}` for a fresh build. */
  const componentListNames = [
    "failed_categories",
    "missing_categories",
    "duplicate_categories",
    "unexpected_categories",
  ];

  /** The categories that a stored stable-core component names as unavailable. */
  const componentCategoryIds = (component: Fields): ReadonlyArray<unknown> => [
    ...Arr.flatMap(componentListNames, (name) => wrapList(keyOr(component, name, []))),
    ...Arr.filter(
      Arr.map(wrapList(keyOr(component, "invalid_checkpoints", [])), (diagnostic) =>
        fieldOf(diagnostic, "category"),
      ),
      (category) => category !== null,
    ),
  ];

  /** `category_contract_unavailable_ids/1`: crashed checkers, and the scanner contract of the current version. */
  const scanContractIds = (scan: StoredScan): ReadonlyArray<unknown> => [
    ...Arr.map(
      Arr.filter(scan.categories, (category) => isCheckerFailure(category.checkpoints)),
      (category) => category.category,
    ),
    ...(scan.methodology_version === methodologyVersion
      ? contractUnavailableIds(scanCategoryEntries(scan), methodologyVersion)
      : []),
  ];

  /** `report_contract_unavailable_ids/2` and the incomplete categories of a stored report. */
  const reportContractIds = (report: Fields, scan: StoredScan): ReadonlyArray<unknown> => {
    const categories = reportCategories(report);
    if (categories === null) {
      return [];
    }
    const version =
      stringOrNull(fieldOf(report, "methodology_version")) ?? scan.methodology_version;
    return [
      ...(version === methodologyVersion ? contractUnavailableIds(categories, version) : []),
      ...Arr.flatMap(categories, (category) =>
        isIncompleteCategory(category.source) && typeof category.name === "string"
          ? [category.name]
          : [],
      ),
    ];
  };

  /** `unavailable_category_ids/2`: the report is `{}` for a fresh build. */
  const unavailableCategoryIds = (report: Fields, scan: StoredScan): TermSet => {
    const unavailable = new TermSet();
    for (const id of [
      ...componentCategoryIds(stableCoreOf(keyOr(report, "score_breakdown", {}))),
      ...componentCategoryIds(stableCoreOf(scan.score_components)),
      ...scanContractIds(scan),
      ...reportContractIds(report, scan),
    ]) {
      unavailable.add(id);
    }
    return unavailable;
  };

  // ── Contract diagnostics ─────────────────────────────────────────────

  type Diagnostic = CheckpointDiagnostic;

  const contractDiagnostics = (
    categories: ReadonlyArray<CategoryEntry>,
    version: unknown,
  ): ReadonlyArray<Diagnostic> =>
    version === methodologyVersion
      ? Arr.flatMap(categories, (category) =>
          isScoredCategory(category.name)
            ? scannerCheckpointContractDiagnostics(
                category.name,
                Arr.map(category.checkpoints, publicCheckpointId),
                methodologyVersion,
              )
            : [],
        )
      : [];

  const diagnosticSortKey = (diagnostic: unknown): ReadonlyArray<string> => {
    const text = (name: string): string => {
      const value = fieldOf(diagnostic, name);
      return typeof value === "string" ? value : "";
    };
    return [text("category"), text("checkpoint_id"), text("reason")];
  };

  const compareDiagnostics = (left: unknown, right: unknown): number => {
    const a = diagnosticSortKey(left);
    const b = diagnosticSortKey(right);
    for (let index = 0; index < a.length; index += 1) {
      const order = compareStrings(a[index] ?? "", b[index] ?? "");
      if (order !== 0) {
        return order;
      }
    }
    return 0;
  };

  const uniqueTerms = (values: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
    const seen = new Set<string>();
    return Arr.filter(values, (value) => {
      const id = jsonKey(value);
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    });
  };

  /** `current_contract_diagnostics/2`. */
  const currentContractDiagnostics = (report: Fields, scan: StoredScan): ReadonlyArray<unknown> => {
    const categories = reportCategories(report);
    const fromReport =
      categories === null
        ? []
        : contractDiagnostics(categories, fieldOf(report, "methodology_version"));
    const fromScan = contractDiagnostics(scanCategoryEntries(scan), scan.methodology_version);
    return [...uniqueTerms([...fromReport, ...fromScan])].sort(compareDiagnostics);
  };

  // ── Score breakdown and context ──────────────────────────────────────

  interface ComponentDefaults {
    readonly score?: unknown;
    readonly maxScore?: number;
    readonly letterGrade?: string | null;
    readonly applicableScore?: unknown;
    readonly applicableMaxScore?: number;
    readonly applicable?: boolean;
  }

  const percentOrNull = (value: unknown): number | null => {
    const integer = integerOrNull(value);
    return integer !== null && integer >= 0 && integer <= 100 ? integer : null;
  };

  /** The diagnostics of a stored component in their contract types. A value of another type drops out. */
  const componentDiagnostics = (source: Fields): Partial<ScoreComponentV3> => {
    const out: Record<string, unknown> = {};
    const complete = presentKey(source, "complete");
    if (typeof complete === "boolean") {
      out["complete"] = complete;
    }
    for (const name of ["measured_categories", "expected_categories"]) {
      const value = countOrNull(presentKey(source, name));
      if (value !== null) {
        out[name] = value;
      }
    }
    for (const name of [
      "failed_categories",
      "missing_categories",
      "duplicate_categories",
      "unexpected_categories",
    ]) {
      const value = presentKey(source, name);
      if (Arr.isArray(value)) {
        out[name] = stringsOf(value);
      }
    }
    const invalid = presentKey(source, "invalid_checkpoints");
    if (Arr.isArray(invalid)) {
      out["invalid_checkpoints"] = Arr.filter(invalid, isFields);
    }
    const coverage = presentKey(source, "measured_coverage");
    const earned = countOrNull(fieldOf(coverage, "earned_points"));
    const applicablePoints = countOrNull(fieldOf(coverage, "applicable_points"));
    if (earned !== null && applicablePoints !== null) {
      out["measured_coverage"] = { earned_points: earned, applicable_points: applicablePoints };
    }
    return out;
  };

  /** `score_component/2`. */
  const defaultScore = (defaults: ComponentDefaults): unknown =>
    "score" in defaults ? defaults.score : null;

  const defaultApplicableScore = (defaults: ComponentDefaults): unknown =>
    "applicableScore" in defaults ? defaults.applicableScore : 0;

  const scoreComponent = (
    component: Fields,
    defaults: ComponentDefaults = {},
  ): ScoreComponentV3 => {
    const applicableMaxRaw = keyOr(
      component,
      "applicable_max_score",
      defaults.applicableMaxScore ?? 0,
    );
    const hasApplicableMax = greaterThanZero(applicableMaxRaw);
    const maxRaw = keyOr(component, "max_score", defaults.maxScore ?? (hasApplicableMax ? 100 : 0));
    const applicableRaw = keyOr(component, "applicable", defaults.applicable ?? hasApplicableMax);
    return {
      score: percentOrNull(keyOr(component, "score", defaultScore(defaults))),
      max_score: percentOrNull(maxRaw) ?? 0,
      letter_grade: defaults.letterGrade ?? null,
      applicable_score: countOrNull(
        keyOr(component, "applicable_score", defaultApplicableScore(defaults)),
      ),
      applicable_max_score: countOrNull(applicableMaxRaw) ?? 0,
      applicable: booleanOrNull(applicableRaw) ?? false,
      ...componentDiagnostics(component),
    };
  };

  interface Breakdown<C> {
    readonly stable_core: C;
    readonly emerging: C;
    readonly informational: C;
  }

  /** `score_breakdown/1`. */
  const scoreBreakdown = (scan: StoredScan): Breakdown<ScoreComponentV3> => {
    const components = isFields(scan.score_components) ? scan.score_components : {};
    const component = (name: string): Fields => fieldsOf(keyOr(components, name, {}));
    return {
      stable_core: scoreComponent(component("stable_core"), {
        score: scan.overall_score,
        maxScore: 100,
        letterGrade: scan.letter_grade,
        applicableScore: scan.overall_score,
        applicableMaxScore: 100,
        applicable: true,
      }),
      emerging: scoreComponent(component("emerging")),
      informational: scoreComponent(component("informational")),
    };
  };

  const toV2Component = (component: ScoreComponentV3): ScoreComponentV2 => ({
    score: component.score,
    max_score: component.max_score,
    letter_grade: component.letter_grade,
    applicable_score: component.applicable_score ?? 0,
    applicable_max_score: component.applicable_max_score,
    applicable: component.applicable,
  });

  /** `completeness_label/3`. */
  const completenessLabel = (
    complete: unknown,
    score: unknown,
    version: string,
  ): ScoreContext["completeness"] => {
    if (complete === true) {
      return "complete";
    }
    if (complete === false) {
      return "incomplete";
    }
    if (complete === null && score === null) {
      return version === methodologyVersion ? "incomplete" : "legacy_unknown";
    }
    return "legacy_unknown";
  };

  /** `score_context/1`. */
  const scoreContext = (scan: StoredScan): ScoreContext => {
    const version = methodologyLabel(scan);
    const stableCore = stableCoreOf(scan.score_components);
    const coverage = keyOr(stableCore, "measured_coverage", null);
    return {
      scope: "applicable_stable_web_signals",
      outcome_validation: "not_a_prediction_of_agent_task_success",
      methodology_version: version,
      detected_surfaces: surfaces(scan).detected,
      completeness: completenessLabel(
        keyOr(stableCore, "complete", null),
        scan.overall_score,
        version,
      ),
      measured_coverage: isFields(coverage)
        ? {
            earned_points: countOrNull(keyOr(coverage, "earned_points", null)),
            applicable_points: countOrNull(keyOr(coverage, "applicable_points", null)),
          }
        : null,
    };
  };

  // ── Profiles ─────────────────────────────────────────────────────────

  /** `public_profiles/2`. */
  /** The completeness of one stored profile (`public_profiles/2`). */
  const profileCompleteness = (result: Fields, version: string): ProfileResult["completeness"] => {
    const complete = keyOr(result, "complete", null);
    if (keyOr(result, "applicable", null) === false) {
      return "not_applicable";
    }
    if (complete === false) {
      return "incomplete";
    }
    if (complete === true || integerOrNull(keyOr(result, "score", null)) !== null) {
      return "complete";
    }
    return version === methodologyVersion ? "incomplete" : "legacy_unknown";
  };

  const profileResult = (result: Fields, version: string): ProfileResult => {
    const score = percentOrNull(keyOr(result, "score", null));
    return {
      score,
      grade: score === null ? null : letterGrade(score),
      applicable: booleanOrNull(keyOr(result, "applicable", null)),
      completeness: profileCompleteness(result, version),
    };
  };

  /** `public_profiles/2`. */
  const publicProfiles = (results: unknown, version: string): Record<string, ProfileResult> => {
    const stored = isFields(results) ? results : {};
    return Rec.fromEntries(
      Arr.map(profileNames, (profile) => {
        const own = fieldsOf(storedProfile(stored, profile));
        const result = profileResult(own, version);
        return [
          profile,
          version === methodology202701 ? profileOf202701(profile, own, result) : result,
        ];
      }),
    );
  };

  /** `sanitize_unavailable_profiles/3`. */
  const sanitizeProfiles = (
    profiles: Readonly<Record<string, ProfileResult>>,
    unavailable: TermSet,
    version: string,
  ): Record<string, ProfileResult> => {
    // The state of a profile under 2027-01 already follows its missing evidence.
    if (unavailable.size === 0 || version === methodology202701) {
      return { ...profiles };
    }
    const out: Record<string, ProfileResult> = {};
    for (const [name, profile] of Rec.toEntries(profiles)) {
      const affected =
        !isSupportedVersion(version) ||
        Arr.some(unavailable.values(), (category) =>
          profileRequiresCategory(name, category, version),
        );
      out[name] =
        profile.applicable === false || !affected
          ? profile
          : { ...profile, score: null, grade: null, completeness: "incomplete" };
    }
    return out;
  };

  // ── Categories, checkpoints and issues ───────────────────────────────

  const scoreRoleOf = (value: string | null | undefined): CheckpointV2["score_role"] =>
    value === "core" || value === "bonus" || value === "informational" ? value : null;

  const evidenceTierOf = (value: string | null | undefined): CheckpointV2["evidence_tier"] =>
    value === "standard" ||
    value === "supported" ||
    value === "emerging" ||
    value === "experimental"
      ? value
      : null;

  const statusOf = (value: string): CheckpointV2["status"] =>
    value === "pass" || value === "partial" || value === "fail" ? value : "skip";

  /** `checkpoint/3`. */
  const checkpointOf = (
    locale: Locale,
    checkpoint: StoredCheckpoint,
    applicability: Applicability,
    categoryId: string,
  ): CheckpointV2 => {
    const text = checkpointTexts(locale, checkpoint);
    return {
      id: checkpoint.checkpoint_id,
      name: text.name ?? "",
      status: statusOf(checkpoint.status),
      score: Math.max(checkpoint.score, 0),
      max_score: Math.max(checkpoint.max_score, 0),
      details: text.details,
      recommendation: text.recommendation,
      why: text.why,
      references: normalizeReferences(checkpoint.references),
      evidence_tier: evidenceTierOf(checkpoint.evidence_tier),
      score_role: scoreRoleOf(checkpoint.score_role),
      applicable: applicability.checkpoints.get(key(categoryId, checkpoint.checkpoint_id)) === true,
      surface_applicability: checkpoint.surface_applicability ?? [],
    };
  };

  const byId = <A extends { readonly id: string }>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
    [...items].sort((left, right) => compareStrings(left.id, right.id));

  /** `category/2`. */
  const categoryOf = (
    locale: Locale,
    category: StoredCategory,
    applicability: Applicability,
  ): CategoryV2 => {
    const own = applicability.categories.get(category.category) ?? {
      score: 0,
      maxScore: 0,
      applicable: false,
    };
    return {
      id: category.category,
      label: categoryLabel(category.category, (msgid) => gettext("default", locale, msgid)),
      score: Math.max(category.score, 0),
      max_score: Math.max(category.max_score, 0),
      percentage: percentage(own.score, own.maxScore),
      weight: category.weight,
      applicable_score: own.score,
      applicable_max_score: own.maxScore,
      applicable: own.applicable,
      checkpoints: byId(
        Arr.map(category.checkpoints, (checkpoint) =>
          checkpointOf(locale, checkpoint, applicability, category.category),
        ),
      ),
    };
  };

  const categoriesV2 = (
    locale: Locale,
    scan: StoredScan,
    applicability: Applicability,
  ): ReadonlyArray<CategoryV2> =>
    byId(Arr.map(scan.categories, (category) => categoryOf(locale, category, applicability)));

  /** `category_v3/3`. */
  const categoryV3 = (
    locale: Locale,
    source: StoredCategory,
    applicability: Applicability,
    unavailable: TermSet,
  ): CategoryV3 => {
    const projected = categoryOf(locale, source, applicability);
    if (isCheckerFailure(source.checkpoints) || unavailable.has(source.category)) {
      return {
        ...projected,
        score: null,
        percentage: null,
        grade: null,
        applicable_score: null,
        applicable_max_score: Math.max(source.max_score, 0),
        applicable: true,
        available: false,
        completeness: "incomplete",
        checkpoints: Arr.map(projected.checkpoints, (checkpoint) => ({
          ...checkpoint,
          applicable: false,
        })),
      };
    }
    return {
      ...projected,
      grade: letterGrade(projected.percentage),
      available: true,
      completeness: "complete",
    };
  };

  /** `maturity/2`. */
  const maturityOf = (
    checkpoint: StoredCheckpoint,
    version: string | null,
  ): IssueV2["maturity"] => {
    if (isSupportedVersion(version)) {
      const metadata = currentMetadata().get(checkpoint.checkpoint_id);
      if (metadata !== undefined) {
        return metadata.maturity;
      }
    }
    return checkpoint.score_role === "bonus" ? "emerging" : "recommended";
  };

  interface RankedIssue {
    readonly issue: IssueV2;
    readonly rank: number;
  }

  /** `prioritized_issues/3`. */
  /** `score_potential_gain/1`: bonus and informational evidence never raise the headline. */
  const potentialGain = (checkpoint: StoredCheckpoint, role: string): number =>
    role === "bonus" || role === "informational"
      ? 0
      : Math.max(checkpoint.max_score - checkpoint.score, 0);

  /** `issue/5`: the issue of one applicable failing checkpoint, or `null`. */
  const rankedIssue = (
    locale: Locale,
    scan: StoredScan,
    category: StoredCategory,
    checkpoint: StoredCheckpoint,
    categories: ReadonlyArray<CategoryV2 | CategoryV3>,
  ): RankedIssue | null => {
    const status = checkpoint.status;
    if (status !== "fail" && status !== "partial") {
      return null;
    }
    const failed = status === "fail";
    const text = checkpointTexts(locale, checkpoint);
    const role = checkpoint.score_role ?? "core";
    return {
      rank: failed ? 2 : 1,
      issue: {
        id: checkpoint.checkpoint_id,
        category: category.category,
        name: text.name ?? "",
        status,
        priority: failed ? "high" : "medium",
        score_role: scoreRoleOf(role) ?? "core",
        maturity: maturityOf(checkpoint, scan.methodology_version),
        access_blocker: false,
        potential_gain: potentialGain(checkpoint, role),
        score_impact: actionImpact(categories, {
          category: category.category,
          score: checkpoint.score,
          max_score: checkpoint.max_score,
          score_role: role,
          applicable: true,
        }),
        recommendation: text.recommendation,
        evidence: text.details,
        references: normalizeReferences(checkpoint.references),
      },
    };
  };

  /** The issue order: score delta, exact delta, priority, id. */
  const compareRanked = (left: RankedIssue, right: RankedIssue): -1 | 0 | 1 => {
    const a = left.issue.score_impact;
    const b = right.issue.score_impact;
    if (a.score_delta !== b.score_delta) {
      return a.score_delta > b.score_delta ? -1 : 1;
    }
    if (a.exact_score_delta !== b.exact_score_delta) {
      return a.exact_score_delta > b.exact_score_delta ? -1 : 1;
    }
    if (left.rank !== right.rank) {
      return left.rank > right.rank ? -1 : 1;
    }
    return compareStrings(left.issue.id, right.issue.id);
  };

  /** `prioritized_issues/3`. */
  const prioritizedIssues = (
    locale: Locale,
    scan: StoredScan,
    applicability: Applicability,
    categories: ReadonlyArray<CategoryV2 | CategoryV3>,
  ): ReadonlyArray<IssueV2> => {
    const ranked = Arr.flatMap(scan.categories, (category) =>
      Arr.flatMap(category.checkpoints, (checkpoint) => {
        const applicable =
          applicability.checkpoints.get(key(category.category, checkpoint.checkpoint_id)) === true;
        const entry = applicable
          ? rankedIssue(locale, scan, category, checkpoint, categories)
          : null;
        return entry === null ? [] : [entry];
      }),
    );
    return Arr.map(Arr.sort(ranked, compareRanked), (entry) => entry.issue);
  };

  /** `access_blockers/1`. */
  const accessBlockers = (locale: Locale, scan: StoredScan): ReadonlyArray<AccessBlocker> => {
    const waf = scan.waf_info;
    if (!isFields(waf) || fieldOf(waf, "detected") !== true) {
      return [];
    }
    const provider = fieldOf(waf, "provider");
    return [
      {
        kind: "bot_protection",
        provider: typeof provider === "string" ? provider : "Unknown",
        title: gettext("scanner", locale, "Bot protection blocks automated access"),
      },
    ];
  };

  // ── Report assembly ──────────────────────────────────────────────────

  const trainingExposure = (scan: StoredScan): Fields | null =>
    isFields(scan.training_exposure) ? scan.training_exposure : null;

  const headline = (
    scan: StoredScan,
  ): { readonly score: number | null; readonly grade: Grade | null } => {
    const score = percentOrNull(scan.overall_score);
    const grade = scan.letter_grade;
    return { score, grade: isGrade(grade) ? grade : null };
  };

  /** `retained_headline_available?/1`. */
  const retainedHeadlineAvailable = (scan: StoredScan): boolean => {
    const { score, grade } = headline(scan);
    return score !== null && grade !== null;
  };

  const withInvalidCheckpoints = (
    breakdown: Breakdown<ScoreComponentV3>,
    diagnostics: ReadonlyArray<unknown>,
  ): Breakdown<ScoreComponentV3> => {
    if (diagnostics.length === 0) {
      return breakdown;
    }
    const existing = breakdown.stable_core.invalid_checkpoints ?? [];
    const merged = Arr.filter(
      [...uniqueTerms([...existing, ...diagnostics])].sort(compareDiagnostics),
      isFields,
    );
    return { ...breakdown, stable_core: { ...breakdown.stable_core, invalid_checkpoints: merged } };
  };

  /** `sanitize_unavailable_report/2`. */
  const sanitizeUnavailable = (report: ReportV3, unavailable: TermSet): ReportV3 => {
    if (unavailable.size === 0) {
      return report;
    }
    const stableCore = report.score_breakdown.stable_core;
    const expected = stableCore.expected_categories ?? scoredCategoryIds.length;
    return {
      ...report,
      overall_score: null,
      letter_grade: null,
      issues: [],
      score_breakdown: {
        ...report.score_breakdown,
        stable_core: {
          ...stableCore,
          score: null,
          letter_grade: null,
          applicable_score: null,
          complete: false,
          measured_categories: Math.max(expected - unavailable.size, 0),
        },
      },
      score_context: { ...report.score_context, completeness: "incomplete" },
    };
  };

  /** `build_report/5` for v3. */
  const buildFreshV3 = (scan: StoredScan, domain: string, locale: Locale): ReportV3 => {
    const applicability = applicabilityOf(scan);
    const unavailable = unavailableCategoryIds({}, scan);
    const categories = byId(
      Arr.map(scan.categories, (category) =>
        categoryV3(locale, category, applicability, unavailable),
      ),
    );
    const context = scoreContext(scan);
    const issues =
      context.completeness === "incomplete" ||
      Arr.some(categories, (category) => !category.available)
        ? []
        : prioritizedIssues(locale, scan, applicability, categories);
    const label = methodologyLabel(scan);
    const { score, grade } = headline(scan);
    const report: ReportV3 = {
      schema_version: "3",
      id: scan.id,
      domain,
      status: statusLiteral(scan.status),
      overall_score: score,
      letter_grade: grade,
      methodology_version: label,
      score_breakdown: withInvalidCheckpoints(
        scoreBreakdown(scan),
        currentContractDiagnostics({}, scan),
      ),
      surfaces: surfaces(scan),
      issues,
      access_blockers: accessBlockers(locale, scan),
      categories,
      browser_journeys: noBrowserJourneys,
      scanned_at: scan.completed_at,
      report_url: latestPath(locale, pathDomain(domain)),
      snapshot_url: snapshotPath(locale, pathDomain(domain), scan.id),
      score_context: context,
      profiles: sanitizeProfiles(publicProfiles(scan.profile_results, label), unavailable, label),
      training_exposure: trainingExposure(scan),
    };
    return sanitizeUnavailable(report, unavailable);
  };

  /** `build_report/5` for v2. */
  const buildFreshV2 = (scan: StoredScan, domain: string, locale: Locale): ReportV2 | null => {
    const { score, grade } = headline(scan);
    if (score === null || grade === null) {
      return null;
    }
    const applicability = applicabilityOf(scan);
    const categories = categoriesV2(locale, scan, applicability);
    const breakdown = scoreBreakdown(scan);
    return {
      schema_version: "2",
      id: scan.id,
      domain,
      status: statusLiteral(scan.status),
      overall_score: score,
      letter_grade: grade,
      methodology_version: methodologyLabel(scan),
      score_breakdown: {
        stable_core: toV2Component(breakdown.stable_core),
        emerging: toV2Component(breakdown.emerging),
        informational: toV2Component(breakdown.informational),
      },
      surfaces: surfaces(scan),
      issues: prioritizedIssues(locale, scan, applicability, categories),
      access_blockers: accessBlockers(locale, scan),
      categories,
      browser_journeys: noLegacyBrowserJourneys,
      scanned_at: scan.completed_at,
      report_url: latestPath(locale, pathDomain(domain)),
      snapshot_url: snapshotPath(locale, pathDomain(domain), scan.id),
      profiles: isFields(scan.profile_results) ? scan.profile_results : {},
      training_exposure: trainingExposure(scan),
    };
  };

  /** `latest_path/2` normalizes the canonical domain a second time. */
  const pathDomain = (domain: string): string =>
    Result.getOrElse(normalizeDomain(domain), () => domain);

  const statusLiteral = (status: string): ReportV3["status"] =>
    status === "pending" || status === "running" || status === "failed" || status === "canceled"
      ? status
      : "completed";

  // ── Stored snapshots ─────────────────────────────────────────────────

  /** `persisted_report/3`: the stored report of a locale and schema version, or `null`. */
  const persistedReport = (
    scan: StoredScan,
    locale: Locale,
    version: SchemaVersion,
  ): Fields | null => {
    const report = fieldOf(fieldOf(fieldOf(scan.public_snapshot, "reports"), locale), version);
    return isFields(report) ? refreshCheckpointText(report, scan, locale) : null;
  };

  /**
   * `refresh_checkpoint_text/3`: a snapshot freezes the scores. The text is
   * translated again from the stored source strings, so later translation
   * fixes also reach older scans.
   */
  const refreshCheckpointText = (report: Fields, scan: StoredScan, locale: Locale): Fields => {
    const sources = new Map<string, CheckpointTexts>();
    for (const category of scan.categories) {
      for (const checkpoint of category.checkpoints) {
        sources.set(
          key(category.category, checkpoint.checkpoint_id),
          checkpointTexts(locale, checkpoint),
        );
      }
    }
    if (sources.size === 0) {
      return report;
    }
    const put = (map: Fields, name: string, value: string | null): Fields =>
      Rec.has(map, name) ? { ...map, [name]: value } : map;
    const categories = presentKey(report, "categories");
    const issues = presentKey(report, "issues");
    return {
      ...report,
      ...(Arr.isArray(categories)
        ? {
            categories: Arr.map(categories, (category) => {
              const id = fieldOf(category, "id");
              const checkpoints = fieldOf(category, "checkpoints");
              if (!isFields(category) || typeof id !== "string" || !Arr.isArray(checkpoints)) {
                return category;
              }
              return {
                ...category,
                checkpoints: Arr.map(checkpoints, (checkpoint) => {
                  const checkpointId = fieldOf(checkpoint, "id");
                  const source =
                    typeof checkpointId === "string"
                      ? sources.get(key(id, checkpointId))
                      : undefined;
                  if (source === undefined || !isFields(checkpoint)) {
                    return checkpoint;
                  }
                  return put(
                    put(
                      put(put(checkpoint, "name", source.name), "details", source.details),
                      "recommendation",
                      source.recommendation,
                    ),
                    "why",
                    source.why,
                  );
                }),
              };
            }),
          }
        : {}),
      ...(Arr.isArray(issues)
        ? {
            issues: Arr.map(issues, (issue) => {
              const category = fieldOf(issue, "category");
              const id = fieldOf(issue, "id");
              const source =
                typeof category === "string" && typeof id === "string"
                  ? sources.get(key(category, id))
                  : undefined;
              if (source === undefined || !isFields(issue)) {
                return issue;
              }
              return put(
                put(put(issue, "name", source.name), "recommendation", source.recommendation),
                "evidence",
                source.details,
              );
            }),
          }
        : {}),
    };
  };

  /** `expected_category_max_score/1`. */
  const expectedCategoryMaxScore = (category: Fields): unknown => {
    const applicableMax = fieldOf(category, "applicable_max_score");
    return typeof applicableMax === "number" && Number.isInteger(applicableMax) && applicableMax > 0
      ? applicableMax
      : keyOr(category, "max_score", 0);
  };

  /** `upgrade_category_to_v3/2`. */
  const upgradeCategoryToV3 = (category: unknown, unavailable: TermSet): unknown => {
    if (!isFields(category)) {
      return category;
    }
    const id = fieldOf(category, "id");
    const isUnavailable =
      isIncompleteCategory(category) || (typeof id === "string" && unavailable.has(id));
    if (isUnavailable) {
      const checkpoints = presentKey(category, "checkpoints");
      return {
        ...category,
        score: null,
        percentage: null,
        grade: null,
        applicable_score: null,
        applicable_max_score: expectedCategoryMaxScore(category),
        applicable: true,
        available: false,
        completeness: "incomplete",
        checkpoints: Arr.isArray(checkpoints)
          ? Arr.map(checkpoints, (checkpoint) =>
              isFields(checkpoint) ? { ...checkpoint, applicable: false } : checkpoint,
            )
          : [],
      };
    }
    const percent = fieldOf(category, "percentage");
    return {
      ...category,
      grade: typeof percent === "number" && Number.isInteger(percent) ? letterGrade(percent) : null,
      available: true,
      completeness: "complete",
    };
  };

  /**
   * A stored report never holds the contract fields: `enrich` adds them from
   * the catalog at read time. A stored value of such a field is dropped, so a
   * shell command or a fix step can only come from the catalog.
   */
  const withoutContractFields = (report: Fields): Fields => {
    const {
      contract_version: _version,
      stage_summary: _summary,
      spec_alignment: _alignment,
      ar_assessment: _assessment,
      ...rest
    } = report;
    const categories = presentKey(rest, "categories");
    const issues = presentKey(rest, "issues");
    return {
      ...rest,
      ...(Arr.isArray(categories)
        ? {
            categories: Arr.map(categories, (category) => {
              const checkpoints = fieldOf(category, "checkpoints");
              return isFields(category) && Arr.isArray(checkpoints)
                ? { ...category, checkpoints: Arr.map(checkpoints, stripContract) }
                : category;
            }),
          }
        : {}),
      ...(Arr.isArray(issues) ? { issues: Arr.map(issues, stripContract) } : {}),
    };
  };

  /** `upgrade_score_context/2`. */
  const upgradeScoreContext = (report: Fields, scan: StoredScan): unknown => {
    const stored = fieldOf(report, "score_context");
    if (isFields(stored)) {
      return stored;
    }
    const version = fieldOf(report, "methodology_version");
    const complete = keyOr(stableCoreOf(scan.score_components), "complete", null);
    if (version === methodologyVersion && (complete === true || complete === false)) {
      return scoreContext(scan);
    }
    return {
      ...scoreContext(scan),
      scope: "legacy_methodology_score",
      methodology_version: typeof version === "string" ? version : methodologyLabel(scan),
      completeness: "legacy_unknown",
      measured_coverage: null,
    };
  };

  const decodeV3 = Schema.decodeUnknownResult(ReportV3);
  const decodeV2 = Schema.decodeUnknownResult(ReportV2);

  /**
   * `upgrade_to_v3/3`: a stored v2 or v3 report in the current v3 shape, or
   * `null` when the stored report breaks the contract.
   */
  const upgradeToV3 = (report: Fields, scan: StoredScan): ReportV3 | null => {
    const label = methodologyLabel(scan);
    const storedProfiles = fieldOf(report, "profiles");
    // Older code stored the profiles of a scan under 2027-01 without their state
    // and with the grades of the older versions.
    const profileSource =
      storedProfiles === null || storedProfiles === false || isContractV4Scan(scan)
        ? scan.profile_results
        : storedProfiles;
    const unavailable = unavailableCategoryIds(report, scan);
    const stored = withoutContractFields(report);
    const categories = presentKey(stored, "categories");
    const upgraded = {
      ...stored,
      schema_version: "3",
      score_context: upgradeScoreContext(report, scan),
      profiles: sanitizeProfiles(publicProfiles(profileSource, label), unavailable, label),
      categories: Arr.isArray(categories)
        ? Arr.map(categories, (category) => upgradeCategoryToV3(category, unavailable))
        : [],
      browser_journeys: noBrowserJourneys,
    };
    const decoded = decodeV3(upgraded);
    if (Result.isFailure(decoded)) {
      return null;
    }
    const withDiagnostics: ReportV3 = {
      ...decoded.success,
      score_breakdown: withInvalidCheckpoints(
        decoded.success.score_breakdown,
        currentContractDiagnostics(report, scan),
      ),
    };
    return sanitizeUnavailable(withDiagnostics, unavailable);
  };

  /**
   * Corrects the stored report of a scan under 2027-01. Older code stored a
   * check of an interface as applicable, also for a site without that interface.
   */
  const withoutMissingSurfaces = (report: ReportV3, scan: StoredScan, locale: Locale): ReportV3 => {
    const missing = checkpointsWithoutSurface(scan);
    if (missing.size === 0) {
      return report;
    }
    const applicability = applicabilityOf(scan);
    const categories = Arr.map(report.categories, (category) => {
      const own = category.available ? applicability.categories.get(category.id) : undefined;
      return {
        ...category,
        ...(own === undefined
          ? {}
          : {
              applicable: own.applicable,
              applicable_score: own.score,
              applicable_max_score: own.maxScore,
            }),
        checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
          missing.has(checkpoint.id) ? { ...checkpoint, applicable: false } : checkpoint,
        ),
      };
    });
    // The impact of the other issues counted the points of the removed ones.
    const stored = new Set(Arr.map(report.issues, (issue) => issue.id));
    return {
      ...report,
      categories,
      issues: Arr.filter(prioritizedIssues(locale, scan, applicability, categories), (issue) =>
        stored.has(issue.id),
      ),
    };
  };

  /** `persisted_or_build/5` for v3. */
  const persistedOrBuildV3 = (scan: StoredScan, domain: string, locale: Locale): ReportV3 => {
    const stored = persistedReport(scan, locale, "3") ?? persistedReport(scan, locale, "2");
    if (
      stored !== null &&
      (!isContractV4Scan(scan) ||
        (stored["id"] === scan.id &&
          stored["domain"] === domain &&
          stored["methodology_version"] === scan.methodology_version))
    ) {
      const upgraded = upgradeToV3(stored, scan);
      if (upgraded !== null) return withoutMissingSurfaces(upgraded, scan, locale);
    }
    return buildFreshV3(scan, domain, locale);
  };

  /** `persisted_or_build/5` for v2. */
  const persistedOrBuildV2 = (
    scan: StoredScan,
    domain: string,
    locale: Locale,
  ): ReportV2 | null => {
    const stored = persistedReport(scan, locale, "2");
    if (stored !== null) {
      const decoded = decodeV2({ ...stored, browser_journeys: noLegacyBrowserJourneys });
      if (Result.isSuccess(decoded)) {
        return decoded.success;
      }
    }
    return buildFreshV2(scan, domain, locale);
  };

  /**
   * The 3.2 view of a scan under 2027-01: its five evidence categories have
   * no percentage and no grade, because the headline of the version comes
   * from four other categories (contract 4.0). The headline and its grade
   * stay those of the scan.
   */
  const withoutEvidenceGrades = (report: ReportV3, scan: StoredScan): ReportV3 =>
    isContractV4Scan(scan)
      ? {
          ...report,
          categories: Arr.map(report.categories, (category) => ({
            ...category,
            percentage: null,
            grade: null,
          })),
        }
      : report;

  /**
   * The 3.2 view of a scan whose access gate failed: the gate and robots.txt
   * checkpoints, no issue, and the blocker as an access blocker. The scanner
   * read the page that blocked it, so no other checkpoint describes the site
   * (access-gate.ts).
   */
  const withoutEvidenceBehindGate = (
    report: ReportV3,
    scan: StoredScan,
    locale: Locale,
  ): ReportV3 => {
    const gate = failedGate(scan);
    if (gate === undefined) {
      return report;
    }
    const title = blockerAccessTitle(gate, (msgid, bindings) =>
      translate(messageCatalog, locale, msgid, bindings),
    );
    // No claim of applicability: each category and profile is unavailable,
    // and the detected surfaces are unknown.
    return {
      ...report,
      issues: [],
      // A stored report already has the blocker of the gate.
      access_blockers: [
        ...Arr.filter(report.access_blockers, (blocker) => blocker.kind !== "access_gate"),
        { kind: "access_gate", provider: "", title },
      ],
      categories: Arr.map(report.categories, (category) => ({
        ...category,
        percentage: null,
        grade: null,
        available: false,
        completeness: "incomplete",
        checkpoints: Arr.filter(category.checkpoints, (checkpoint) =>
          isVisibleBehindFailedGate(checkpoint.id),
        ),
      })),
      profiles: Rec.map(report.profiles, () => ({
        score: null,
        grade: null,
        applicable: null,
        completeness: "incomplete" as const,
      })),
      surfaces: { ...report.surfaces, detected: null },
      score_context: {
        ...report.score_context,
        detected_surfaces: null,
        completeness: "incomplete",
      },
    };
  };

  const withContract = (report: ReportV3, scan: StoredScan, options: BuildOptions): ReportV3 => {
    const visible = withoutEvidenceBehindGate(report, scan, options.locale ?? "en");
    const enriched = enrich(catalog, withoutEvidenceGrades(visible, scan), scan, options);
    return options.checkpoints === "failing" ? onlyFailing(enriched) : enriched;
  };

  const withDomain = <A>(
    domain: string,
    run: (canonical: string) => A,
  ): Result.Result<A, InvalidPublicDomain> => Result.map(normalizeDomain(domain), run);

  /** `legacy_projection?/1`. */
  const isLegacyProjection = (scan: StoredScan): boolean =>
    (scan.public_snapshot === null || scan.public_snapshot === undefined) &&
    scan.methodology_version !== methodologyVersion;

  /** `canonical_legacy_projection/1`. */
  const canonicalLegacyProjection = (scan: StoredScan): ScanProjection => {
    const unavailable = unavailableCategoryIds({}, scan);
    if (unavailable.size === 0) {
      return {
        overall_score: scan.overall_score,
        letter_grade: scan.letter_grade,
        profile_results: scan.profile_results ?? null,
      };
    }
    const label = methodologyLabel(scan);
    return {
      overall_score: null,
      letter_grade: null,
      profile_results: sanitizeProfiles(
        publicProfiles(scan.profile_results, label),
        unavailable,
        label,
      ),
    };
  };

  const canonicalScanProjectionFromReport = (scan: StoredScan, report: ReportV3): ScanProjection =>
    isLegacyProjection(scan)
      ? canonicalLegacyProjection(scan)
      : {
          overall_score: report.overall_score,
          letter_grade: report.letter_grade,
          profile_results: report.profiles,
        };

  const withLegacyScores = <A>(
    scan: StoredScan,
    domain: string,
    build: (bounded: StoredScan, canonical: string) => A,
  ): Result.Result<A, InvalidPublicDomain> =>
    withDomain(domain, (canonical) => build(boundScores(scan), canonical));

  const builder: ReportBuilder = {
    buildV3: (scan, domain, options = {}) =>
      withLegacyScores(scan, domain, (bounded, canonical) =>
        withContract(
          persistedOrBuildV3(bounded, canonical, options.locale ?? "en"),
          bounded,
          options,
        ),
      ),
    buildV2: (scan, domain, options = {}) =>
      withLegacyScores(scan, domain, (bounded, canonical) =>
        persistedOrBuildV2(bounded, canonical, options.locale ?? "en"),
      ),
    snapshotBundle: (scan, domain) =>
      withLegacyScores(scan, domain, (bounded, canonical) => {
        const reports: Record<string, Readonly<Record<string, unknown>>> = {};
        for (const locale of snapshotLocales) {
          const v3 = withoutEvidenceBehindGate(
            buildFreshV3(bounded, canonical, locale),
            bounded,
            locale,
          );
          const v2 = retainedHeadlineAvailable(bounded)
            ? buildFreshV2(bounded, canonical, locale)
            : null;
          // A scan of contract 4.0 (methodology 2027-01) also keeps its 4.0
          // report, so a renderer of the snapshot can read the version data.
          const v4 = isContractV4Scan(scan)
            ? Result.getOrNull(buildV4(builder, dependencies, scan, canonical, { locale }))
            : null;
          reports[locale] = {
            "3": v3,
            ...(v2 === null ? {} : { "2": v2 }),
            ...(v4 === null ? {} : { "4": v4 }),
          };
        }
        return { version: "1", reports: { en: reports["en"] ?? {}, nl: reports["nl"] ?? {} } };
      }),
    canonicalScanProjection: (scan, domain) =>
      isContractV4Scan(scan)
        ? Result.map(buildV4(builder, dependencies, scan, domain), headlineProjection)
        : withLegacyScores(scan, domain, (bounded, canonical) =>
            isLegacyProjection(bounded)
              ? canonicalLegacyProjection(bounded)
              : canonicalScanProjectionFromReport(
                  bounded,
                  persistedOrBuildV3(bounded, canonical, "en"),
                ),
          ),
    canonicalScanProjectionFromReport: (scan, report) =>
      canonicalScanProjectionFromReport(boundScores(scan), report),
    normalizeProfiles: (results, version) => publicProfiles(results, version),
  };

  return builder;
};

/**
 * The checkpoints of a scan under `2027-01` that need a surface that the scan
 * did not detect. After a failed gate the surfaces are unknown, so the set is
 * empty.
 */
const checkpointsWithoutSurface = (scan: StoredScan): ReadonlySet<string> => {
  if (!isContractV4Scan(scan) || failedGate(scan) !== undefined) {
    return new Set();
  }
  const surfaces = storedSurfaces(scan);
  return new Set(
    Arr.flatMap(version202701.checkpoints, (rule) =>
      requirementsHold(rule, surfaces) ? [] : [rule.id],
    ),
  );
};

/** A value between two limits. */
const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/**
 * Keeps each stored score inside the contract: a maximum is at least 0, and
 * a score is between 0 and its maximum. Elixir uses the raw values, so a
 * broken row can give a percentage above 100.
 */
const boundScores = (scan: StoredScan): StoredScan => ({
  ...scan,
  categories: Arr.map(scan.categories, (category) => {
    const maxScore = Math.max(category.max_score, 0);
    return {
      ...category,
      max_score: maxScore,
      score: clamp(category.score, 0, maxScore),
      checkpoints: Arr.map(category.checkpoints, (checkpoint) => {
        const checkpointMax = Math.max(checkpoint.max_score, 0);
        return {
          ...checkpoint,
          max_score: checkpointMax,
          score: clamp(checkpoint.score, 0, checkpointMax),
        };
      }),
    };
  }),
});

const contractFieldNames = [
  "checkpoint_id",
  "legacy_id",
  "ar_practice_ids",
  "ar_mapping",
  "stage",
  "strength",
  "strength_source",
  "ar_strengths",
  "evidence_type",
  "fix",
  "verify",
  "failure",
  "aggregate",
  "lifecycle",
  "detail_url",
  "methodology_version",
  "contract",
];

/** A stored checkpoint or issue without the contract fields of the catalog. */
const stripContract = (entry: unknown): unknown =>
  isFields(entry)
    ? Rec.filter(entry, (_value, name) => !Arr.contains(contractFieldNames, name))
    : entry;

export { InvalidPublicDomain };
