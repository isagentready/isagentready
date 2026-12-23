/**
 * The view model of the monitoring pages. The API Worker builds it from the
 * session and the data layer (`apps/api/src/monitoringWeb`); the web Worker
 * decodes it and renders it. The page components import the types only, so
 * no Effect code reaches the browser bundle.
 *
 * Text from outside (a domain, a checkpoint name, a proof value) is a plain
 * string in the model. The page renders it as text and bounds it.
 */
import * as Schema from "effect/Schema";

const Text = Schema.String.check(Schema.isMaxLength(4096));
const Id = Schema.String.check(Schema.isMaxLength(64));
const Millis = Schema.Finite;

/** A key of `MonitoringCopy.text/3` (`@isagentready/i18n/monitoring-text`). */
const CopyKey = Schema.String.check(Schema.isMaxLength(128));

export const ProofInstructions = Schema.Struct({
  method: Schema.Literals(["file", "dns"]),
  challenge: Text,
  proofUrl: Schema.NullOr(Text),
  recordName: Schema.NullOr(Text),
  expiresAt: Schema.NullOr(Millis),
});
export type ProofInstructions = typeof ProofInstructions.Type;

export const WorkspaceSite = Schema.Struct({
  id: Id,
  domain: Text,
  status: Schema.Literals(["active", "paused", "needs_confirmation", "setting_up"]),
  latestResult: Schema.Literals([
    "not_available_yet",
    "in_progress",
    "failed",
    "review_needed",
    "on_track",
    "needs_attention",
    "no_change",
  ]),
  latestResultAt: Schema.NullOr(Millis),
  nextCheckAt: Schema.NullOr(Millis),
});
export type WorkspaceSite = typeof WorkspaceSite.Type;

const StatusDescriptor = Schema.Struct({
  badge: CopyKey,
  headingKey: CopyKey,
  renderHeadingKey: CopyKey,
  bodyKey: CopyKey,
  primaryAction: Schema.NullOr(CopyKey),
  action: Schema.NullOr(CopyKey),
  actionLabelKey: Schema.NullOr(CopyKey),
  icon: CopyKey,
  tone: CopyKey,
});

const DisplayState = Schema.Literals([
  "proof_required",
  "choose_baseline",
  "configure_alerts",
  "first_check_pending",
  "healthy",
  "regression",
  "recovered",
  "methodology_changed",
  "run_failed",
  "ownership_lost",
  "paused",
  "check_in_progress",
]);
export type DisplayState = typeof DisplayState.Type;

export const Projection = Schema.Struct({
  state: DisplayState,
  displayState: DisplayState,
  statusDescriptor: StatusDescriptor,
  operation: Schema.Literals([
    "stopped_for_site_confirmation",
    "paused",
    "not_started",
    "in_progress",
    "could_not_finish",
    "completed",
  ]),
  selectedResult: Schema.Literals(["not_available_yet", "on_track", "needs_attention"]),
  selectedResultAt: Schema.NullOr(Millis),
  frequency: Schema.Literals(["every_day", "every_week", "not_configured"]),
  selectedCheckCount: Schema.Finite,
  lastCheckedAt: Schema.NullOr(Millis),
  nextCheckAt: Schema.NullOr(Millis),
  delivery: Schema.NullOr(
    Schema.Struct({
      status: Schema.Literals(["delivered", "retrying", "failed"]),
      checkedAt: Schema.NullOr(Millis),
    }),
  ),
  timeline: Schema.Array(
    Schema.Struct({
      titleKey: CopyKey,
      bodyKey: CopyKey,
      occurredAt: Millis,
      action: Schema.NullOr(CopyKey),
      delivery: Schema.NullOr(Schema.Literals(["delivered", "retrying", "failed"])),
    }),
  ),
  standardsUpdate: Schema.NullOr(
    Schema.Struct({
      actionRequired: Schema.Boolean,
      practices: Schema.Array(Schema.Struct({ name: Text, status: Text })),
    }),
  ),
});
export type Projection = typeof Projection.Type;

export const SelectedCheck = Schema.Struct({
  id: Id,
  name: Text,
  level: Text,
  status: Text,
  /** The Find, Read or Act stage of the checkpoint, or `null` for an unknown id. */
  stage: Schema.NullOr(Text),
});
export type SelectedCheck = typeof SelectedCheck.Type;

export const CheckOption = Schema.Struct({
  id: Id,
  name: Text,
  category: Schema.NullOr(Text),
  minimumStatus: Text,
  selected: Schema.Boolean,
  eligible: Schema.Boolean,
});
export type CheckOption = typeof CheckOption.Type;

