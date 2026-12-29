/**
 * Replays the Elixir reference (`parity/oracle.exs`): seeded synthetic scans
 * of the seven supported methodology versions, one unknown version and no
 * version. Each output of the port must equal the Elixir output, except the
 * deliberate differences of docs/architecture/public-report.md, which
 * `expected*` below apply to the Elixir side and name.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { buildComparison, compareScans } from "../src/diff.ts";
import { jsonSchemaDocument, type JsonSchemaValue } from "../src/json-schema.ts";
const phoenixOpenApi = import.meta.glob<unknown>("../../../apps/api/contract/openapi.json", {
  import: "default",
  eager: true,
});
const openApiDocument: unknown = phoenixOpenApi["../../../apps/api/contract/openapi.json"] ?? null;
import { contractComponents, scanResultOpenApi } from "../src/openapi.ts";
import { renderMarkdown } from "../src/markdown.ts";
import { present } from "../src/presenter.ts";
import { normalizeDomain, validateDomain } from "../src/routes.ts";
import {
  ChangelogDocument,
  CheckpointDefinition,
  CheckpointList,
  CheckpointResult,
  CheckpointStats,
  MethodologyDocument,
  ReportV2,
  ReportV3,
  ScoringDocument,
} from "../src/schema.ts";
import { StoredScan } from "../src/stored-scan.ts";
import { hasUnsafeCharacter, jsonText, trimTrailing } from "../src/text.ts";
import { type Fields, fieldOf, isFields, jsonKey } from "../src/values.ts";
import { builder, host } from "./support/builder.ts";
import { withCatalogUpdates } from "./support/catalog-updates.ts";
import { elixirReference } from "./support/fixture.ts";

const ReportCase = Schema.Struct({
  domain: Schema.String,
  input: StoredScan,
  v3_en: Schema.Unknown,
  v2: Schema.optionalKey(Schema.Unknown),
  v3_nl: Schema.optionalKey(Schema.Unknown),
  v3_failing_contract: Schema.optionalKey(Schema.Unknown),
  bundle: Schema.optionalKey(Schema.Unknown),
  snapshot_v2: Schema.optionalKey(Schema.Unknown),
  snapshot_v3: Schema.optionalKey(Schema.Unknown),
  projection: Schema.Unknown,
  markdown: Schema.String,
  presenter: Schema.Unknown,
});

const Reference = Schema.Struct({
  host: Schema.String,
  current_version: Schema.String,
  schemas: Schema.Record(Schema.String, Schema.Unknown),
  domains: Schema.Array(
    Schema.Struct({
      domain: Schema.String,
      validate: Schema.NullOr(Schema.String),
      normalize: Schema.NullOr(Schema.String),
    }),
  ),
  reports: Schema.Array(ReportCase),
  pairs: Schema.Array(
    Schema.Struct({
      left: Schema.Unknown,
      right: Schema.Unknown,
      left_domain: Schema.String,
      right_domain: Schema.String,
      diff: Schema.Unknown,
      comparison: Schema.Unknown,
    }),
  ),
});

const reference = Result.getOrThrow(
  Schema.decodeUnknownResult(Reference)(withCatalogUpdates(elixirReference)),
);

/** The JSON value of an output, as a client receives it. */
const wire = (value: unknown): unknown =>
  Result.getOrElse(
    Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(jsonText(value)),
    () => null,
  );

const mapJson = (
  value: unknown,
  visit: (node: Fields, key: string) => Fields,
  key = "",
): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, (item) => mapJson(item, visit, key));
  }
  if (!isFields(value)) {
    return value;
  }
  const visited = visit(value, key);
  const out: Record<string, unknown> = {};
  for (const name of Rec.keys(visited)) {
    out[name] = mapJson(visited[name], visit, name);
  }
  return out;
};

/**
 * Deliberate difference 1: Elixir lists a contract diagnostic two times when
 * the stored copy has string keys and the new copy atom keys.
 */
const dedupeDiagnostics = (report: unknown): unknown =>
  mapJson(report, (node) => {
    const list = fieldOf(node, "invalid_checkpoints");
    if (!Arr.isArray(list)) {
      return node;
    }
    const seen = new Set<string>();
    return {
      ...node,
      invalid_checkpoints: Arr.filter(
        list,
        (item) => !seen.has(jsonKey(item)) && seen.add(jsonKey(item)) !== undefined,
      ),
    };
  });

