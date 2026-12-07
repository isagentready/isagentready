/**
 * The outcome imports of the monitoring settings. Port of the
 * `import_search_console` and `import_crawler_log` events of `MonitoringLive`
 * (`run_outcome_import/3`).
 *
 * The web Worker first asks for the access check only (`checkOnly`), so it
 * reads no upload of a session that may not import. Then it sends the import
 * as the raw body: the IARSC1 envelope of
 * the two Search Console exports, or the CSV bytes of a crawler log. The
 * endpoint authorizes the session before it reads the body, then reads at
 * most the limit of the import. A crawler log goes to the importer as a
 * stream of its declared size, so it never sits in memory as one value.
 */
import type { QueryError } from "@isagentready/db/Errors";
import type { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { Outcomes } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import type { ActionAnswer, OutcomeImportKind } from "@isagentready/monitoring-page/model";
import type { MonitoringSecrets } from "@isagentready/monitoring/Secrets";
import { envelopeMaxBytes } from "@isagentready/outcomes/envelope";
import { importCrawlerLog, importSearchConsole } from "@isagentready/outcomes/imports";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { readBody } from "../http/frame/body.ts";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import {
  alert,
  answer,
  locked,
  outcomeImportsPath,
  type SiteRequest,
  status,
  withManageSite,
} from "./actions.ts";

/** `CsvLimits.crawler_log_max_bytes/0`. */
const CRAWLER_LOG_MAX_BYTES = 25 * 1024 * 1024;

/** The largest body of each kind: the limit of the importer. */
export const outcomeImportLimits: Readonly<Record<OutcomeImportKind, number>> = {
  search_console: envelopeMaxBytes,
  crawler_log: CRAWLER_LOG_MAX_BYTES,
};

/** The hourly limits of `RateLimit.check_outcome_import/2`. */
const IMPORTS_PER_IP_PER_HOUR = 30;
const IMPORTS_PER_SITE_PER_HOUR = 10;

/** The reasons of `@outcome_invalid_file_reasons` of `MonitoringLive`. */
const INVALID_FILE_REASONS: ReadonlySet<string> = new Set([
  "invalid_encoding",
  "line_too_long",
  "malformed_csv",
  "invalid_file",
  "empty_file",
  "invalid_column_count",
  "invalid_row",
  "invalid_value",
  "invalid_decimal",
  "invalid_path",
  "duplicate_date",
  "invalid_filter_row",
  "non_global_ip",
  "unsupported_method",
  "user_agent_too_long",
  "referer_too_long",
]);

const ERROR_KEYS: Readonly<Record<string, string>> = {
  rate_limited: "outcome_error_rate_limited",
  file_too_large: "outcome_error_file_too_large",
  invalid_header: "outcome_error_invalid_header",
  import_conflict: "outcome_error_duplicate",
  crawler_sources_unavailable: "outcome_error_crawler_sources",
  date_span_too_large: "outcome_error_too_much_data",
  too_many_rows: "outcome_error_too_much_data",
  property_mismatch: "outcome_error_other_site",
  host_mismatch: "outcome_error_other_site",
  missing_search_type: "outcome_error_filters",
  query_filter_not_allowed: "outcome_error_filters",
};

/** The copy key of a failed import. Port of `outcome_error_key/1`. */
export const outcomeErrorKey = (reason: string): string =>
  ERROR_KEYS[reason] ??
  (INVALID_FILE_REASONS.has(reason) ? "outcome_error_invalid_file" : "outcome_error_failed");

/** The request of one import. */
interface OutcomeImportInput extends SiteRequest {
  readonly siteId: string;
  readonly kind: OutcomeImportKind;
  readonly ip: string;
  readonly request: HttpServerRequest.HttpServerRequest;
  /**
   * Only the access check, before the web Worker reads the upload: the answer
   * has no redirect when the session may import. The body is not read.
   */
  readonly checkOnly: boolean;
}

/** `RateLimit.check_outcome_import/2`: first the client address, then the site. */
const rateLimited = (input: OutcomeImportInput): Effect.Effect<boolean, never, RequestQuota> =>
  Effect.gen(function* () {
    const quota = yield* RequestQuota;
    const byIp = yield* quota.hit(`outcome-import-ip:${input.ip}`, IMPORTS_PER_IP_PER_HOUR);
    if (byIp._tag === "Denied") {
      return true;
    }
    const bySite = yield* quota.hit(
      `outcome-import-site:${input.siteId}`,
      IMPORTS_PER_SITE_PER_HOUR,
    );
    return bySite._tag === "Denied";
  });

/** The declared size of the body, or `None` for a missing or broken `content-length`. */
const declaredSize = (request: HttpServerRequest.HttpServerRequest): Option.Option<number> => {
  const header = request.headers["content-length"];
  const value = header === undefined || header === "" ? Number.NaN : Number(header);
  return Number.isSafeInteger(value) && value >= 0 ? Option.some(value) : Option.none();
};

/** The body of an import is larger than its limit, or its size is unknown. */
class BodyRefused extends Schema.TaggedError<BodyRefused>()(
  "@isagentready/api/OutcomeBodyRefused",
  { reason: Schema.Literals(["file_too_large", "invalid_file"]) },
) {}

type ImportFailure =
  | { readonly _tag: "@isagentready/outcomes/OutcomeNotFound" }
  | { readonly _tag: "@isagentready/outcomes/CrawlerSourcesUnavailable" }
  | { readonly _tag: "@isagentready/outcomes/ImportRefused"; readonly reason: string }
  | BodyRefused
  | QueryError;

/** The services of an import. */
export type OutcomeImportServices =
  | Monitoring
  | MonitoringAccess
  | MonitoringSecrets
  | Outcomes
  | Scanning
  | RequestQuota
  | SecureRandom.SecureRandom;

/** Runs the import of one kind. */
const runImport = (
  input: OutcomeImportInput,
  domain: string,
  requestId: string,
): Effect.Effect<OutcomeImportKind, ImportFailure, Outcomes | Scanning> => {
  const limit = outcomeImportLimits[input.kind];
  const size = declaredSize(input.request);
  if (Option.isSome(size) && size.value > limit) {
    return Effect.fail(new BodyRefused({ reason: "file_too_large" }));
  }
  switch (input.kind) {
    case "search_console":
      return readBody(input.request, limit).pipe(
        Effect.mapError(() => new BodyRefused({ reason: "file_too_large" })),
        Effect.flatMap((envelope) =>
          importSearchConsole({ siteId: input.siteId, requestId, property: domain, envelope }),
        ),
        Effect.as<OutcomeImportKind>("search_console"),
      );
    case "crawler_log":
      return Option.isNone(size)
        ? Effect.fail(new BodyRefused({ reason: "invalid_file" }))
        : importCrawlerLog({
            siteId: input.siteId,
            requestId,
            log: { size: size.value, chunks: input.request.stream },
          }).pipe(
            Effect.catchTag("HttpServerError", () =>
              Effect.fail(new BodyRefused({ reason: "invalid_file" })),
            ),
            Effect.as<OutcomeImportKind>("crawler_log"),
          );
    default: {
      const exhaustive: never = input.kind;
      return exhaustive;
    }
  }
};

const importedKey = (kind: OutcomeImportKind): string =>
  kind === "search_console" ? "outcome_imported_search_console" : "outcome_imported_crawler_log";

/** The answer of a failed import: the locked page or the message of `outcome_error_key/1`. */
const failureAnswer = (
  input: OutcomeImportInput,
  siteId: string,
  path: string,
  failure: ImportFailure,
): Effect.Effect<ActionAnswer, QueryError> => {
  switch (failure._tag) {
    case "@isagentready/outcomes/OutcomeNotFound":
      return Effect.succeed(locked(input, siteId));
    case "@isagentready/outcomes/CrawlerSourcesUnavailable":
      return Effect.succeed(answer(path, alert(outcomeErrorKey("crawler_sources_unavailable"))));
    case "@isagentready/outcomes/ImportRefused":
    case "@isagentready/api/OutcomeBodyRefused":
      return Effect.succeed(answer(path, alert(outcomeErrorKey(failure.reason))));
    case "@isagentready/db/DatabaseError":
    case "@isagentready/db/LimitExceeded":
      return Effect.fail(failure);
    default: {
      const exhaustive: never = failure;
      return exhaustive;
    }
  }
};

/**
 * One import of the settings page. The answer redirects to the panel with
 * its message, or locks the page as every other site action does.
 */
export const importOutcomes = (
  input: OutcomeImportInput,
): Effect.Effect<ActionAnswer, QueryError, OutcomeImportServices> =>
  withManageSite(input, ({ site, siteId }) =>
    Effect.gen(function* () {
      const path = outcomeImportsPath(input.locale, siteId);
      if (site.status !== "verified") {
        return locked(input, siteId);
      }
      if (input.checkOnly) {
        return answer(null, null);
      }
      if (yield* rateLimited(input)) {
        return answer(path, alert(outcomeErrorKey("rate_limited")));
      }
      const website = yield* (yield* Scanning).getWebsite(site.website_id);
      const domain = Option.match(website, { onNone: () => "", onSome: (row) => row.domain });
      const requestId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
      const imported = yield* Effect.result(runImport(input, domain, requestId));
      return Result.isSuccess(imported)
        ? answer(path, status(importedKey(imported.success)))
        : yield* failureAnswer(input, siteId, path, imported.failure);
    }),
  );