export const StartingPoint = Schema.Struct({
  scanId: Id,
  completedAt: Schema.NullOr(Millis),
  score: Schema.NullOr(Schema.Finite),
  grade: Schema.NullOr(Text),
  stale: Schema.Boolean,
  checks: Schema.Array(CheckOption),
});
export type StartingPoint = typeof StartingPoint.Type;

export const HistoryRun = Schema.Struct({
  id: Id,
  status: Text,
  conclusion: Schema.NullOr(Text),
  scheduledFor: Schema.NullOr(Millis),
  completedAt: Schema.NullOr(Millis),
  methodologyChanged: Schema.Boolean,
});
export type HistoryRun = typeof HistoryRun.Type;

export const SiteView = Schema.Struct({
  id: Id,
  domain: Text,
  status: Schema.Literals(["pending", "verified", "paused", "ownership_lost"]),
  schedule: Schema.NullOr(Schema.Literals(["daily", "weekly"])),
  maskedEmail: Schema.NullOr(Text),
});
export type SiteView = typeof SiteView.Type;

/**
 * One private outcome import of the site. Port of the fields of
 * `Isagentready.Outcomes.ImportBatch` that `OutcomeComponents.panel/1` shows.
 */
export const OutcomeImport = Schema.Struct({
  id: Id,
  sourceType: Schema.Literals(["search_console", "crawler_log"]),
  /** The first and the last source day, `YYYY-MM-DD`. */
  dateFrom: Text,
  dateTo: Text,
  acceptedRows: Schema.Finite,
  rejectedRows: Schema.Finite,
  retainedUntil: Millis,
});
export type OutcomeImport = typeof OutcomeImport.Type;

/**
 * The outcome import panel of the settings. Only a session that manages a
 * verified site with a current ownership gets it, as `Outcomes.authorize_verified_site/1`.
 * `supplemental` is true when the site has imported evidence or an intervention.
 */
export const OutcomeImports = Schema.Struct({
  imports: Schema.Array(OutcomeImport),
  supplemental: Schema.Boolean,
});
export type OutcomeImports = typeof OutcomeImports.Type;

/** The scan of a starting point that runs or failed. */
export const BaselineScan = Schema.Struct({
  scanId: Id,
  state: Schema.Literals(["pending", "running", "completed", "failed"]),
});

/**
 * A message of the page after an action: a status or an alert. `key` names
 * the text: a key of `MonitoringCopy.text/3`, or a key of
 * `NOTICE_KEYS` below. The web Worker renders the text in the page locale.
 */
export const Notice = Schema.Struct({
  kind: Schema.Literals(["status", "alert"]),
  key: CopyKey,
});

/** The keys of the texts of the controllers, outside `MonitoringCopy.text/3`. */
export const NOTICE_KEYS = [
  "proof_confirmed",
  "proof_record_not_found",
  "proof_file_not_found",
  "proof_invalid",
  "proof_unsafe_target",
  "proof_temporarily_unavailable",
  "proof_expired",
  "proof_wildcard_record",
  "proof_resolvers_disagree",
  "private_setup_error",
  "method_switched",
  "scan_started",
] as const;
export type Notice = typeof Notice.Type;

/** The view of `/:locale/monitoring` and `/:locale/monitoring/:site_id`. */
export const MonitoringView = Schema.Union([
  /**
   * No session: the acquisition form and the workspace sign-in. A session of
   * one site names its site, and the page opens that site.
   */
  Schema.TaggedStruct("Acquisition", { sessionSiteId: Schema.NullOr(Id) }),
  /** A site route without access. The answer is the same for an unknown site. */
  Schema.TaggedStruct("PrivateAccessRequired", { siteId: Id }),
  /** A setup session: the proof of the pending setup. */
  Schema.TaggedStruct("Setup", {
    domain: Text,
    instructions: Schema.NullOr(ProofInstructions),
  }),
  /** A workspace session on `/:locale/monitoring`. */
  Schema.TaggedStruct("Workspace", { sites: Schema.Array(WorkspaceSite) }),
  /** A workspace session that adds a site (`?new=1`). */
  Schema.TaggedStruct("WorkspaceNewSite", {}),
  /** A session with access to the site of the route. */
  Schema.TaggedStruct("Site", {
    capability: Schema.Literals(["manage", "reverify"]),
    workspace: Schema.Boolean,
    site: SiteView,
    sensitiveReady: Schema.Boolean,
    projection: Projection,
    hasPolicy: Schema.Boolean,
    activationEstimates: Schema.optional(Schema.Struct({ daily: Millis, weekly: Millis })),
    selectedChecks: Schema.Array(SelectedCheck),
    history: Schema.Array(HistoryRun),
    instructions: Schema.NullOr(ProofInstructions),
    startingPoints: Schema.NullOr(Schema.Array(StartingPoint)),
    baselineScan: Schema.NullOr(BaselineScan),
    result: Schema.NullOr(
      Schema.Struct({ scanId: Id, kind: Schema.Literals(["current", "previous", "starting"]) }),
    ),
    /** The outcome import panel, or `null` when the session may not import. */
    outcomeImports: Schema.NullOr(OutcomeImports),
  }),
]);
export type MonitoringView = typeof MonitoringView.Type;