/** Deliberate difference 2: the v2 contract has no `null` applicable score; the port writes 0. */
const v2Coercion = (report: unknown): unknown =>
  mapJson(report, (node, key) =>
    (key === "stable_core" || key === "emerging" || key === "informational") &&
    fieldOf(node, "applicable_score") === null
      ? { ...node, applicable_score: 0 }
      : node,
  );

/**
 * Deliberate difference 12: the browser probe is removed. The port has no
 * browser runs, so each `browser_journeys` list is empty.
 */
const withoutBrowserEvidence = (report: unknown): unknown =>
  mapJson(report, (node, key) => (key === "browser_journeys" ? { ...node, evidence: [] } : node));

/** Deliberate difference 12 in the Markdown export: it has no browser journey section. */
const withoutBrowserSection = (markdown: string): string =>
  `${trimTrailing(Str.split("## Browser journey evidence")(markdown)[0])}\n`;

/**
 * Deliberate difference 12 in the OpenAPI ScanResult: the fields of the
 * removed browser probe stay, marked as deprecated.
 */
const withDeprecatedProbeFields = (elixir: unknown): unknown => {
  const produced = fieldOf(scanResultOpenApi(), "properties");
  const properties = fieldOf(elixir, "properties");
  const deprecate = (name: string): Fields => ({
    ...fieldsOrEmpty(fieldOf(properties, name)),
    description: fieldOf(fieldOf(produced, name), "description"),
    deprecated: true,
  });
  return {
    ...fieldsOrEmpty(elixir),
    properties: {
      ...fieldsOrEmpty(properties),
      browser_tasks: deprecate("browser_tasks"),
      browser_journeys: deprecate("browser_journeys"),
    },
  };
};

/** Elixir left `null` out of a nullable enum. OpenAPI 3.0.3 needs it in the list (#372). */
const withNullInEnums = (elixir: unknown): unknown =>
  mapJson(elixir, (node) => {
    const values = node["enum"];
    return node["nullable"] === true && Arr.isArray(values) && !Arr.contains(values, null)
      ? { ...node, enum: Arr.append(values, null) }
      : node;
  });

/**
 * Deliberate difference 14: a checkpoint definition has the optional field
 * `scope`. A definition requires `score_role` and `why`, and has no `status`:
 * a report checkpoint has a status, and a scoring rule has no `why`.
 */
const withCheckpointScope = (elixir: unknown): unknown =>
  mapJson(elixir, (node) => {
    const list = fieldOf(node, "required");
    const required = Arr.isArray(list) ? list : [];
    return Arr.contains(required, "score_role") &&
      Arr.contains(required, "why") &&
      !Arr.contains(required, "status")
      ? {
          ...node,
          properties: {
            ...fieldsOrEmpty(fieldOf(node, "properties")),
            scope: {
              type: "string",
              enum: ["page", "origin", "site"],
              description:
                "What the checkpoint judges: the scanned page, a fixed location of the origin or a DNS record, or a fact about the site. Absent before methodology 2027-01 and for a retired checkpoint.",
            },
          },
        }
      : node;
  });

const fieldsOrEmpty = (value: unknown): Fields => (isFields(value) ? value : {});

const decodesAs = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown,
): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(value, { onExcessProperty: "error" }));

const withoutSnapshot = (scan: StoredScan): StoredScan => {
  const { public_snapshot: _snapshot, ...rest } = scan;
  return rest;
};

const sortSets = (value: unknown): unknown =>
  mapJson(value, (node) => {
    const out: Record<string, unknown> = { ...node };
    for (const name of ["enum", "required"]) {
      const list = node[name];
      if (Arr.isArray(list)) {
        out[name] = Arr.sort(list, Order.mapInput(Order.String, jsonText));
      }
    }
    return out;
  });

type ReportEntry = typeof ReportCase.Type;

/**
 * The optional v3 outputs of a case: the stored output, or `undefined`, the
 * build of the same output, and the expected value of a stored output.
 */
