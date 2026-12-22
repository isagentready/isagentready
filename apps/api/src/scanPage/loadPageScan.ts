/**
 * The reads of the page of one page scan: the row with its target, the page
 * report and the history of the page. `@isagentready/scan-page/page-scan-build`
 * makes the view model.
 */
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { QueryError } from "@isagentready/db/Errors";
import {
  PAGE_SCAN_COOLDOWN_MS,
  type PageScanDetail,
  PageScanning,
} from "@isagentready/db/PageScanning";
import type { PageScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import { renderPageMarkdown } from "@isagentready/report/page/markdown";
import { buildPagePrompt } from "@isagentready/report/page/prompt";
import type { Locale } from "@isagentready/report/routes";
import type { ScanState } from "@isagentready/scan-page/model";
import type { PageScanModel } from "@isagentready/scan-page/page-scan";
import { buildPageScan } from "@isagentready/scan-page/page-scan-build";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { loadPageReport } from "../reports/builder.ts";
import { toAsciiHost } from "../scans/asciiHost.ts";
import { publicDomain } from "../scans/target.ts";
import { isFullUuid } from "./load.ts";

/** The number of page scans in the history of a page. */
const HISTORY_LIMIT = 10;

export interface PageScanQuery {
  readonly domain: string;
  readonly scanId: string;
  readonly locale: Locale;
}

/** The ASCII form of a domain. A path and a stored target can hold two forms of one domain. */
const asciiDomain = (input: string): string | undefined => {
  const domain = publicDomain(input);
  return domain === undefined ? undefined : Option.getOrElse(toAsciiHost(domain), () => domain);
};

/** The page scan of an id, when it is a scan of the domain. */
const detailOf = ({
  domain,
  scanId,
}: PageScanQuery): Effect.Effect<Option.Option<PageScanDetail>, QueryError, PageScanning> =>
  Effect.gen(function* () {
    const expected = asciiDomain(domain);
    if (expected === undefined || !isFullUuid(scanId)) {
      return Option.none();
    }
    const found = yield* (yield* PageScanning).getScanDetail(Str.toLowerCase(scanId));
    return Option.filter(found, ({ target }) => asciiDomain(target.domain) === expected);
  });

type Reads = PageScanning | PageScanDocumentStore | Scanning | Benchmarks;

/** The report of a completed page scan. `None`: the scan has no result, or it is not readable. */
const reportOf = ({ scan }: PageScanDetail, locale: Locale) =>
  scan.status === "completed" ? loadPageReport(scan, locale) : Effect.succeedNone;

/** The view model of the page of one page scan. */
export const loadPageScan = (
  query: PageScanQuery,
): Effect.Effect<PageScanModel, QueryError, Reads> =>
  Effect.gen(function* () {
    const found = yield* detailOf(query);
    if (Option.isNone(found)) {
      return { kind: "missing" };
    }
    const { scan, target } = found.value;
    const pageScanning = yield* PageScanning;
    const { history, now, report } = yield* Effect.all(
      {
        report: reportOf(found.value, query.locale),
        history: pageScanning.history(target.id, HISTORY_LIMIT),
        now: Clock.currentTimeMillis,
      },
      { concurrency: "unbounded" },
    );
    return buildPageScan({
      scan,
      target,
      recent: scan.completed_at !== null && scan.completed_at > now - PAGE_SCAN_COOLDOWN_MS,
      history,
      report: Option.getOrNull(report),
    });
  });

/** The state of one page scan for the polling fallback. A page scan has no place in the queue. */
export const loadPageScanState = (
  scanId: string,
): Effect.Effect<Option.Option<ScanState>, QueryError, PageScanning> =>
  Effect.gen(function* () {
    if (!isFullUuid(scanId)) {
      return Option.none();
    }
    const scan = yield* (yield* PageScanning).getScan(Str.toLowerCase(scanId));
    return Option.map(scan, ({ error_message, id, status }) => ({
      id,
      status,
      queue_position: 0,
      error_message,
    }));
  });

/** The Markdown or the prompt of a completed page scan. */
export const loadPageScanExport = (
  query: PageScanQuery,
  format: "markdown" | "prompt",
): Effect.Effect<Option.Option<{ readonly text: string }>, QueryError, Reads> =>
  Effect.gen(function* () {
    const found = yield* detailOf(query);
    const report = Option.isNone(found)
      ? Option.none()
      : yield* reportOf(found.value, query.locale);
    return Option.map(report, (value) => ({
      text: format === "markdown" ? renderPageMarkdown(value) : buildPagePrompt(value),
    }));
  });