/**
 * The answer of the view endpoint. `sessionValid: false` means that the request has no session or
 * an ended one. The web Worker keeps the cookie: a newer answer can have replaced it.
 */
export const ViewAnswer = Schema.Struct({
  view: MonitoringView,
  sessionValid: Schema.Boolean,
  sessionKind: Schema.Literals(["none", "setup", "workspace", "site"]),
});
export type ViewAnswer = typeof ViewAnswer.Type;

/** The actions of the monitoring pages. Each one is a form post. */
export const ActionName = Schema.Literals([
  "request_setup",
  "request_recovery",
  "request_workspace",
  "select_proof_method",
  "check_proof",
  "cancel_setup",
  "activate",
  "update_schedule",
  "pause",
  "resume",
  "check_site_verification",
  "reverify_ownership",
  "select_reverification_method",
  "request_email_change",
  "request_sensitive_confirmation",
  "remove_monitoring",
  "choose_baseline",
  "start_baseline_scan",
  "start_fresh_baseline_scan",
  "save_to_workspace",
  "logout",
  "delete_outcome_import",
]);
export type ActionName = typeof ActionName.Type;

/** The request of an action. The fields are the posted form fields, bounded. */
export const ActionRequest = Schema.Struct({
  action: ActionName,
  locale: Schema.Literals(["en", "nl"]),
  siteId: Schema.NullOr(Id),
  fields: Schema.Record(
    Schema.String.check(Schema.isMaxLength(64)),
    Schema.Union([Text, Schema.Array(Text).check(Schema.isMaxLength(200))]),
  ),
});
export type ActionRequest = typeof ActionRequest.Type;

/**
 * The answer of an action. `redirect` is a path of this site after a change
 * (post, redirect, get). `form` holds the state of a form that renders again:
 * its field errors and its values. `session` sets or clears the session cookie.
 */
export const ActionAnswer = Schema.Struct({
  redirect: Schema.NullOr(Text),
  notice: Schema.NullOr(Notice),
  session: Schema.Union([
    Schema.TaggedStruct("Keep", {}),
    Schema.TaggedStruct("Set", { token: Text }),
    Schema.TaggedStruct("Clear", {}),
  ]),
  form: Schema.NullOr(
    Schema.Struct({
      name: Schema.Literals(["setup", "recovery", "workspace", "activation", "email_change"]),
      state: Schema.Literals(["form", "email_sent", "rate_limited"]),
      /** The copy key of each field error. */
      errors: Schema.Record(Schema.String, CopyKey),
      values: Schema.Record(Schema.String, Text),
      maskedEmail: Schema.NullOr(Text),
    }),
  ),
});
export type ActionAnswer = typeof ActionAnswer.Type;

/**
 * The answer of a link. `Opened`: the session to set and the page to open.
 * `Verified`: an e-mail channel is confirmed. `Recovered`: the new
 * management token of the API, shown once. `Invalid`: every other case,
 * also a link that does not exist.
 */
export const LinkAnswer = Schema.Union([
  Schema.TaggedStruct("Opened", { token: Text, redirect: Text }),
  Schema.TaggedStruct("Verified", {}),
  Schema.TaggedStruct("Recovered", { managementToken: Text }),
  Schema.TaggedStruct("Invalid", {}),
]);
export type LinkAnswer = typeof LinkAnswer.Type;

/** The answer of the legacy migration form. The answer is the same for every valid form. */
export const LegacyAnswer = Schema.Union([
  Schema.TaggedStruct("Accepted", {}),
  Schema.TaggedStruct("InvalidEmail", {}),
]);
export type LegacyAnswer = typeof LegacyAnswer.Type;

/** The two kinds of outcome import. */
export const OutcomeImportKind = Schema.Literals(["search_console", "crawler_log"]);
export type OutcomeImportKind = typeof OutcomeImportKind.Type;
