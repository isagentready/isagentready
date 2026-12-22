/**
 * Port of `OpenApiContract.scan_result_schema/0`: the `ScanResult` schema of
 * `apps/api/contract/openapi.json` (`GET /api/v1/scan/{domain}`). It is the OpenAPI
 * 3.0 form of the v3 report plus the fields that only API v1 adds.
 */
import * as Arr from "effect/Array";
import {
  jsonSchemaOf,
  type JsonSchema,
  type JsonSchemaValue,
  toOpenApi,
  withoutNullType,
} from "./json-schema.ts";
import {
  ChangelogDocument,
  CheckpointDefinition,
  CheckpointList,
  MethodologyDocument,
  ReportV3,
  ScoringDocument,
} from "./schema.ts";
import { ReportV4 } from "./next/report-v4.ts";
import { PageReport } from "./page/page-report.ts";

const categories = ["discovery", "structured_data", "semantics", "agent_protocols", "security"];
const profiles = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
];

/**
 * The item shape of the deprecated `browser_tasks` list. The browser probe is
 * removed and the list is always empty. The shape stays, so that the
 * published contract does not change for a client that reads it.
 */
const browserTask: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "task_key",
    "objective",
    "status",
    "outcome",
    "protocol_path",
    "evidence",
    "journey",
    "failure_code",
    "probe_version",
    "started_at",
    "completed_at",
    "experimental",
    "included_in_score",
  ],
  properties: {
    task_key: { type: "string" },
    objective: { type: "string" },
    status: { type: "string" },
    outcome: { type: "string", nullable: true },
    protocol_path: { type: "string", nullable: true },
    evidence: { type: "object", additionalProperties: true },
    journey: { type: "object", nullable: true, additionalProperties: true },
    failure_code: { type: "string", nullable: true },
    probe_version: { type: "string" },
    started_at: { type: "string", format: "date-time", nullable: true },
    completed_at: { type: "string", format: "date-time", nullable: true },
    experimental: { type: "boolean", enum: [true] },
    included_in_score: { type: "boolean", enum: [false] },
  },
};

const isList = (value: JsonSchemaValue | undefined): value is ReadonlyArray<JsonSchemaValue> =>
  Arr.isArray(value);

const objectAt = (value: JsonSchemaValue | undefined): JsonSchema =>
  value === undefined || value === null || typeof value !== "object" || isList(value) ? {} : value;

const listAt = (value: JsonSchemaValue | undefined): ReadonlyArray<JsonSchemaValue> =>
  isList(value) ? value : [];

/** Adds required fields and properties to an object schema. */
const extend = (
  schema: JsonSchema,
  required: ReadonlyArray<string>,
  properties: JsonSchema,
): JsonSchema => ({
  ...schema,
  required: [...listAt(schema["required"]), ...required],
  properties: { ...objectAt(schema["properties"]), ...properties },
});

/** The notes of the fields that the removed browser probe filled. */
const removedProbeNote =
  "Deprecated. The browser probe is removed, so this field is always empty. It stays for compatibility.";
const removedJourneysNote =
  "Deprecated. The browser probe is removed, so the evidence list is always empty. It stays for compatibility.";

/** `scan_result_schema/0`. */
export const scanResultOpenApi = (): JsonSchema => {
  const report = objectAt(toOpenApi(jsonSchemaOf(ReportV3)));
  const reportProperties = objectAt(report["properties"]);
  const journeys = objectAt(reportProperties["browser_journeys"]);
  const categoryList = objectAt(reportProperties["categories"]);
  const category = objectAt(categoryList["items"]);
  const checkpointList = objectAt(objectAt(category["properties"])["checkpoints"]);
  const checkpoint = extend(objectAt(checkpointList["items"]), ["profile_applicability"], {
    profile_applicability: { type: "array", items: { type: "string", enum: profiles } },
    code_example: { type: "string", nullable: true },
  });
  const categoryWithApiFields = extend(
    {
      ...category,
      properties: {
        ...objectAt(category["properties"]),
        checkpoints: { ...checkpointList, items: checkpoint },
      },
    },
    ["category"],
    { category: { type: "string", enum: categories } },
  );
  return extend(
    {
      ...report,
      properties: {
        ...reportProperties,
        categories: { ...categoryList, items: categoryWithApiFields },
        browser_journeys: { ...journeys, description: removedJourneysNote, deprecated: true },
      },
    },
    ["scan_duration_ms", "completed_at", "browser_tasks"],
    {
      scan_duration_ms: { type: "integer", minimum: 0 },
      completed_at: { type: "string", format: "date-time" },
      browser_tasks: {
        type: "array",
        description: removedProbeNote,
        deprecated: true,
        items: browserTask,
      },
    },
  );
};

const definitionRef: JsonSchema = { $ref: "#/components/schemas/CheckpointDefinition" };

/**
 * The OpenAPI schema of report contract 4.0 (`ReportV4`), for the scans of
 * methodology `2027-01`. It follows from the Effect schema, as the v3 schema
 * does.
 */
export const reportV4OpenApi = (): JsonSchema =>
  component(
    ReportV4,
    "Report contract 4.0 of a scan under methodology 2027-01: outcome, headline categories with their state, panels outside the headline, and the grade bands of the version.",
  );

/** The OpenAPI schema of a page report (`PageReport`). */
export const pageReportOpenApi = (): JsonSchema =>
  objectAt(
    withoutNullType(
      component(
        PageReport,
        "The report of one page scan: the outcome, the page checkpoints in their categories and panels, and the newest site scan of the domain. A page has no letter grade.",
      ),
    ),
  );

const component = (
  schema: Parameters<typeof jsonSchemaOf>[0],
  description: string,
): JsonSchema => ({
  ...objectAt(toOpenApi(jsonSchemaOf(schema))),
  description,
});

const withDefinitionRef = (schema: JsonSchema): JsonSchema => {
  const properties = objectAt(schema["properties"]);
  return {
    ...schema,
    properties: {
      ...properties,
      checkpoints: { ...objectAt(properties["checkpoints"]), items: definitionRef },
    },
  };
};

/**
 * The generated component schemas of `openapi.json` (`mix isagentready.openapi`):
 * the scan result and the checkpoint catalog documents.
 */
export const contractComponents = (): Readonly<Record<string, JsonSchema>> => ({
  ScanResult: scanResultOpenApi(),
  CheckpointDefinition: component(
    CheckpointDefinition,
    "One checkpoint definition with the aggregate rates of the latest published benchmark.",
  ),
  CheckpointList: withDefinitionRef(
    component(CheckpointList, "Checkpoint definitions of one methodology version."),
  ),
  MethodologyDocument: withDefinitionRef(
    component(MethodologyDocument, "The methodology spec document. It holds no weights or points."),
  ),
  ScoringDocument: component(
    ScoringDocument,
    "The scoring policy: category weights, points, score roles and grade bands.",
  ),
  MethodologyChangelog: component(
    ChangelogDocument,
    "The methodology changelog, newest version first.",
  ),
});
