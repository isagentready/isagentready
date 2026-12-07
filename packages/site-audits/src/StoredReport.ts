/**
 * The conversion of a site audit report that Phoenix stored in
 * `site_audit_runs.report` to the stored form of the Worker (`ReportWire.ts`).
 *
 * Phoenix kept the complete scan of each page (`json_safe/1`). The Worker
 * keeps the compact page record (`PageRecord.ts`), so each page becomes the
 * record that a new audit writes. The other fields of the report keep their
 * values. The answer is the JSON text of the converted report, or `null`
 * when the report does not have the shape of the Worker after the
 * conversion. This module imports no scanner code, so a plain Node run of
 * `tools/etl` can load it.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { storedPageRecord } from "./PageRecord.ts";
import { AuditReportWire } from "./ReportWire.ts";

const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
const decodeWire = Schema.decodeUnknownResult(AuditReportWire);
const encodeWire = Schema.encodeUnknownResult(Schema.fromJsonString(AuditReportWire));

/** The report text in the stored form of the Worker, or `null`. */
export const convertStoredReport = (text: string): string | null => {
  const parsed = decodeJson(text);
  if (Result.isFailure(parsed) || !Predicate.isObject(parsed.success)) {
    return null;
  }
  const report = parsed.success;
  const pages = Reflect.get(report, "pages");
  const probes = Reflect.get(report, "infrastructure_probes");
  const converted = {
    ...report,
    pages: Arr.isArray(pages) ? Arr.map(pages, storedPageRecord) : pages,
    // Phoenix added the probes later; an older report has none.
    infrastructure_probes: probes ?? [],
  };
  return Option.getOrNull(
    Option.flatMap(Result.getSuccess(decodeWire(converted)), (wire) =>
      Result.getSuccess(encodeWire(wire)),
    ),
  );
};

const decodeStored = Schema.decodeUnknownResult(Schema.fromJsonString(AuditReportWire));

/** True when the reader of the Worker decodes the text of a stored report. */
export const isStoredReport = (text: string): boolean => Result.isSuccess(decodeStored(text));
