/**
 * The page scan tools of the MCP endpoint: `scan_page` and `get_page_results`.
 * The server has them only when page scans are on. `scan_page` takes the
 * burst limit and the scan quota, as `scan_website` does. No log line here
 * holds the URL: the path of a page can hold a token.
 */
import { type Page, PageScanning } from "@isagentready/db/PageScanning";
import type { PageScanRow } from "@isagentready/db/Rows";
import type { PageReport } from "@isagentready/report/page/page-report";
import type { Locale } from "@isagentready/report/routes";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { baseUrlOf } from "../discovery/sites.ts";
import { loadPageReport } from "../reports/builder.ts";
import { failureLogFields } from "../scans/failureLog.ts";
import { initiatePageScan, type PageInitiationError } from "../scans/pageInitiation.ts";
import { findPageTarget, pageOf } from "../scans/pageTargets.ts";
import type { Fields } from "./protocol.ts";
import { rateLimited, reasonedToolError, toolError, toolJson } from "./results.ts";
import {
  BURST_LIMITED,
  burstAllowed,
  isFailingStatus,
  logRefused,
  parseLocale,
  parseOnlyFailing,
  type ToolContext,
} from "./toolCall.ts";

const targetOf = ({ domain, origin, path }: Page) => ({ url: `${origin}${path}`, domain, path });

const invalidUrl = (message: string): Fields =>
  reasonedToolError(`Invalid URL: ${message}`, { code: "invalid_url" });

/** `get_checkpoint` has the steps for the website, so a shorter text does not name it. */
const PAGE_HINTS = {
  compacted:
    "Compacted for MCP context limits. Read structuredContent: each issue, and each failed checkpoint in the categories and the panels, has the full fix steps and the verify command for this page.",
  capped: "Response exceeded the MCP text cap. Read structuredContent for the report of this page.",
};

const UNREADABLE = toolError("The page scan result is not readable. Try again later.");

/** Keeps the checkpoints that failed or partly passed. */
const failingOf = <C extends { readonly status: string }>(section: {
  readonly checkpoints: ReadonlyArray<C>;
}) => ({
  checkpoints: Arr.filter(section.checkpoints, ({ status }) => isFailingStatus(status)),
});

const onlyFailing = (report: PageReport): PageReport => ({
  ...report,
  categories: Arr.map(report.categories, (category) => ({ ...category, ...failingOf(category) })),
  panels: Arr.map(report.panels, (panel) => ({ ...panel, ...failingOf(panel) })),
});

const reportResult = (
  scan: PageScanRow,
  locale: Locale,
  project: (report: PageReport) => PageReport = (report) => report,
) =>
  Effect.map(
    loadPageReport(scan, locale),
    Option.match({
      onNone: () => UNREADABLE,
      onSome: (report) => toolJson(project(report), PAGE_HINTS),
    }),
  );

/** Logs the kind of an error, never its message, and gives the text to the client. */
const unavailable = (text: string) => (error: unknown) =>
  Effect.as(
    Effect.logError("MCP page scan call failed").pipe(Effect.annotateLogs(failureLogFields(error))),
    toolError(text),
  );

const notStarted = unavailable("The page scan could not be started. Try again later.");
const notRead = unavailable("The page scan results are temporarily unavailable. Try again later.");

/** The tool error of a page scan that did not start. */
const initiationError = (error: PageInitiationError) => {
  switch (error._tag) {
    case "@isagentready/api/ScanValidationFailed":
      return Effect.succeed(invalidUrl(error.message));
    case "@isagentready/api/PageScanRateLimited":
      return Effect.as(
        logRefused("scan_page", error.reason === "scan_quota" ? "hourly" : "domain"),
        rateLimited(error.retryAfterSeconds),
      );
    default:
      return notStarted(error);
  }
};

const startPage = (url: string, locale: Locale, context: ToolContext) =>
  Effect.gen(function* () {
    if (!(yield* burstAllowed(context))) {
      yield* logRefused("scan_page", "burst");
      return BURST_LIMITED;
    }
    const initiated = yield* initiatePageScan(
      url,
      { kind: "ip", ip: context.clientIp },
      context.settings,
    ).pipe(Effect.result);
    if (Result.isFailure(initiated)) {
      return yield* initiationError(initiated.failure);
    }
    const { scan, state, target } = initiated.success;
    if (state === "cooldown") {
      return yield* reportResult(scan, locale);
    }
    const page = targetOf(target);
    return toolJson({
      state: "started",
      id: scan.id,
      target: page,
      message: `Page scan started for ${page.url}. Call get_page_results with this URL for the report.`,
      report_url: `${baseUrlOf(context.site)}/${locale}/scan/${page.domain}/pages/${scan.id}`,
    });
  });

/** An active page scan of the page, or else its newest completed page scan. */
const newestScan = (page: Page) =>
  Effect.gen(function* () {
    const target = yield* findPageTarget(page);
    if (Option.isNone(target)) {
      return Option.none();
    }
    const pageScanning = yield* PageScanning;
    const recent = yield* pageScanning.activeOrRecentScan(target.value.id);
    return Option.isSome(recent)
      ? recent
      : Arr.head(yield* pageScanning.history(target.value.id, 1));
  });

const pageResults = (page: Page, locale: Locale, failing: boolean, readOnly: boolean) =>
  Effect.gen(function* () {
    const target = targetOf(page);
    const newest = yield* newestScan(page);
    if (Option.isNone(newest)) {
      return toolJson({
        state: "not_found",
        target,
        message: `No completed page scan found for ${target.url}.${readOnly ? "" : " Use the scan_page tool to start one."}`,
        report_url: null,
      });
    }
    const scan = newest.value;
    if (scan.status === "completed") {
      return yield* reportResult(scan, locale, failing ? onlyFailing : undefined);
    }
    return toolJson({
      state: scan.status,
      id: scan.id,
      target,
      message: `The page scan is ${scan.status}. Try again in a few seconds for the report.`,
      report_url: null,
    });
  });

type PageToolServices =
  | Effect.Services<ReturnType<typeof startPage>>
  | Effect.Services<ReturnType<typeof pageResults>>;

type PageTool = (
  url: string,
  args: Fields,
  context: ToolContext,
) => Effect.Effect<Fields, never, PageToolServices>;

export const scanPage: PageTool = (url, args, context) =>
  Result.match(parseLocale(args["locale"]), {
    onFailure: (message) => Effect.succeed(toolError(message)),
    onSuccess: (locale) => Effect.catch(startPage(url, locale, context), notRead),
  });

export const getPageResults: PageTool = (url, args, context) => {
  const options = Result.all({
    locale: parseLocale(args["locale"]),
    failing: parseOnlyFailing(args["only_failing"]),
  });
  if (Result.isFailure(options)) {
    return Effect.succeed(toolError(options.failure));
  }
  return Result.match(pageOf(url), {
    onFailure: (message) => Effect.succeed(invalidUrl(message)),
    onSuccess: (page) =>
      Effect.catch(
        pageResults(page, options.success.locale, options.success.failing, context.scope.readOnly),
        notRead,
      ),
  });
};
