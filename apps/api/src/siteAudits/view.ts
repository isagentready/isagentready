/**
 * The view of one private order for the order page of the web app. Port of
 * `SiteAuditLive.put_order/2`, `status_text/2`, the availability rules of
 * the recheck and the retry, and `comparison/2`.
 *
 * The view holds values, not text: the web app picks the messages. Text
 * from the audited site (URLs, evidence) stays plain data with a bound on
 * its length and on the length of each list, so one hostile report cannot
 * make a page of many megabytes. The exports keep the complete report.
 */
import type { SiteAuditOrderRow, SiteAuditRunRow } from "@isagentready/db/Rows";
import { MAX_ATTEMPTS } from "@isagentready/db/SiteAudits";
import type { OrderWithRuns } from "@isagentready/db/SiteAudits";
import type { AuditReport, Finding } from "@isagentready/site-audits/report";
import { isTrustedCheckoutUrl } from "@isagentready/site-audits/stripe";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The bounds of the view. */
const viewBounds = {
  /** Characters of one value from the site (a URL, an error, evidence). */
  text: 2_048,
  /** Characters of a repair text or an example of the methodology. */
  longText: 8_000,
  /** Affected URLs shown per repair task. The exports list all. */
  affected: 50,
  /** Rows of the page table. The plan limit is at most 500. */
  pages: 500,
  /** References per repair task. */
  references: 10,
} as const;

type OrderState =
  | "pending"
  | "expired"
  | "refunded"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "preparing";

interface FindingView {
  readonly id: string;
  readonly title: string | null;
  readonly recommendation: string | null;
  readonly why: string | null;
  readonly codeExample: string | null;
  /** Only `http` and `https` references. */
  readonly references: ReadonlyArray<{ readonly title: string; readonly url: string }>;
  readonly affected: ReadonlyArray<{ readonly url: string; readonly detail: string | null }>;
  readonly affectedTotal: number;
}

interface PageView {
  readonly url: string;
  readonly status: "completed" | "blocked" | "failed";
  readonly score: number | null;
  readonly error: string | null;
}

interface ReportView {
  readonly overallScore: number | null;
  readonly scanned: number;
  readonly unavailable: number;
  readonly limit: number;
  readonly truncated: boolean;
  readonly methodologyVersion: string;
  readonly coreFindings: ReadonlyArray<FindingView>;
  readonly optionalFindings: ReadonlyArray<FindingView>;
  readonly pages: ReadonlyArray<PageView>;
  readonly pagesTotal: number;
}

interface ComparisonView {
  readonly comparable: boolean;
  readonly coverageChanged: boolean;
  readonly resolved: number;
  readonly new: number;
  readonly regressed: number;
}

interface OrderView {
  readonly id: string;
  readonly url: string;
  readonly state: OrderState;
  readonly orderStatus: SiteAuditOrderRow["status"];
  readonly maxPages: number;
  /** Progress of a running run: pages checked, pages unavailable. */
  readonly progress: { readonly checked: number; readonly unavailable: number } | null;
  /** The place of a queued run in the audit queue (1 is next), or `null`. */
  readonly queuePlace: number | null;
  readonly canResume: boolean;
  readonly canStartNew: boolean;
  readonly retryAvailable: boolean;
  readonly retryExhausted: boolean;
  /** The end of the recheck window in milliseconds, when a recheck is possible. */
  readonly recheckUntil: number | null;
  readonly report: ReportView | null;
  readonly incomplete: boolean;
  readonly comparison: ComparisonView | null;
  /** `true` while the page must look again: payment, queue or crawl. */
  readonly live: boolean;
}

/** The reports that the view needs, by run id. */
export type ReportsByRun = ReadonlyMap<string, AuditReport>;

const bySequence = Order.mapInput(Order.Number, (run: SiteAuditRunRow) => run.sequence);

const latest = (runs: ReadonlyArray<SiteAuditRunRow>): SiteAuditRunRow | undefined =>
  Option.getOrUndefined(Arr.last(Arr.sort(runs, bySequence)));

/** The runs whose report the view reads: the shown report and the baseline of a recheck. */
export const runsToRead = ({ runs }: OrderWithRuns): ReadonlyArray<SiteAuditRunRow> => {
  const run = latest(runs);
  const completed = latest(Arr.filter(runs, (candidate) => candidate.status === "completed"));
  const baseline = Arr.findFirst(
    runs,
    (candidate) => candidate.sequence === 1 && candidate.status === "completed",
  );
  const failed = run?.status === "failed" && run.report_sha256 !== null ? [run] : [];
  return Arr.dedupeWith(
    [...(completed === undefined ? failed : [completed]), ...Option.toArray(baseline)],
    (left, right) => left.id === right.id,
  );
};

