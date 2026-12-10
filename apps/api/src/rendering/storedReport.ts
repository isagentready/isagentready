/**
 * The public v3 report of a stored scan, the input of the PDF and the OG
 * image. The API unit reads the R2 document (`loadStoredScan`, checked
 * against its SHA-256) and owns the builder without benchmark rates
 * (`projectionBuilder`): a render then reads only the stored scan and
 * gives the same output on a retry.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import { isContractV4Scan } from "@isagentready/report/generation";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import { buildV4 } from "@isagentready/report/v4";
import type { ReportV3 } from "@isagentready/report/schema";
import type { StoredScan } from "@isagentready/report/stored-scan";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { loadStoredScan, projectionBuilder, projectionDependencies } from "../reports/builder.ts";

export interface LoadedReport {
  readonly scan: StoredScan;
  readonly report: ReportV3 | ReportV4;
}

/**
 * The report of a completed scan in the locale. `None` for a scan without a
 * document: there is nothing to render.
 */
export const loadReport = (
  scanId: string,
  domain: string,
  options: { readonly locale: "en" | "nl" },
): Effect.Effect<
  Option.Option<LoadedReport>,
  QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore
> =>
  Effect.map(loadStoredScan(scanId), (loaded) =>
    Option.flatMap(loaded, ({ scan }) =>
      Option.map(
        Result.getSuccess<ReportV3 | ReportV4, unknown>(
          isContractV4Scan(scan)
            ? buildV4(projectionBuilder, projectionDependencies, scan, domain, options)
            : projectionBuilder.buildV3(scan, domain, options),
        ),
        (report) => ({ scan, report }),
      ),
    ),
  );
