/**
 * The compact page record of a site audit report: the fields of a scan that
 * the report keeps. Only a failed or partial checkpoint keeps its repair
 * fields, so a report of 500 pages fits in the memory of a Worker.
 *
 * The engine builds a record from a new scan. The conversion of the Elixir
 * reports (`StoredReport.ts`) builds it from the stored page of Phoenix, so a
 * converted page has the record of a new page. This module imports only
 * Effect, so a plain Node run can load it.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import type { AuditPage, CategoryRecord, CheckpointRecord } from "./ReportWire.ts";

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const decodeRecord = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  Option.getOrElse(decodeRecord(value), () => ({}));
const listOf = (value: unknown): ReadonlyArray<unknown> => (Arr.isArray(value) ? value : []);

const bindingsOf = (value: unknown): CheckpointRecord["details_bindings"] => {
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, binding] of Rec.toEntries(recordOf(value))) {
    if (typeof binding === "string" || typeof binding === "boolean" || binding === null) {
      result[key] = binding;
    } else if (typeof binding === "number" && Number.isFinite(binding)) {
      result[key] = binding;
    }
  }
  return Rec.isEmptyRecord(result) ? null : result;
};

/** One checkpoint as the report keeps it. Only a failed or partial checkpoint keeps its repair fields. */
const referencesOf = (value: unknown): CheckpointRecord["references"] =>
  Arr.flatMap(listOf(value), (reference) => {
    const entry = recordOf(reference);
    const title = stringOrNull(entry["title"]);
    const url = stringOrNull(entry["url"]);
    return title === null || url === null ? [] : [{ title, url }];
  });

type RepairFields = Pick<
  CheckpointRecord,
  | "details"
  | "details_bindings"
  | "recommendation"
  | "recommendation_bindings"
  | "why"
  | "code_example"
  | "references"
>;

const noRepair: RepairFields = {
  details: null,
  details_bindings: null,
  recommendation: null,
  recommendation_bindings: null,
  why: null,
  code_example: null,
  references: [],
};

/** The repair fields of a failed or partial checkpoint. */
const repairFields = (fields: Readonly<Record<string, unknown>>): RepairFields => ({
  details: stringOrNull(fields["details"]),
  details_bindings: bindingsOf(fields["details_bindings"]),
  recommendation: stringOrNull(fields["recommendation"]),
  recommendation_bindings: bindingsOf(fields["recommendation_bindings"]),
  why: stringOrNull(fields["why"]),
  code_example: stringOrNull(fields["code_example"]),
  references: referencesOf(fields["references"]),
});

const checkpointRecord = (value: unknown): CheckpointRecord | null => {
  const fields = recordOf(value);
  const id = stringOrNull(fields["id"]);
  const status = stringOrNull(fields["status"]);
  if (id === null || status === null) {
    return null;
  }
  return {
    id,
    name: stringOrNull(fields["name"]),
    status,
    score: numberOrNull(fields["score"]),
    max_score: numberOrNull(fields["max_score"]),
    score_role: stringOrNull(fields["score_role"]),
    ...(status === "fail" || status === "partial" ? repairFields(fields) : noRepair),
  };
};

/** The category records of the `categories` of a scan, also of a stored scan. */
export const categoryRecords = (categories: unknown): ReadonlyArray<CategoryRecord> =>
  Arr.map(listOf(categories), (category): CategoryRecord => {
    const fields = recordOf(category);
    return {
      category: stringOrNull(fields["category"]) ?? "",
      score: numberOrNull(fields["score"]),
      checkpoints: Arr.flatMap(listOf(fields["checkpoints"]), (checkpoint) => {
        const record = checkpointRecord(checkpoint);
        return record === null ? [] : [record];
      }),
    };
  });

/** The surfaces of a stored scan. `applicable?/3` of Phoenix read `["website"]` when they are absent. */
const storedSurfaces = (classification: unknown): ReadonlyArray<string> => {
  const surfaces = Arr.filter(
    listOf(recordOf(classification)["surfaces"]),
    (surface): surface is string => typeof surface === "string",
  );
  return Arr.isReadonlyArrayNonEmpty(surfaces) ? surfaces : ["website"];
};

/**
 * The record of a page that Phoenix stored in a report: `json_safe/1` of its
 * scan result with `url`, `status` and `error`, or a blocked or failed
 * attempt with the `inspect/1` text of its reason as `error`.
 */
export const storedPageRecord = (value: unknown): AuditPage => {
  const fields = recordOf(value);
  const url = stringOrNull(fields["url"]) ?? "";
  const status = fields["status"];
  if (status !== "completed") {
    return {
      url,
      status: status === "blocked" ? "blocked" : "failed",
      overall_score: null,
      letter_grade: null,
      surfaces: [],
      categories: [],
      error: stringOrNull(fields["error"]),
    };
  }
  return {
    url,
    status: "completed",
    overall_score: numberOrNull(fields["overall_score"]),
    letter_grade: stringOrNull(fields["letter_grade"]),
    surfaces: storedSurfaces(fields["surface_classification"]),
    categories: categoryRecords(fields["categories"]),
    error: null,
  };
};
