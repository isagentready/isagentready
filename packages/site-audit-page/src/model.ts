/**
 * The view model of the site audit pages. The API Worker builds it from an
 * order, its runs and its stored reports (`apps/api/src/siteAudits/view.ts`);
 * the web Worker decodes it on the server (`apps/web/src/server/site-audits.ts`)
 * and renders it. The page components import the types only, so no Effect code
 * reaches the browser bundle.
 */
import * as Schema from "effect/Schema";

const Plan = Schema.Struct({
  id: Schema.String,
  amountCents: Schema.Int,
  currency: Schema.String,
  maxPages: Schema.Int,
});
/** A purchase option. */
export type Plan = typeof Plan.Type;

/** The purchase options and whether checkout is on. */
export const Offer = Schema.Struct({
  available: Schema.Boolean,
  plans: Schema.Array(Plan),
});
export type Offer = typeof Offer.Type;

const OrderStatus = Schema.Literals(["pending", "paid", "refunded", "expired"]);

const OrderState = Schema.Literals([
  "pending",
  "expired",
  "refunded",
  "queued",
  "running",
  "completed",
  "failed",
  "preparing",
]);
export type OrderState = typeof OrderState.Type;

const Reference = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
});

const Affected = Schema.Struct({
  url: Schema.String,
  detail: Schema.NullOr(Schema.String),
});

const FindingView = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  recommendation: Schema.NullOr(Schema.String),
  why: Schema.NullOr(Schema.String),
  codeExample: Schema.NullOr(Schema.String),
  /** Only `http` and `https` references. */
  references: Schema.Array(Reference),
  affected: Schema.Array(Affected),
  affectedTotal: Schema.Int,
});
export type FindingView = typeof FindingView.Type;

const PageView = Schema.Struct({
  url: Schema.String,
  status: Schema.Literals(["completed", "blocked", "failed"]),
  score: Schema.NullOr(Schema.Finite),
  error: Schema.NullOr(Schema.String),
});

const ReportView = Schema.Struct({
  overallScore: Schema.NullOr(Schema.Finite),
  scanned: Schema.Int,
  unavailable: Schema.Int,
  limit: Schema.Int,
  truncated: Schema.Boolean,
  methodologyVersion: Schema.String,
  coreFindings: Schema.Array(FindingView),
  optionalFindings: Schema.Array(FindingView),
  pages: Schema.Array(PageView),
  pagesTotal: Schema.Int,
});
export type ReportView = typeof ReportView.Type;

const ComparisonView = Schema.Struct({
  comparable: Schema.Boolean,
  coverageChanged: Schema.Boolean,
  resolved: Schema.Int,
  new: Schema.Int,
  regressed: Schema.Int,
});
export type ComparisonView = typeof ComparisonView.Type;

const ProgressView = Schema.Struct({
  checked: Schema.Int,
  unavailable: Schema.Int,
});

/** The view of an order that the API Worker sends to the web Worker. */
export const OrderView = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  state: OrderState,
  orderStatus: OrderStatus,
  maxPages: Schema.Int,
  /** Progress of a running run: pages checked, pages unavailable. */
  progress: Schema.NullOr(ProgressView),
  /** The place of a queued run in the audit queue (1 is next), or `null`. */
  queuePlace: Schema.NullOr(Schema.Int),
  canResume: Schema.Boolean,
  canStartNew: Schema.Boolean,
  retryAvailable: Schema.Boolean,
  retryExhausted: Schema.Boolean,
  /** The end of the recheck window in milliseconds, when a recheck is possible. */
  recheckUntil: Schema.NullOr(Schema.Finite),
  report: Schema.NullOr(ReportView),
  incomplete: Schema.Boolean,
  comparison: Schema.NullOr(ComparisonView),
  /** `true` while the page must look again: payment, queue or crawl. */
  live: Schema.Boolean,
});
export type OrderView = typeof OrderView.Type;