const bounded = (value: string | null, limit: number): string | null =>
  value === null ? null : value.length > limit ? `${Str.slice(value, 0, limit)}…` : value;

const httpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

const findingView = (finding: Finding): FindingView => ({
  id: finding.id,
  title: bounded(finding.title, viewBounds.text),
  recommendation: bounded(finding.recommendation, viewBounds.longText),
  why: bounded(finding.why, viewBounds.longText),
  codeExample: bounded(finding.code_example, viewBounds.longText),
  references: Arr.take(
    Arr.filter(finding.references, (reference) => httpUrl(reference.url)),
    viewBounds.references,
  ),
  affected: Arr.map(Arr.take(finding.affected_urls, viewBounds.affected), (url) => ({
    url: bounded(url, viewBounds.text) ?? "",
    detail: bounded(finding.details[url] ?? null, viewBounds.text),
  })),
  affectedTotal: finding.affected_urls.length,
});

const reportView = (report: AuditReport): ReportView => ({
  overallScore: report.overall_score,
  scanned: report.coverage.scanned,
  unavailable: report.coverage.failed + report.coverage.blocked,
  limit: report.coverage.limit,
  truncated: report.coverage.truncated,
  methodologyVersion: report.methodology_version,
  coreFindings: Arr.map(
    Arr.filter(report.findings, (finding) => finding.role === "core"),
    findingView,
  ),
  optionalFindings: Arr.map(
    Arr.filter(report.findings, (finding) => finding.role !== "core"),
    findingView,
  ),
  pages: Arr.map(Arr.take(report.pages, viewBounds.pages), (page) => ({
    url: bounded(page.url, viewBounds.text) ?? "",
    status: page.status,
    score: page.overall_score,
    error: bounded(page.error, viewBounds.text),
  })),
  pagesTotal: report.pages.length,
});

const scoredUrls = (report: AuditReport): ReadonlySet<string> =>
  new Set(
    Arr.flatMap(report.pages, (page) =>
      page.status === "completed" && page.overall_score !== null ? [page.url] : [],
    ),
  );

interface FindingKey {
  /** The checkpoint and the URL. */
  readonly place: string;
  readonly status: string;
}

const placeOf = (id: string, url: string): string => `${id}\u0000${url}`;

/** The checkpoint, URL and status of each core finding on the shared URLs. */
const findingKeys = (report: AuditReport, shared: ReadonlySet<string>): ReadonlyArray<FindingKey> =>
  Arr.flatMap(
    Arr.filter(report.findings, (finding: Finding) => finding.role === "core"),
    (finding: Finding) =>
      Arr.flatMap(finding.affected_urls, (url) =>
        shared.has(url) ? [{ place: placeOf(finding.id, url), status: finding.status }] : [],
      ),
  );

const places = (keys: ReadonlyArray<FindingKey>): ReadonlySet<string> =>
  new Set(Arr.map(keys, (key) => key.place));

const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>): boolean =>
  left.size === right.size && Arr.every([...left], (value) => right.has(value));

/** `comparison/2`: resolved, new and regressed core findings on the URLs of both runs. */
const comparison = (before: AuditReport, after: AuditReport): ComparisonView => {
  const beforeUrls = scoredUrls(before);
  const afterUrls = scoredUrls(after);
  const shared = new Set(Arr.filter([...beforeUrls], (url) => afterUrls.has(url)));
  const old = findingKeys(before, shared);
  const next = findingKeys(after, shared);
  const oldPlaces = places(old);
  const newPlaces = places(next);
  const partialBefore = new Set(
    Arr.flatMap(old, (key) => (key.status === "partial" ? [key.place] : [])),
  );
  const regressed = new Set(
    Arr.flatMap(next, (key) =>
      key.status === "fail" && partialBefore.has(key.place) ? [key.place] : [],
    ),
  );
  return {
    comparable: before.methodology_version === after.methodology_version,
    coverageChanged: !sameSet(beforeUrls, afterUrls),
    resolved: Arr.filter([...oldPlaces], (place) => !newPlaces.has(place)).length,
    new: Arr.filter([...newPlaces], (place) => !oldPlaces.has(place)).length,
    regressed: regressed.size,
  };
};

const stateOf = (order: SiteAuditOrderRow, run: SiteAuditRunRow | undefined): OrderState => {
  switch (order.status) {
    case "pending":
    case "expired":
    case "refunded":
      return order.status;
    case "paid":
      return run === undefined ? "preparing" : run.status;
    default: {
      const exhaustive: never = order.status;
      return exhaustive;
    }
  }
};