const optionalV3Outputs = (
  entry: ReportEntry,
): ReadonlyArray<readonly [unknown, () => unknown, (stored: unknown) => unknown]> => [
  [
    entry.v3_nl,
    () => wire(Result.getOrThrow(builder.buildV3(entry.input, entry.domain, { locale: "nl" }))),
    (stored) => withoutBrowserEvidence(dedupeDiagnostics(stored)),
  ],
  [
    entry.v3_failing_contract,
    () =>
      wire(
        Result.getOrThrow(
          builder.buildV3(entry.input, entry.domain, {
            checkpoints: "failing",
            includeContract: true,
          }),
        ),
      ),
    (stored) => withoutBrowserEvidence(dedupeDiagnostics(stored)),
  ],
  [
    entry.snapshot_v3,
    () => wire(Result.getOrThrow(builder.buildV3(entry.input, entry.domain))),
    dedupeDiagnostics,
  ],
];

/** The stored bundle with the v2 coercion on the v2 report of each locale. */
const expectedBundle = (bundle: unknown): unknown =>
  mapJson(dedupeDiagnostics(bundle), (node, key) =>
    key === "en" || key === "nl"
      ? { ...node, ...(Rec.has(node, "2") ? { "2": v2Coercion(node["2"]) } : {}) }
      : node,
  );

/** The expected v2 output of a stored v2 report. */
const expectedV2 = (
  scan: StoredScan,
  domain: string,
  expected: unknown,
  build: (scan: StoredScan, domain: string) => Result.Result<unknown, unknown>,
): unknown => {
  // Deliberate difference 3: a stored v2 report that breaks the v2 contract is rebuilt from the rows.
  const storedBreaksContract = expected !== null && !decodesAs(ReportV2, expected);
  const fallback = storedBreaksContract
    ? wire(Result.getOrThrow(build(withoutSnapshot(scan), domain)))
    : undefined;
  return storedBreaksContract && scan.public_snapshot != null
    ? fallback
    : withoutBrowserEvidence(v2Coercion(expected));
};

describe("parity with the Elixir public report", () => {
  it("covers every methodology version and both snapshot paths", () => {
    const versions = new Set(
      Arr.map(reference.reports, (entry) => entry.input.methodology_version),
    );
    expect(versions.size).toBe(9);
    expect(reference.host).toBe(host);
    expect(
      Arr.some(
        reference.reports,
        (entry) =>
          entry.input.public_snapshot !== undefined && entry.input.public_snapshot !== null,
      ),
    ).toBe(true);
  });

  it.each(Arr.map(reference.reports, (entry, index) => [index, entry] as const))(
    "report case %i",
    (_index, entry) => {
      const scan = entry.input;
      const v3 = Result.getOrThrow(builder.buildV3(scan, entry.domain));
      expect(decodesAs(ReportV3, dedupeDiagnostics(entry.v3_en))).toBe(true);
      expect(wire(v3)).toEqual(withoutBrowserEvidence(dedupeDiagnostics(entry.v3_en)));
      expect(wire(Result.getOrThrow(builder.canonicalScanProjection(scan, "example.com")))).toEqual(
        entry.projection,
      );
      for (const [stored, build, expectedOf] of optionalV3Outputs(entry)) {
        if (stored !== undefined) {
          expect(build()).toEqual(expectedOf(stored));
        }
      }
      if (entry.bundle !== undefined) {
        expect(wire(Result.getOrThrow(builder.snapshotBundle(scan, entry.domain)))).toEqual(
          expectedBundle(entry.bundle),
        );
      }
      for (const [name, expected, build] of [
        ["v2", entry.v2, builder.buildV2],
        ["snapshot_v2", entry.snapshot_v2, builder.buildV2],
      ] as const) {
        if (expected !== undefined) {
          const actual = wire(Result.getOrThrow(build(scan, entry.domain)));
          expect(actual, name).toEqual(expectedV2(scan, entry.domain, expected, build));
        }
      }
    },
  );

  it("renders the same Markdown for every scan without control characters in its text", () => {
    let compared = 0;
    for (const entry of reference.reports) {
      const texts = jsonText(entry.v3_en);
      const report = Result.getOrThrow(builder.buildV3(entry.input, entry.domain));
      if (
        Arr.some(
          Arr.flatMap(entry.input.categories, (category) => category.checkpoints),
          (checkpoint) =>
            Arr.some(
              [checkpoint.name, checkpoint.details, checkpoint.recommendation, checkpoint.why],
              (text) => typeof text === "string" && hasUnsafeCharacter(text),
            ),
        ) ||
        Str.includes("\\u001b")(texts)
      ) {
        continue;
      }
      compared += 1;
      expect(renderMarkdown(report)).toBe(withoutBrowserSection(entry.markdown));
    }
    expect(compared).toBeGreaterThan(40);
  });

  it("presents the same view model", () => {
    for (const entry of reference.reports) {
      const report = Result.getOrThrow(builder.buildV3(entry.input, entry.domain));
      const view = present(report, { sourceCategories: entry.input.categories });
      expect(
        wire({
          strongest: view.strongest_category?.id ?? null,
          weakest: view.weakest_category?.id ?? null,
          actions: Arr.map(view.actions, (action) => action.id),
          quick_wins: Arr.map(view.quick_wins, (row) => ({
            id: row.id,
            category: row.category,
            potential: row.potential,
            exact_potential: row.exact_potential,
          })),
          action_rows: view.action_rows.length,
          stats: view.stats,
          failing_categories: view.failing_categories,
          roles: view.roles,
          ordering: view.ordering,
          applicability_categories: view.applicability.categories,
          applicability_checkpoints: Arr.map(
            Arr.sort(
              Rec.toEntries(view.applicability.checkpoints),
              Order.mapInput(Order.String, ([pair]: readonly [string, boolean]) => pair),
            ),
            ([pair, applicable]) => [...Str.split(pair, "/"), applicable],
          ),
        }),
      ).toEqual(entry.presenter);
    }
  });

  /** The oracle removes the texts of a pair scan: Diff reads only ids, statuses and scores. */
  const pairScan = (value: unknown): StoredScan =>
    Result.getOrThrow(
      Schema.decodeUnknownResult(StoredScan)(
        mapJson(value, (node, key) => (key === "checkpoints" ? { ...node, name: "" } : node)),
      ),
    );

  it("gives the same diff and comparison for each pair", () => {
    for (const pair of reference.pairs) {
      const left = { scan: pairScan(pair.left), domain: pair.left_domain };
      const right = { scan: pairScan(pair.right), domain: pair.right_domain };
      expect(wire(compareScans(builder, left, right))).toEqual(pair.diff);
      expect(wire(buildComparison(builder, left, right))).toEqual(pair.comparison);
    }
  });

  it("validates and normalizes domains the same way", () => {
    for (const entry of reference.domains) {
      expect(validateDomain(entry.domain)).toBe(entry.validate);
      expect(Result.getOrNull(normalizeDomain(entry.domain))).toBe(entry.normalize);
    }
  });
});

