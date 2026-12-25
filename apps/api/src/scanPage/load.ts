/**
 * The reads of the scan page. Port of the data part of `ScanLive.mount/3`,
 * `handle_params/3` and `PublicReportNegotiation`: the latest scan of a
 * domain or one stored scan, its document, the history, the comparison and
 * the website headline. `@isagentready/scan-page/build` makes the view model.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning, type ScanWithDomain } from "@isagentready/db/Scanning";
import { isContractV4Scan } from "@isagentready/report/generation";
import { renderMarkdown } from "@isagentready/report/markdown";
import { renderMarkdownV4 } from "@isagentready/report/markdown-v4";
import { buildPrompt, buildPromptV4 } from "@isagentready/report/prompt";
import { buildV4 } from "@isagentready/report/v4";
import type { Locale } from "@isagentready/report/routes";
import { decodeStoredScan, type StoredScan } from "@isagentready/report/stored-scan";
import { buildScanPage, type SiteKey } from "@isagentready/scan-page/build";
import { boundStoredScan } from "@isagentready/scan-page/stored";
import type { ScanPageModel, ScanState } from "@isagentready/scan-page/model";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import { Rankings } from "@isagentready/db/Rankings";
import { checkpointCatalog, pageBuilder, reportBuilder } from "../reports/builder.ts";
import { catalogTexts } from "../reports/texts.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";

/** The number of history entries on the page, as `list_public_scan_history(domain, limit: 10)`. */
const HISTORY_LIMIT = 10;

const fullUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** `full_uuid?/1` of `ScanLive`. */
export const isFullUuid = (value: string): boolean => fullUuid.test(value);

export interface ScanPageQuery {
  readonly domain: string;
  /** The scan id of a snapshot path, or `null` for the latest scan. */
  readonly scanId: string | null;
  readonly compareTo: string | null;
  readonly locale: Locale;
  readonly site: SiteKey;
}

type Reads = Scanning | ScanDocumentStore;

/** The stored scan of a completed scan row, or `None` when its document is missing or broken. */
const storedScanOf = (
  scan: ScanWithDomain,
): Effect.Effect<Option.Option<StoredScan>, QueryError | ScanDocumentError, Reads> =>
  Effect.gen(function* () {
    if (scan.status !== "completed" || scan.document_sha256 === null) {
      return Option.none();
    }
    const store = yield* ScanDocumentStore;
    const raw = yield* store.get(scan.id, scan.document_sha256);
    const decoded = decodeStoredScan(raw);
    if (Result.isFailure(decoded)) {
      yield* Effect.logError("A stored scan document does not decode").pipe(
        Effect.annotateLogs({ scanId: scan.id, error: decoded.failure.message }),
      );
      return Option.none();
    }
    // One bound for the page and both exports (`scan-page/stored.ts`).
    return Option.some(boundStoredScan(decoded.success));
  });

/** The scan of the page: the latest scan, or the completed scan of a snapshot path. */
const scanOfQuery = (
  domain: string,
  query: ScanPageQuery,
): Effect.Effect<Option.Option<ScanWithDomain>, QueryError, Scanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    return query.scanId === null
      ? yield* scanning.latestScanByDomain(domain)
      : yield* scanning.scanForDomain(domain, query.scanId, { completedOnly: true });
  });

/** `load_comparison/2`: a completed scan of the same domain. */
const comparedScan = (
  domain: string,
  scan: ScanWithDomain,
  compareTo: string | null,
): Effect.Effect<Option.Option<StoredScan>, QueryError | ScanDocumentError, Reads> =>
  Effect.gen(function* () {
    if (compareTo === null || !isFullUuid(compareTo) || scan.status !== "completed") {
      return Option.none();
    }
    const scanning = yield* Scanning;
    const other = yield* scanning.scanForDomain(domain, compareTo, { completedOnly: true });
    return Option.isSome(other) ? yield* storedScanOf(other.value) : Option.none();
  });

/**
 * The other reads of the page. The scan row decides them and they do not need one another, so they
 * run together: a visitor waits for the slowest read, not for the sum.
 */
const readsOfScan = (domain: string, scan: ScanWithDomain, compareTo: string | null) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const rankings = yield* Rankings;
    const completed = scan.status === "completed";
    // Only a page with a readable document shows the benchmark, so only that page waits for this
    // read and fails with it.
    const completedBuilder = yield* Effect.forkChild(pageBuilder(completed));
    const reads = yield* Effect.all(
      {
        stored: storedScanOf(scan),
        compared: comparedScan(domain, scan, compareTo),
        history: scanning.publicScanHistory(domain, HISTORY_LIMIT),
        website: scanning.getWebsiteByDomain(domain),
        queuePosition:
          scan.status === "pending" ? scanning.queuePosition(scan.id) : Effect.succeed(0),
        position: completed ? rankings.rankOf(scan.id) : Effect.succeedNone,
      },
      { concurrency: "unbounded" },
    );
    const dependencies = Option.isSome(reads.stored)
      ? yield* Fiber.join(completedBuilder)
      : yield* pageBuilder(false);
    return { ...reads, dependencies };
  });

