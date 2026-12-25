/**
 * The view model of the page of one page scan
 * (docs/architecture/page-scans.md, "The page scan route"). The API Worker
 * builds it with `page-scan-build.ts`. The web app decodes it on the server
 * and renders it.
 *
 * The path of a target is text of a visitor, and it can hold a token. Only
 * the body of the page shows it: no title, log line or event gets it.
 *
 * The browser imports the types of this module only (`import type`), so the
 * Effect schema stays out of the browser bundle.
 */
import {
  CategoryState,
  HeadlineCategoryId,
  OutcomeV4,
  PanelV4,
  percent,
  points,
  UnavailableReason,
} from "@isagentready/report/next/report-v4";
import { PageAccessGate, PageSiteBlock, ScoreBand } from "@isagentready/report/page/page-report";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { ScanSummary } from "./model.ts";
import { Checkpoint, JourneyStepView, PageIssueView } from "./report-v4.ts";

const NullableString = Schema.NullOr(Schema.String);
const checkpoints = Schema.Array(Checkpoint);

/** The scanned page. */
const PageTargetView = Schema.Struct({
  /** The exact URL. A form posts it to scan the page again. */
  url: Schema.String,
  /** The URL as text: bounded, on one line. */
  url_text: Schema.String,
  /** The path as text: bounded, on one line. */
  path_text: Schema.String,
});

/** Where the redirects of the page ended, when that is another URL. */
const RedirectView = Schema.Struct({
  /** The URL as text: bounded, on one line. */
  url_text: Schema.String,
  /** The host of the URL, when it is not the host of the target. */
  other_host: NullableString,
});

/** The newest result of the site. It is context, not a part of the page result. */
const SiteCardView = Schema.Struct({
  ...Struct.pick(PageSiteBlock.fields, ["url", "overall_score", "letter_grade", "scanned_at"]),
  /** The site scan used another scheme than the page scan. */
  other_scheme: Schema.Boolean,
});

/** The fields of the page report `page-1` that the page sends to the browser. */
export const PageReportView = Schema.Struct({
  methodology_version: Schema.String,
  outcome: OutcomeV4,
  /** `null` without a score, and while the page score is not public. */
  page_score: Schema.NullOr(percent),
  score_bands: Schema.NullOr(Schema.Array(ScoreBand)),
  redirect: Schema.NullOr(RedirectView),
  access_gate: Schema.NullOr(Schema.Struct({ ...PageAccessGate.fields, checkpoint: Checkpoint })),
  categories: Schema.Array(
    Schema.Struct({
      id: HeadlineCategoryId,
      label: Schema.String,
      weight: points,
      state: CategoryState,
      percentage: Schema.NullOr(percent),
      /** The part of the page score that the category holds, from 0 to 100. */
      share: Schema.NullOr(Schema.Finite),
      unavailable_reason: Schema.NullOr(UnavailableReason),
      checkpoints,
    }),
  ),
  panels: Schema.Array(PanelV4.mapFields((panel) => ({ ...panel, checkpoints }))),
  issues: Schema.Array(PageIssueView),
  journey: Schema.Array(JourneyStepView),
  site: Schema.NullOr(SiteCardView),
});
export type PageReportView = typeof PageReportView.Type;

/** One completed page scan of the same page. */
const PageHistoryEntry = Schema.Struct({
  id: Schema.String,
  completed_at: NullableString,
  outcome: Schema.NullOr(OutcomeV4.fields.status),
});

/** The page of one page scan. */
export const PageScanModel = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("missing") }),
  Schema.Struct({
    kind: Schema.Literal("page-scan"),
    domain: Schema.String,
    target: PageTargetView,
    scan: ScanSummary,
    /** The scan completed inside the cooldown, so a new scan of the page gives this result. */
    recent: Schema.Boolean,
    history: Schema.Array(PageHistoryEntry),
    /** `null` for a scan that is not completed, and for a result that is not readable. */
    report: Schema.NullOr(PageReportView),
  }),
]);
export type PageScanModel = typeof PageScanModel.Type;
export type PageScanView = Extract<PageScanModel, { readonly kind: "page-scan" }>;

/** An export of a completed page report. */
export const PageScanExport = Schema.Struct({ text: Schema.String });
export type PageScanExport = typeof PageScanExport.Type;