describe("published JSON Schema", () => {
  const cases = [
    ["v2", ReportV2],
    ["v3", ReportV3],
    ["definition", CheckpointDefinition],
    ["result", CheckpointResult],
    ["checkpoint_list", CheckpointList],
    ["methodology", MethodologyDocument],
    ["scoring", ScoringDocument],
    ["changelog", ChangelogDocument],
    ["checkpoint_stats", CheckpointStats],
  ] as const;

  it.each(cases)("%s equals the Elixir schema", (name, schema) => {
    const published: JsonSchemaValue = jsonSchemaDocument(schema);
    const elixir = reference.schemas[name];
    const withSchemaKeyword =
      name === "v2" || name === "v3"
        ? published
        : Rec.filter(published, (_value, key) => key !== "$schema");
    expect(sortSets(withSchemaKeyword)).toEqual(sortSets(withCheckpointScope(elixir)));
  });

  it("equals the generated components of the Phoenix contract", () => {
    expect(openApiDocument).not.toBeNull();
    const committed = fieldOf(fieldOf(openApiDocument, "components"), "schemas");
    for (const [name, schema] of Rec.toEntries(contractComponents())) {
      const expected = fieldOf(committed, name);
      expect(sortSets(schema), name).toEqual(
        sortSets(
          name === "ScanResult"
            ? withDeprecatedProbeFields(expected)
            : withCheckpointScope(expected),
        ),
      );
    }
  });

  it("gives the OpenAPI ScanResult of API v1", () => {
    expect(sortSets(scanResultOpenApi())).toEqual(
      sortSets(
        withNullInEnums(withDeprecatedProbeFields(reference.schemas["openapi_scan_result"])),
      ),
    );
    const properties = fieldOf(scanResultOpenApi(), "properties");
    for (const name of ["browser_tasks", "browser_journeys"]) {
      expect(fieldOf(fieldOf(properties, name), "description"), name).toMatch(/^Deprecated\./);
    }
  });
});
