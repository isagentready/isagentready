/**
 * The stored page scan that the page report reads: the R2 document
 * `page-scan-document/1` (docs/architecture/page-scans.md, "R2 document").
 *
 * `decodeStoredPageScan` validates a document at the boundary. After it, the
 * URL is the URL of a normalized page target, and the outcome agrees with the
 * access gate. The report can thus put the URL in a shell argument with quotes.
 */
import { methodology202701, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { siteDomain } from "@isagentready/scanner/site-domain";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { gateReasonOf } from "../access-gate.ts";
import { domainOfAscii, whatwgHostname } from "../dns-host.ts";
import {
  CategoryState,
  HeadlineCategoryId,
  OutcomeV4,
  percent,
  UnavailableReason,
} from "../next/report-v4.ts";
import { StoredCategory, type StoredCheckpoint } from "../stored-scan.ts";
import { pagePath } from "./path.ts";

/** The schema name of a page document. */
export const pageScanDocumentSchema = "page-scan-document/1";

/**
 * True for a domain in the form that `scanTarget` gives. The API and the
 * scan runner refuse a private host before a scan, and a report sends no
 * request, so this check does not repeat that rule.
 */
const isWebsiteDomain = (domain: string): boolean =>
  Option.exists(
    Option.flatMap(whatwgHostname(domain), domainOfAscii),
    (canonical) => canonical === domain && siteDomain(canonical) === domain,
  );

/** True for a path in the normalized form. */
const isPagePath = (path: string): boolean => {
  const page = pagePath(path);
  return page.ok && page.path === path;
};

/**
 * A URL without credentials, query and fragment: each of them can hold a
 * token. `None` for a value that is no HTTP or HTTPS URL.
 */
export const publicUrlOf = (value: string): Option.Option<string> =>
  Option.liftThrowable((text: string) => new URL(text))(value).pipe(
    Option.filter(({ protocol }) => protocol === "https:" || protocol === "http:"),
    Option.map(({ host, pathname, protocol }) => `${protocol}//${host}${pathname}`),
  );

const timePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

/** True for an ISO 8601 time in UTC of a real day. */
const isTime = (value: string): boolean =>
  timePattern.test(value) &&
  Option.exists(
    DateTime.make(value),
    (time) => Str.slice(0, 19)(DateTime.formatIso(time)) === Str.slice(0, 19)(value),
  );

const checked = (isValid: (value: string) => boolean, expected: string) =>
  Schema.String.check(
    Schema.makeFilter((value: string) => (isValid(value) ? undefined : `not ${expected}`)),
  );

/** The stored result of one headline category. */
const StoredCategoryScore = Schema.Struct({
  id: HeadlineCategoryId,
  state: CategoryState,
  percentage: Schema.NullOr(percent),
  unavailable_reason: Schema.NullOr(UnavailableReason),
});

const PageScanFields = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  domain: checked(isWebsiteDomain, "a website domain"),
  /** The URL of the target: the scheme, the domain and the path. */
  url: Schema.String,
  /** The URL of the page after the redirects. It can hold a query. */
  final_url: checked((value) => Option.isSome(publicUrlOf(value)), "an HTTP or HTTPS URL"),
  path: checked(isPagePath, "a normalized path"),
  status: Schema.Literal("completed"),
  methodology_version: Schema.Literal(methodology202701),
  outcome: OutcomeV4,
  page_score: Schema.NullOr(percent),
  category_scores: Schema.Array(StoredCategoryScore),
  surfaces: Schema.Array(Schema.String),
  completed_at: checked(isTime, "a time in UTC"),
}).check(
  Schema.makeFilter(({ domain, path, url }) =>
    url === `https://${domain}${path}` || url === `http://${domain}${path}`
      ? undefined
      : "the URL is not the URL of the domain and the path",
  ),
);

/** The id of the access gate checkpoint. */
export const gateId = version202701.gate.id;

/**
 * The failed gate checkpoint of a page scan, else `undefined`. One failed row
 * is enough: the rows behind it can describe the page that blocked the scanner.
 */
export const failedPageGate = (
  categories: ReadonlyArray<StoredCategory>,
): StoredCheckpoint | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(
      Arr.flatMap(categories, ({ checkpoints }) => checkpoints),
      ({ checkpoint_id, status }) => checkpoint_id === gateId && status === "fail",
    ),
  );

const accessReasons: ReadonlyArray<unknown> = [
  "access_challenge",
  "access_blocked",
  "access_error",
];

/** True for an outcome that the scoring can give with this gate checkpoint. */
const isOutcomeOf = (
  { reason, status }: typeof OutcomeV4.Type,
  failed: StoredCheckpoint | undefined,
): boolean => {
  switch (status) {
    case "scored":
      return failed === undefined && reason === null;
    case "not_measurable":
      return failed !== undefined && reason === gateReasonOf(failed);
    case "incomplete":
      return reason !== null && !Arr.contains(accessReasons, reason);
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

/** The fields of a page document that the report reads. */
export const StoredPageScan = Schema.Struct({
  schema: Schema.Literal(pageScanDocumentSchema),
  scan: PageScanFields,
  /** The evidence categories with their page checkpoints. */
  categories: Schema.Array(StoredCategory),
  /** The usage preferences of the page, in the shape of `training_exposure` of a site scan. */
  usage_preferences: Schema.optionalKey(Schema.Unknown),
}).check(
  Schema.makeFilter(({ categories, scan }) =>
    isOutcomeOf(scan.outcome, failedPageGate(categories))
      ? undefined
      : "the outcome does not agree with the access gate",
  ),
);
export type StoredPageScan = typeof StoredPageScan.Type;

/** The stored page scan could not be read: the document does not have the expected shape. */
export class StoredPageScanInvalid extends Schema.TaggedError<StoredPageScanInvalid>()(
  "@isagentready/report/StoredPageScanInvalid",
  { message: Schema.String },
) {}

const decode = Schema.decodeUnknownResult(StoredPageScan);

/** Reads a page document (the decoded JSON of `page-scans/<id>.json`). */
export const decodeStoredPageScan = (
  document: unknown,
): Result.Result<StoredPageScan, StoredPageScanInvalid> =>
  Result.mapError(
    decode(document),
    (issue) => new StoredPageScanInvalid({ message: String(issue) }),
  );
