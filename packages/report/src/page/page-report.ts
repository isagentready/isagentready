/**
 * The contract of a page report, `page-1` (docs/architecture/page-scans.md,
 * "API and MCP shapes"). A page has no letter grade. A checkpoint, an issue
 * and a panel have the shape of report contract 4.0; a checkpoint also has
 * its `scope`.
 */
import * as Schema from "effect/Schema";
import {
  AccessBlockerV4,
  CategoryState,
  CheckpointV4,
  HeadlineCategoryId,
  IssueV4,
  MessageV4,
  OutcomeV4,
  PanelV4,
  percent,
  points,
  RobotsPolicyV4,
  UnavailableReason,
} from "../next/report-v4.ts";
import { Grade } from "../schema.ts";

export const PageCheckpoint = Schema.Struct({
  ...CheckpointV4.fields,
  /** What the checkpoint judges. A page scan runs only checkpoints of the page. */
  scope: Schema.Literal("page"),
});

export const PageTarget = Schema.Struct({
  url: Schema.String,
  /** The URL after the redirects, without its query and fragment. */
  final_url: Schema.String,
  domain: Schema.String,
  path: Schema.String,
});

export const PageCategory = Schema.Struct({
  id: HeadlineCategoryId,
  label: Schema.String,
  weight: points,
  state: CategoryState,
  percentage: Schema.NullOr(percent),
  unavailable_reason: Schema.NullOr(UnavailableReason),
  checkpoints: Schema.Array(PageCheckpoint),
});

export const PagePanel = Schema.Struct({
  ...PanelV4.fields,
  /** Always `null`: the page checkpoints are only a part of the adoption checkpoints. */
  adoption_percentage: Schema.Null,
  checkpoints: Schema.Array(PageCheckpoint),
});

/** The one remedy of a failed gate. Each remedy ends with a new scan of the page. */
export const PageRemedy = Schema.Struct({
  id: Schema.Literals(["allow_verified_agents", "allow_ai_user_agents", "check_url", "serve_page"]),
  message: MessageV4,
});

/** The access gate of the page. It is in the report only when the gate failed. */
export const PageAccessGate = Schema.Struct({
  passed: Schema.Literal(false),
  checkpoint: PageCheckpoint,
  blocker: AccessBlockerV4,
  remedy: PageRemedy,
  robots_policy: RobotsPolicyV4,
});

export const ScoreBand = Schema.Struct({
  band: Schema.Literals(["good", "fair", "poor"]),
  min_score: percent,
});

/** The newest completed site scan of the domain. It is context, not a part of the page result. */
export const PageSiteBlock = Schema.Struct({
  domain: Schema.String,
  /** The URL that the site scan scanned. Its scheme can differ from the scheme of the page. */
  url: Schema.String,
  overall_score: Schema.NullOr(percent),
  letter_grade: Schema.NullOr(Grade),
  methodology_version: Schema.NullOr(Schema.String),
  scanned_at: Schema.NullOr(Schema.String).annotate({ format: "date-time" }),
  report_url: Schema.String,
});

export const PageReport = Schema.Struct({
  schema_version: Schema.Literal("page-1"),
  id: Schema.String.annotate({ format: "uuid" }),
  status: Schema.Literal("completed"),
  methodology_version: Schema.String,
  target: PageTarget,
  outcome: OutcomeV4,
  page_score: Schema.NullOr(percent).annotate({
    description:
      "Null when the outcome is not scored. Also null while the page score is not public; score_bands is then null too.",
  }),
  score_bands: Schema.NullOr(Schema.Array(ScoreBand)).annotate({
    description: "The colour bands of the page score. Null while the page score is not public.",
  }),
  access_gate: Schema.NullOr(PageAccessGate).annotate({
    description: "Null unless the access gate failed.",
  }),
  categories: Schema.Array(PageCategory),
  panels: Schema.Array(PagePanel),
  issues: Schema.Array(IssueV4),
  site: Schema.NullOr(PageSiteBlock).annotate({
    description:
      "The newest completed site scan of the domain at the time of the request, or null. It is not a part of the page result.",
  }),
  scanned_at: Schema.String.annotate({ format: "date-time" }),
  report_url: Schema.String,
});
export type PageReport = typeof PageReport.Type;