const Progress = Schema.Struct({
  scanned: Schema.optionalKey(Schema.Int),
  failed: Schema.optionalKey(Schema.Int),
  blocked: Schema.optionalKey(Schema.Int),
});
const decodeProgress = Schema.decodeUnknownOption(Progress);

const progressOf = (run: SiteAuditRunRow | undefined): OrderView["progress"] => {
  if (run?.status !== "running") {
    return null;
  }
  return Option.match(decodeProgress(run.progress), {
    onNone: () => null,
    onSome: (value) =>
      value.scanned === undefined && value.failed === undefined && value.blocked === undefined
        ? null
        : {
            checked: value.scanned ?? 0,
            unavailable: (value.failed ?? 0) + (value.blocked ?? 0),
          },
  });
};

const completedRuns = (runs: ReadonlyArray<SiteAuditRunRow>): ReadonlyArray<SiteAuditRunRow> =>
  Arr.filter(runs, (candidate) => candidate.status === "completed");

const storedReport = (
  reports: ReportsByRun,
  run: SiteAuditRunRow | undefined,
): Option.Option<AuditReport> =>
  run === undefined ? Option.none() : Option.fromUndefinedOr(reports.get(run.id));

/** The comparison of a completed recheck with the first completed run. */
const recheckComparison = (
  runs: ReadonlyArray<SiteAuditRunRow>,
  reports: ReportsByRun,
): ComparisonView | null => {
  const completed = latest(completedRuns(runs));
  const shown = storedReport(reports, completed);
  const baseline = storedReport(
    reports,
    Option.getOrUndefined(Arr.findFirst(completedRuns(runs), (run) => run.sequence === 1)),
  );
  return (completed?.sequence ?? 0) > 1 && Option.isSome(shown) && Option.isSome(baseline)
    ? comparison(baseline.value, shown.value)
    : null;
};

/** The report that the order page shows: the latest completed run, else a failed last run. */
const shownReport = (
  runs: ReadonlyArray<SiteAuditRunRow>,
  reports: ReportsByRun,
): Pick<OrderView, "report" | "incomplete" | "comparison"> => {
  const run = latest(runs);
  const completed = latest(completedRuns(runs));
  const failedReport = run?.status === "failed" ? storedReport(reports, run) : Option.none();
  const shown = completed === undefined ? failedReport : storedReport(reports, completed);
  return {
    report: Option.getOrNull(Option.map(shown, reportView)),
    incomplete: completed === undefined && Option.isSome(failedReport),
    comparison: recheckComparison(runs, reports),
  };
};

/** Resume and a new checkout: only for an order that is not paid. */
const checkoutActions = (
  order: SiteAuditOrderRow,
): Pick<OrderView, "canResume" | "canStartNew"> => ({
  canResume: order.status === "pending" && isTrustedCheckoutUrl(order.checkout_url ?? ""),
  canStartNew: order.status === "pending" || order.status === "expired",
});

/** Retry: a failed last run of a paid order, within the attempt limit. */
const retryActions = (
  order: SiteAuditOrderRow,
  run: SiteAuditRunRow | undefined,
): Pick<OrderView, "retryAvailable" | "retryExhausted"> => {
  const failed = run?.status === "failed";
  const attemptsLeft = (run?.attempts ?? 0) < MAX_ATTEMPTS;
  return {
    retryAvailable: order.status === "paid" && failed && attemptsLeft,
    retryExhausted: failed && !attemptsLeft,
  };
};

/** The end of the recheck window, while the completed first run of a paid order may start one. */
const recheckUntil = (
  order: SiteAuditOrderRow,
  run: SiteAuditRunRow | undefined,
  now: number,
): number | null => {
  const firstCompleted = run?.sequence === 1 && run.status === "completed";
  const deadline = order.recheck_deadline ?? 0;
  return order.status === "paid" && firstCompleted && deadline > now ? deadline : null;
};

const liveStates: ReadonlySet<OrderState> = new Set(["pending", "preparing", "queued", "running"]);

/** The view of an order, its runs and the reports of `runsToRead`. */
export const orderView = (
  { order, runs }: OrderWithRuns,
  reports: ReportsByRun,
  now: number,
  queuePlace: number | null = null,
): OrderView => {
  const run = latest(runs);
  const state = stateOf(order, run);
  return {
    id: order.id,
    url: order.url,
    state,
    orderStatus: order.status,
    maxPages: order.max_pages,
    progress: progressOf(run),
    queuePlace: state === "queued" ? queuePlace : null,
    ...checkoutActions(order),
    ...retryActions(order, run),
    recheckUntil: recheckUntil(order, run, now),
    ...shownReport(runs, reports),
    live: liveStates.has(state),
  };
};
