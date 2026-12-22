/**
 * Builds the view model of a page scan (`page-scan.ts`) from its row, its
 * target and its page report. The report gives each score, order and label.
 * This module only selects and bounds what the page shows.
 *
 * While the page score is not public, the report has no score. The view then
 * also leaves out the points and the share of each checkpoint: without a score
 * they have no meaning on the page.
 */
import { categoryComposition } from "@isagentready/report/next/composition";
import type { PageReport } from "@isagentready/report/page/page-report";
import { lineText } from "@isagentready/report/site-text";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { failureKind, iso, type ScanRowInput } from "./build.ts";
import type { PageReportView, PageScanModel } from "./page-scan.ts";
import { checkpointView, issueView, journeyOf } from "./report-v4.ts";
import { boundedText, limits } from "./text.ts";

export interface PageScanInput {
  readonly scan: ScanRowInput;
  readonly target: { readonly origin: string; readonly domain: string; readonly path: string };
  readonly recent: boolean;
  /** The completed page scans of the target, the newest first. */
  readonly history: ReadonlyArray<{
    readonly id: string;
    readonly completed_at: number | null;
    readonly outcome: PageReport["outcome"]["status"] | null;
  }>;
  /** The report of a completed scan, or `null` when its result is not readable. */
  readonly report: PageReport | null;
}

/** The longest URL or path that the page shows, in code points. */
const shownUrl = 300;

/** A URL or a path as text on one line. */
export const urlText = (value: string): string => boundedText(lineText(value), shownUrl);

type Checkpoint = PageReport["categories"][number]["checkpoints"][number];
type CheckpointView = PageReportView["categories"][number]["checkpoints"][number];

const pageCheckpointView = (checkpoint: Checkpoint, hasScore: boolean): CheckpointView => {
  const { scope: _scope, ...fields } = checkpoint;
  const view = checkpointView(fields);
  return hasScore ? view : { ...view, share: null, score: null, max_score: null };
};

const redirectOf = ({ target }: PageReport): PageReportView["redirect"] => {
  if (target.final_url === target.url) {
    return null;
  }
  const host = URL.canParse(target.final_url) ? new URL(target.final_url).hostname : null;
  const own = new URL(target.url).hostname;
  return {
    url_text: urlText(target.final_url),
    other_host: host === null || host === own ? null : boundedText(host, limits.name),
  };
};

const schemeOf = (url: string): string => Str.split(url, ":")[0] ?? "";

const siteOf = ({ site, target }: PageReport): PageReportView["site"] =>
  site === null
    ? null
    : {
        url: boundedText(site.url, limits.name),
        overall_score: site.overall_score,
        letter_grade: site.letter_grade,
        scanned_at: site.scanned_at,
        other_scheme: schemeOf(site.url) !== schemeOf(target.url),
      };

/** The part of a page report that the page renders. */
export const pageReportView = (report: PageReport): PageReportView => {
  const hasScore = report.page_score !== null;
  const view = (checkpoint: Checkpoint): CheckpointView => pageCheckpointView(checkpoint, hasScore);
  return {
    methodology_version: report.methodology_version,
    outcome: report.outcome,
    page_score: report.page_score,
    score_bands: report.score_bands,
    redirect: redirectOf(report),
    access_gate:
      report.access_gate === null
        ? null
        : { ...report.access_gate, checkpoint: view(report.access_gate.checkpoint) },
    categories: Arr.map(report.categories, (category) => ({
      ...category,
      share: categoryComposition(report, category).share,
      checkpoints: Arr.map(category.checkpoints, view),
    })),
    panels: Arr.map(report.panels, (panel) => ({
      ...panel,
      checkpoints: Arr.map(panel.checkpoints, view),
    })),
    issues: Arr.map(report.issues, issueView),
    journey: journeyOf(report),
    site: siteOf(report),
  };
};

/** Builds the model of the page of one page scan. */
export const buildPageScan = ({
  history,
  recent,
  report,
  scan,
  target,
}: PageScanInput): PageScanModel => {
  const url = `${target.origin}${target.path}`;
  return {
    kind: "page-scan",
    domain: target.domain,
    target: { url, url_text: urlText(url), path_text: urlText(target.path) },
    scan: {
      progress_steps: "reported",
      id: scan.id,
      status: scan.status,
      error_message:
        scan.error_message === null ? null : boundedText(scan.error_message, limits.errorMessage),
      failure_kind: scan.status === "failed" ? failureKind(scan.error_message) : null,
      methodology_version: scan.methodology_version,
      completed_at: iso(scan.completed_at),
    },
    recent,
    history: Arr.map(history, (entry) => ({
      id: entry.id,
      completed_at: iso(entry.completed_at),
      outcome: entry.outcome,
    })),
    report: report === null ? null : pageReportView(report),
  };
};