/** The view model of the scan page. */
export const loadScanPage = (
  query: ScanPageQuery,
): Effect.Effect<ScanPageModel, QueryError | ScanDocumentError, Reads | Benchmarks | Rankings> =>
  Effect.gen(function* () {
    const domain = yield* publicWebsiteDomain(query.domain);
    if (domain === undefined || (query.scanId !== null && !isFullUuid(query.scanId))) {
      return { kind: "missing", domain: query.scanId === null ? (domain ?? null) : null };
    }
    const found = yield* scanOfQuery(domain, query);
    if (Option.isNone(found)) {
      return { kind: "missing", domain };
    }
    const scan = found.value;
    const { stored, compared, history, website, queuePosition, position, dependencies } =
      yield* readsOfScan(domain, scan, query.compareTo);
    return buildScanPage(dependencies, {
      locale: query.locale,
      site: query.site,
      domain,
      snapshot: query.scanId !== null,
      scan,
      queuePosition,
      history,
      stored: Option.getOrNull(stored),
      compareTo: query.compareTo,
      compared: Option.getOrNull(compared),
      website: Option.getOrNull(website),
      position: Option.getOrNull(position),
    });
  });

/** The progress state of one scan for the polling fallback. */
export const loadScanState = (
  scanId: string,
): Effect.Effect<Option.Option<ScanState>, QueryError, Scanning> =>
  Effect.gen(function* () {
    if (!isFullUuid(scanId)) {
      return Option.none();
    }
    const scanning = yield* Scanning;
    const scan = yield* scanning.getScan(scanId);
    if (Option.isNone(scan)) {
      return Option.none();
    }
    const queuePosition =
      scan.value.status === "pending" ? yield* scanning.queuePosition(scanId) : 0;
    return Option.some({
      id: scan.value.id,
      status: scan.value.status,
      queue_position: queuePosition,
      error_message: scan.value.error_message,
    });
  });

/** An export and the canonical path of its report. */
interface ScanExport {
  readonly text: string;
  readonly path: string;
}

/** The completed stored scan of a page query and its canonical domain. */
const storedScanOfQuery = (
  query: ScanPageQuery,
): Effect.Effect<
  Option.Option<readonly [StoredScan, string]>,
  QueryError | ScanDocumentError,
  Reads
> =>
  Effect.gen(function* () {
    const domain = yield* publicWebsiteDomain(query.domain);
    if (domain === undefined || (query.scanId !== null && !isFullUuid(query.scanId))) {
      return Option.none();
    }
    const found = yield* scanOfQuery(domain, query);
    if (Option.isNone(found)) {
      return Option.none();
    }
    const stored = yield* storedScanOf(found.value);
    return Option.map(stored, (scan) => [scan, domain] as const);
  });

/** The export formats of a completed report. */
type ExportFormat = "markdown" | "prompt";

/**
 * The Markdown or the prompt of a completed report: `Markdown.render/1` of
 * `PublicReportNegotiation` and `Prompt.build/2`. `None` when the page has no
 * completed report.
 */
export const loadScanExport = (
  query: ScanPageQuery,
  format: ExportFormat,
): Effect.Effect<Option.Option<ScanExport>, QueryError | ScanDocumentError, Reads | Benchmarks> =>
  Effect.gen(function* () {
    const stored = yield* storedScanOfQuery(query);
    if (Option.isNone(stored)) {
      return Option.none();
    }
    const builder = yield* reportBuilder;
    const [scan, domain] = stored.value;
    const options = { locale: query.locale };
    if (isContractV4Scan(scan)) {
      const report = buildV4(
        builder,
        { texts: catalogTexts, catalog: yield* checkpointCatalog },
        scan,
        domain,
        options,
      );
      if (Result.isFailure(report)) {
        return Option.none();
      }
      return Option.some({
        text:
          format === "markdown" ? renderMarkdownV4(report.success) : buildPromptV4(report.success),
        path: query.scanId === null ? report.success.report_url : report.success.snapshot_url,
      });
    }
    const report = builder.buildV3(scan, domain, options);
    if (Result.isFailure(report)) {
      return Option.none();
    }
    return Option.some({
      text: format === "markdown" ? renderMarkdown(report.success) : buildPrompt(report.success),
      path: query.scanId === null ? report.success.report_url : report.success.snapshot_url,
    });
  });
