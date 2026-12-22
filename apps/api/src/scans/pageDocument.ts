/**
 * The R2 document of a completed page scan (`page-scan-document/1`) and the
 * D1 result that the workflow derives from it.
 * docs/architecture/page-scans.md, section "R2 document", defines the format.
 */
import type { PageScanDetail, PageScanResult } from "@isagentready/db/PageScanning";
import {
  decodeStoredPageScan,
  pageScanDocumentSchema,
  type StoredPageScan,
} from "@isagentready/report/page/stored-page-scan";
import type { PageScanResult as RunnerPageResult } from "@isagentready/scan-runner/protocol";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { documentCategories } from "./document.ts";
import { isoMicros } from "./time.ts";

/** Builds the document of a completed page scan from the runner result. */
const buildPageDocument = (input: {
  readonly detail: PageScanDetail;
  readonly result: RunnerPageResult;
  readonly completedAt: number;
}): unknown => {
  const { completedAt, detail, result } = input;
  const { scan, target } = detail;
  const { scores } = result;
  return {
    schema: pageScanDocumentSchema,
    scan: {
      id: scan.id,
      target_id: target.id,
      domain: target.domain,
      url: `${target.origin}${target.path}`,
      final_url: result.final_url,
      path: target.path,
      status: "completed",
      methodology_version: scan.methodology_version,
      outcome: scores.outcome,
      page_score: scores.page_score,
      category_scores: scores.categories,
      surfaces: scores.surfaces,
      scan_duration_ms: scan.started_at === null ? null : completedAt - scan.started_at,
      inserted_at: isoMicros(scan.inserted_at),
      started_at: scan.started_at === null ? null : isoMicros(scan.started_at),
      completed_at: isoMicros(completedAt),
      waf_info: result.waf_info,
    },
    // An evidence category has no weight in the page score. The headline categories have it.
    categories: documentCategories(result.categories, scores.checkpoint_roles, () => 0),
    usage_preferences: result.training_exposure,
  };
};

/** The result that D1 keeps. `None`: the outcome and the page score do not agree. */
const resultOf = ({
  outcome,
  page_score,
}: StoredPageScan["scan"]): Option.Option<PageScanResult> => {
  if (outcome.status === "scored") {
    return page_score === null
      ? Option.none()
      : Option.some({ outcome: outcome.status, pageScore: page_score });
  }
  return page_score === null
    ? Option.some({ outcome: outcome.status, pageScore: null })
    : Option.none();
};

interface PageCompletion {
  readonly result: PageScanResult;
  readonly completedAt: number;
}

/**
 * The completion of a stored page document. `None`: the page report cannot
 * read the document. The error of the decoder can quote the path of the page,
 * so it does not leave this function.
 */
export const pageCompletionOf = (document: unknown): Option.Option<PageCompletion> =>
  Option.flatMap(Result.getSuccess(decodeStoredPageScan(document)), ({ scan }) =>
    Option.map(resultOf(scan), (result) => ({
      result,
      completedAt: DateTime.toEpochMillis(DateTime.makeUnsafe(scan.completed_at)),
    })),
  );

/** The document of a page scan. `None`: the page report cannot read it. */
export const readablePageDocument = (
  input: Parameters<typeof buildPageDocument>[0],
): Option.Option<unknown> =>
  Option.filter(Option.some(buildPageDocument(input)), (document) =>
    Option.isSome(pageCompletionOf(document)),
  );
