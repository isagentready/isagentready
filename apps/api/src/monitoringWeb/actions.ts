/**
 * The form posts of the monitoring pages. Port of the `handle_event/3`
 * clauses of `MonitoringLive` and of the monitoring controllers.
 *
 * Rules:
 * - Every action reads the session again. A site action builds the actor of
 *   the session (`sessionActor`); the batch of the write checks it again.
 * - A failed authorization gives the answer of a locked page, the same for a
 *   site that does not exist.
 * - A link request answers the same for a known and an unknown address, and
 *   its e-mail leaves in the background (`Background`), so the time of the
 *   answer does not show whether an e-mail went out.
 * - An answer holds copy keys, never text from a request.
 */
import { Monitoring } from "@isagentready/db/Monitoring";
import type { Outcomes } from "@isagentready/db/Outcomes";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { MonitoringAccessFlows } from "@isagentready/db/MonitoringAccessFlows";
import type { BatchError, QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import {
  type AccessIssuance,
  authorizeSession,
  cancelPendingSetup,
  deliverAccessEmail,
  deliverSecurityNotice,
  processWorkspaceAccess,
  requestOwnedRecheck,
  requestRecoveryLink,
  requestSensitiveLink,
  requestSetup,
  requestWorkspaceAccess,
  revokeSession,
  saveSiteToWorkspace,
  selectProofMethod,
  selectSiteProofMethod,
  type SessionAccess,
  sessionActor,
} from "@isagentready/monitoring/Access";
import type { SiteActor } from "@isagentready/monitoring/Actors";
import type { DnsResolver } from "@isagentready/monitoring/DnsOwnership";
import { maskEmail } from "@isagentready/monitoring/EventData";
import { verifyPendingSetup } from "@isagentready/monitoring/OwnershipChecks";
import { eligibleBaselines } from "@isagentready/monitoring/RecommendedBaseline";
import type { MonitoringSecrets } from "@isagentready/monitoring/Secrets";
import type {
  AccessRateLimiter,
  Mailer,
  MonitoringConfig,
  SecurityReporter,
  WebsiteDirectory,
} from "@isagentready/monitoring/Services";
import { isSessionFresh } from "@isagentready/monitoring/SessionPolicy";
import type { InvalidInput, NotFound, StateConflict } from "@isagentready/monitoring/Errors";
import {
  activateSite,
  createPolicy,
  deleteSite,
  hasCurrentOwnership,
  type PolicyRejected,
  updateSite,
} from "@isagentready/monitoring/Sites";
import type { ActionAnswer, ActionRequest, Notice } from "@isagentready/monitoring-page/model";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import { deleteImport } from "@isagentready/outcomes/imports";
import type { MonitoredSiteRow } from "@isagentready/db/Rows";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { MonitoringJobs, now } from "../monitoring/messages.ts";

/** Work after the answer, for example an e-mail. The Worker runs it with `waitUntil`. */
export class Background extends Context.Service<
  Background,
  { readonly run: (work: Effect.Effect<void>) => Effect.Effect<void> }
>()("@isagentready/api/MonitoringBackground") {}

/** A scan of a starting point could not start. */
export class BaselineScanFailed extends Schema.TaggedError<BaselineScanFailed>()(
  "@isagentready/api/BaselineScanFailed",
  {},
) {}

/**
 * The scan of a starting point. `fresh` asks for a new scan also inside the
 * scan cooldown, for a recent scan without a usable result. Port of
 * `Scanning.initiate_scan/2` and `initiate_monitoring_starting_scan/3`.
 */
export class BaselineScans extends Context.Service<
  BaselineScans,
  {
    readonly start: (input: {
      readonly url: string;
      readonly ip: string;
      readonly fresh: boolean;
    }) => Effect.Effect<void, BaselineScanFailed>;
  }
>()("@isagentready/api/BaselineScans") {}

/** The request of an action with the context of the Worker. */
export interface ActionInput extends ActionRequest {
  readonly sessionToken: string;
  readonly ip: string;
}

/** The services of the actions. */
export type ActionServices =
  | Monitoring
  | MonitoringAccess
  | Outcomes
  | MonitoringAccessFlows
  | Scanning
  | ScanDocumentStore
  | MonitoringSecrets
  | MonitoringConfig
  | Mailer
  | AccessRateLimiter
  | WebsiteDirectory
  | SecurityReporter
  | OutboundTransport
  | DnsResolver
  | SecureRandom.SecureRandom
  | MonitoringJobs
  | Background
  | BaselineScans;

/** The failures of an action that end in an error answer of the endpoint. */
type ActionError = QueryError | BatchError;

const keep = { _tag: "Keep" } as const;

export const answer = (
  redirect: string | null,
  notice: Notice | null,
  session: ActionAnswer["session"] = keep,
): ActionAnswer => ({ redirect, notice, session, form: null });

export const status = (key: string): Notice => ({ kind: "status", key });
export const alert = (key: string): Notice => ({ kind: "alert", key });

const home = (locale: string): string => `/${locale}/monitoring`;
const sitePath = (locale: string, siteId: string): string => `/${locale}/monitoring/${siteId}`;

/** The outcome import panel in the settings of a site. */
export const outcomeImportsPath = (locale: string, siteId: string): string =>
  `${sitePath(locale, siteId)}?tab=settings#outcome-imports`;

/** A field of the form as text, trimmed. A list gives its first item. */
const field = (input: ActionInput, name: string): string => {
  const value = input.fields[name];
  const text = typeof value === "string" ? value : (value?.[0] ?? "");
  return Str.trim(text);
};

/** The values of a field that the form posts more than once. */
const fieldList = (input: ActionInput, name: string): ReadonlyArray<string> => {
  const value = input.fields[name];
  return value === undefined ? [] : typeof value === "string" ? [value] : value;
};

/** Runs work after the answer. A failure only logs a fixed line. */
const later = <E, R>(
  work: Effect.Effect<unknown, E, R>,
  line: string,
): Effect.Effect<void, never, R | Background> =>
  Effect.gen(function* () {
    const background = yield* Background;
    const services = yield* Effect.context<R>();
    yield* background.run(
      work.pipe(
        Effect.provideContext(services),
        Effect.asVoid,
        Effect.catchCause(() => Effect.logWarning(line)),
      ),
    );
  });

/** Sends an access link e-mail after the answer. */
export const deliverAccessEmailLater = (
  issuance: AccessIssuance | null,
): Effect.Effect<void, never, Mailer | MonitoringConfig | MonitoringAccess | Background> =>
  issuance === null
    ? Effect.void
    : later(deliverAccessEmail(issuance), "Monitoring access e-mail failed");

/** The access of a session cookie, or `null`. */
const accessOf = (
  input: Pick<ActionInput, "sessionToken">,
): Effect.Effect<SessionAccess | null, QueryError, Monitoring | MonitoringAccess> =>
  authorizeSession(input.sessionToken).pipe(
    Effect.map((access): SessionAccess | null => access),
    Effect.catchTag("@isagentready/monitoring/NotFound", () => Effect.succeed(null)),
  );

// ── Link requests ──────────────────────────────────────────────────────

const linkForm = (
  input: ActionInput,
  name: "setup" | "recovery",
  state: "form" | "email_sent" | "rate_limited",
  errors: Readonly<Record<string, string>> = {},
): ActionAnswer => ({
  redirect: null,
  notice: state === "rate_limited" ? alert("rate_limited_request") : null,
  session: keep,
  form: {
    name,
    state,
    errors,
    values: { url: field(input, "url"), email: field(input, "email") },
    maskedEmail: state === "email_sent" ? maskEmail(Str.toLowerCase(field(input, "email"))) : null,
  },
});

/** Port of `request_access/3`: the setup and the recovery form. */
const requestLink = (input: ActionInput, name: "setup" | "recovery") =>
  Effect.gen(function* () {
    const request = name === "setup" ? requestSetup : requestRecoveryLink;
    const result = yield* Effect.result(
      request({
        url: field(input, "url"),
        email: field(input, "email"),
        locale: input.locale,
        ip: input.ip,
      }),
    );
    if (result._tag === "Success") {
      yield* deliverAccessEmailLater(result.success.issuance);
      return linkForm(input, name, "email_sent");
    }
    const failure = result.failure;
    switch (failure._tag) {
      case "@isagentready/monitoring/InvalidInput":
        return failure.field === "email"
          ? linkForm(input, name, "form", { email: "field_invalid_email" })
          : linkForm(input, name, "form", { url: "field_invalid_url" });
      case "@isagentready/monitoring/RateLimited":
        return linkForm(input, name, "rate_limited");
      default:
        return yield* failure;
    }
  });

/** Port of `handle_event("request_workspace_access", ...)`. */
const requestWorkspace = (input: ActionInput) =>
  Effect.gen(function* () {
    const email = field(input, "email");
    const form = (
      errors: Readonly<Record<string, string>>,
      notice: Notice | null,
    ): ActionAnswer => ({
      redirect: null,
      notice,
      session: keep,
      form: { name: "workspace", state: "form", errors, values: { email }, maskedEmail: null },
    });
    const accepted = yield* Effect.result(
      requestWorkspaceAccess({ email, locale: input.locale, ip: input.ip }),
    );
    if (accepted._tag === "Failure") {
      return accepted.failure._tag === "@isagentready/monitoring/RateLimited"
        ? form({}, status("rate_limited_request"))
        : form({ email: "field_invalid_email" }, null);
    }
    // The lookup of the account and the e-mail run after the answer, so the
    // answer and its time are the same for a known and an unknown address.
    yield* later(
      Effect.flatMap(processWorkspaceAccess(accepted.success), (result) =>
        result.issuance === null ? Effect.void : deliverAccessEmail(result.issuance),
      ),
      "Monitoring workspace e-mail failed",
    );
    return form({}, status("workspace_access_accepted"));
  });

// ── Setup ──────────────────────────────────────────────────────────────

const withSetup = <E, R>(
  input: ActionInput,
  run: (
    access: Extract<SessionAccess, { readonly capability: "setup" }>,
  ) => Effect.Effect<ActionAnswer, E, R>,
) =>
  Effect.gen(function* () {
    const access = yield* accessOf(input);
    if (access?.capability !== "setup") {
      return answer(home(input.locale), alert("private_setup_error"));
    }
    return yield* run(access);
  });

/** Port of `handle_event("select_proof_method", ...)`. */
const chooseProof = (input: ActionInput) =>
  withSetup(input, (access) =>
    Effect.gen(function* () {
      const previous = access.pendingSetup.proof_method;
      const selected = yield* Effect.result(
        selectProofMethod({ sessionId: access.session.id, method: field(input, "method") }),
      );
      if (selected._tag === "Failure") {
        return selected.failure._tag === "@isagentready/monitoring/AccessDenied"
          ? answer(home(input.locale), alert("private_setup_error"))
          : yield* selected.failure;
      }
      const switched = previous !== null && previous !== selected.success.setup.proof_method;
      return answer(home(input.locale), switched ? status("method_switched") : null);
    }),
  );

const proofFailureKeys: Readonly<Record<string, string>> = {
  record_not_found: "proof_record_not_found",
  file_not_found: "proof_file_not_found",
  invalid_proof: "proof_invalid",
  unsafe_target: "proof_unsafe_target",
  temporarily_unavailable: "proof_temporarily_unavailable",
  expired: "proof_expired",
  wildcard_record: "proof_wildcard_record",
  resolvers_disagree: "proof_resolvers_disagree",
};

/** Port of `MonitoringOwnershipController.create/2`. */
const checkProof = (input: ActionInput) =>
  Effect.gen(function* () {
    const access = yield* accessOf(input);
    if (access === null || access.capability === "workspace") {
      return answer(home(input.locale), alert("private_setup_error"));
    }
    if (access.capability !== "setup") {
      return answer(sitePath(input.locale, access.site.id), alert("private_setup_error"));
    }
    return yield* verifyPendingSetup(access.session.id).pipe(
      Effect.flatMap(({ siteId, sessionToken, securityNotice }) =>
        Effect.gen(function* () {
          if (securityNotice !== null) {
            yield* later(
              deliverSecurityNotice(securityNotice),
              "Monitoring security notice failed",
            );
          }
          return answer(sitePath(access.pendingSetup.locale, siteId), status("proof_confirmed"), {
            _tag: "Set",
            token: sessionToken,
          });
        }),
      ),
      Effect.catchTags({
        "@isagentready/monitoring/ProofFailed": (failure) =>
          Effect.succeed(
            answer(
              home(input.locale),
              alert(proofFailureKeys[failure.reason] ?? "private_setup_error"),
            ),
          ),
        "@isagentready/monitoring/AccessDenied": (failure) =>
          Effect.succeed(
            answer(
              home(input.locale),
              alert(failure.reason === "expired" ? "proof_expired" : "private_setup_error"),
            ),
          ),
        "@isagentready/monitoring/NotFound": () =>
          Effect.succeed(answer(home(input.locale), alert("private_setup_error"))),
      }),
    );
  });

/** Port of `handle_event("cancel_pending_setup", ...)`. */
const cancelSetup = (input: ActionInput) =>
  withSetup(input, (access) =>
    Effect.gen(function* () {
      const cancelled = yield* Effect.result(cancelPendingSetup(access.session.id));
      if (cancelled._tag === "Success") {
        return answer(home(input.locale), null, { _tag: "Clear" });
      }
      return cancelled.failure._tag === "@isagentready/monitoring/AccessDenied"
        ? answer(home(input.locale), alert("private_setup_error"))
        : yield* cancelled.failure;
    }),
  );

// ── Site actions ───────────────────────────────────────────────────────

/** The fields of a request that a site action reads: the route, the locale and the session. */
export type SiteRequest = Pick<ActionInput, "siteId" | "locale" | "sessionToken">;

/** The answer of a locked dashboard. Port of `lock_dashboard/1`. */
export const locked = (input: SiteRequest, siteId: string): ActionAnswer =>
  answer(sitePath(input.locale, siteId), alert("access_not_verified"));

interface SiteContext {
  readonly access: SessionAccess;
  readonly actor: SiteActor;
  readonly site: MonitoredSiteRow;
  readonly siteId: string;
}

/** The actor of a session and the site of the route, or the locked answer. */
const withSite = <E, R>(
  input: SiteRequest,
  run: (context: SiteContext) => Effect.Effect<ActionAnswer, E, R>,
): Effect.Effect<
  ActionAnswer,
  E | QueryError,
  R | Monitoring | MonitoringAccess | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const siteId = input.siteId;
    if (siteId === null) {
      return answer(home(input.locale), alert("access_not_verified"));
    }
    const access = yield* accessOf(input);
    if (access === null || access.capability === "setup") {
      return locked(input, siteId);
    }
    const actor = yield* Effect.result(sessionActor({ sessionId: access.session.id, siteId }));
    if (actor._tag === "Failure") {
      return actor.failure._tag === "@isagentready/monitoring/AccessDenied"
        ? locked(input, siteId)
        : yield* actor.failure;
    }
    return yield* run({ access, actor: actor.success.actor, site: actor.success.site, siteId });
  });

/** A site action that requires current ownership (`manage`, not `reverify`). */
export const withManageSite = <E, R>(
  input: SiteRequest,
  run: (context: SiteContext) => Effect.Effect<ActionAnswer, E, R>,
): Effect.Effect<
  ActionAnswer,
  E | QueryError,
  R | Monitoring | MonitoringAccess | MonitoringSecrets
> =>
  withSite(input, (context) =>
    Effect.gen(function* () {
      if (!hasCurrentOwnership(context.site, yield* Clock.currentTimeMillis)) {
        return locked(input, context.siteId);
      }
      return yield* run(context);
    }),
  );

/** The failures of a site write that the page shows. */
type PageError = NotFound | InvalidInput | StateConflict | PolicyRejected | ScanDocumentError;

/** The answer of a site write: the success notice, the locked page, or the failure notice. */
const siteWrite = <R>(
  input: ActionInput,
  context: SiteContext,
  write: Effect.Effect<unknown, PageError | QueryError | BatchError, R>,
  success: Notice | null,
  failure: (error: PageError) => Notice = () => alert("failed"),
): Effect.Effect<ActionAnswer, QueryError | BatchError, R> => {
  const shown = (error: PageError): Effect.Effect<ActionAnswer> =>
    Effect.succeed(
      error._tag === "@isagentready/monitoring/NotFound"
        ? locked(input, context.siteId)
        : answer(sitePath(input.locale, context.siteId), failure(error)),
    );
  return write.pipe(
    Effect.map(() => answer(sitePath(input.locale, context.siteId), success)),
    Effect.catchTags({
      "@isagentready/monitoring/NotFound": shown,
      "@isagentready/monitoring/InvalidInput": shown,
      "@isagentready/monitoring/StateConflict": shown,
      "@isagentready/monitoring/PolicyRejected": shown,
      "@isagentready/db/ScanDocumentError": shown,
    }),
  );
};

/** The latest schedule of a site before a pause. Port of `Monitoring.previous_schedule/1`. */
const previousSchedule = (siteId: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(Monitoring), (monitoring) =>
      monitoring.latestScheduleEvent(siteId),
    ),
    (latest): "daily" | "weekly" => {
      const data: unknown = Option.isSome(latest) ? latest.value.data : null;
      return typeof data === "object" && data !== null && Reflect.get(data, "schedule") === "weekly"
        ? "weekly"
        : "daily";
    },
  );

/** The e-mail form again, with the reason at its field. */
const refusedAddress = (input: ActionInput, failure: InvalidInput): ActionAnswer => ({
  ...answer(null, null),
  form: {
    name: "email_change",
    state: "form",
    errors: { email: failure.code === "unchanged" ? "field_same_email" : "field_invalid_email" },
    values: { email: field(input, "email") },
    maskedEmail: null,
  },
});

/** A sensitive link: a fresh sign-in or a change of e-mail. Port of `request_fresh_confirmation/1`. */
const sensitiveLink = (
  input: ActionInput,
  context: SiteContext,
  purpose: "reauth" | "change_email",
): Effect.Effect<
  ActionAnswer,
  QueryError,
  | MonitoringAccess
  | Monitoring
  | MonitoringSecrets
  | AccessRateLimiter
  | SecureRandom.SecureRandom
  | Mailer
  | MonitoringConfig
  | Background
> =>
  Effect.gen(function* () {
    const result = yield* Effect.result(
      requestSensitiveLink({
        sessionId: context.access.session.id,
        siteId: context.siteId,
        purpose,
        ...(purpose === "change_email" ? { email: field(input, "email") } : {}),
        locale: input.locale,
        ip: input.ip,
      }),
    );
    if (result._tag === "Success") {
      yield* deliverAccessEmailLater(result.success.issuance);
      return answer(sitePath(input.locale, context.siteId), status("confirmation_sent"));
    }
    const failure = result.failure;
    switch (failure._tag) {
      case "@isagentready/monitoring/AccessDenied":
        return failure.reason === "reauthentication_required" && purpose === "change_email"
          ? yield* sensitiveLink(input, context, "reauth")
          : locked(input, context.siteId);
      case "@isagentready/monitoring/NotFound":
        return locked(input, context.siteId);
      case "@isagentready/monitoring/RateLimited":
        return answer(sitePath(input.locale, context.siteId), alert("rate_limited_request"));
      case "@isagentready/monitoring/InvalidInput":
        return refusedAddress(input, failure);
      default:
        return yield* failure;
    }
  });

/** Port of `check_site_verification` and `reverify_ownership`. */
const recheck = (input: ActionInput, key: string, requireManage: boolean) => {
  const guard = requireManage ? withManageSite : withSite;
  return guard(input, (context) =>
    Effect.gen(function* () {
      const requested = yield* Effect.result(
        requestOwnedRecheck({ sessionId: context.access.session.id, siteId: context.siteId }),
      );
      if (requested._tag === "Failure") {
        return requested.failure._tag === "@isagentready/monitoring/AccessDenied"
          ? locked(input, context.siteId)
          : yield* requested.failure;
      }
      const sent = yield* Effect.result(
        Effect.flatMap(Effect.service(MonitoringJobs), (jobs) =>
          jobs.send([now({ _tag: "Recheck", siteId: context.siteId, attempt: 1 })]),
        ),
      );
      return sent._tag === "Success"
        ? answer(sitePath(input.locale, context.siteId), status(key))
        : answer(sitePath(input.locale, context.siteId), alert("verification_request_failed"));
    }),
  );
};

/** Port of `handle_event("select_reverification_method", ...)`. */
const reverificationMethod = (input: ActionInput) =>
  withSite(input, (context) =>
    Effect.gen(function* () {
      const selected = yield* Effect.result(
        selectSiteProofMethod({
          actor: context.actor,
          siteId: context.siteId,
          method: field(input, "method"),
        }),
      );
      if (selected._tag === "Success") {
        return answer(sitePath(input.locale, context.siteId), status("verification_method_ready"));
      }
      return selected.failure._tag === "@isagentready/monitoring/AccessDenied"
        ? answer(sitePath(input.locale, context.siteId), alert("verification_method_failed"))
        : yield* selected.failure;
    }),
  );

/** Port of `handle_event("choose_baseline", ...)`. */
const chooseBaseline = (input: ActionInput) =>
  withManageSite(input, (context) =>
    Effect.gen(function* () {
      const options = yield* eligibleBaselines(context.site.website_id).pipe(
        Effect.catchTags({
          "@isagentready/monitoring/NotFound": () => Effect.succeed([]),
          "@isagentready/db/ScanDocumentError": () => Effect.succeed([]),
        }),
      );
      const option = Arr.findFirst(options, (item) => item.scan.id === field(input, "scan"));
      const selected = Arr.dedupe(fieldList(input, "selected_checks"));
      const eligible = new Map(
        Option.isSome(option)
          ? Arr.map(
              Arr.filter(option.value.checks, (check) => check.eligible),
              (check) => [check.id, check.minimumStatus] as const,
            )
          : [],
      );
      if (
        Option.isNone(option) ||
        selected.length === 0 ||
        !Arr.every(selected, (id) => eligible.has(id))
      ) {
        return answer(
          sitePath(input.locale, context.siteId),
          alert("starting_point_invalid_selection"),
        );
      }
      const body = {
        request_id: yield* (yield* SecureRandom.SecureRandom).uuidV4(),
        schema_version: "1",
        profile: option.value.profile,
        baseline_scan_id: option.value.scan.id,
        required_checks: Arr.map(selected, (id) => ({
          id,
          minimum_status: eligible.get(id) ?? "pass",
        })),
        exceptions: [],
      };
      return yield* siteWrite(
        input,
        context,
        createPolicy({ actor: context.actor, siteId: context.siteId, body }),
        null,
        () => alert("starting_point_unavailable_selection"),
      );
    }),
  );

/** Port of `start_baseline_scan` and `start_fresh_baseline_scan`. */
const startBaselineScan = (input: ActionInput, fresh: boolean) =>
  withManageSite(input, (context) =>
    Effect.gen(function* () {
      const website = Option.getOrNull(
        yield* (yield* Scanning).getWebsite(context.site.website_id),
      );
      if (website === null) {
        return locked(input, context.siteId);
      }
      const started = yield* Effect.result(
        (yield* BaselineScans).start({ url: website.url, ip: input.ip, fresh }),
      );
      return started._tag === "Success"
        ? answer(sitePath(input.locale, context.siteId), status("scan_started"))
        : answer(sitePath(input.locale, context.siteId), alert("scan_start_failed"));
    }),
  );

/**
 * Sends the alarm message of a site after a change of its schedule. The
 * consumer runs the alarm and sets the next one. A lost message is no
 * loss: the late alarm job finds the site within 15 minutes.
 */
const wakeSite = (siteId: string) =>
  Effect.flatMap(Effect.service(MonitoringJobs), (jobs) =>
    jobs.send([now({ _tag: "SiteAlarm", siteId })]),
  ).pipe(Effect.catchTag("@isagentready/api/JobSendFailed", () => Effect.void));

/** Port of `activate_monitoring`. */
const activate = (input: ActionInput) =>
  withManageSite(input, (context) =>
    siteWrite(
      input,
      context,
      Effect.tap(
        activateSite({
          actor: context.actor,
          siteId: context.siteId,
          schedule: field(input, "schedule"),
        }),
        () => wakeSite(context.siteId),
      ),
      null,
      (error) =>
        alert(
          error._tag === "@isagentready/monitoring/StateConflict" &&
            error.reason === "missing_verified_email"
            ? "activation_missing_verified_email"
            : "activation_failed",
        ),
    ),
  );

/** Port of `update_schedule`, `pause_monitoring` and `resume_monitoring`. */
const changeSite = (input: ActionInput, change: "schedule" | "pause" | "resume") =>
  withManageSite(input, (context) =>
    Effect.gen(function* () {
      const params =
        change === "schedule"
          ? { schedule: field(input, "schedule") }
          : change === "pause"
            ? { status: "paused" }
            : { status: "verified", schedule: yield* previousSchedule(context.siteId) };
      const notice = change === "schedule" ? "saved" : change === "pause" ? "paused" : "resumed";
      return yield* siteWrite(
        input,
        context,
        Effect.tap(updateSite({ actor: context.actor, siteId: context.siteId, params }), () =>
          wakeSite(context.siteId),
        ),
        status(notice),
      );
    }),
  );

/** Port of `remove_monitoring`: a fresh sign-in, then the delete. */
const removeSite = (input: ActionInput) =>
  withManageSite(input, (context) =>
    Effect.gen(function* () {
      const time = yield* Clock.currentTimeMillis;
      if (!isSessionFresh(context.access.session, time)) {
        return yield* sensitiveLink(input, context, "reauth");
      }
      const deleted = yield* Effect.result(
        deleteSite({ actor: context.actor, siteId: context.siteId }),
      );
      if (deleted._tag === "Success") {
        return answer(home(input.locale), null);
      }
      return deleted.failure._tag === "@isagentready/monitoring/NotFound"
        ? locked(input, context.siteId)
        : yield* deleted.failure;
    }),
  );

/**
 * Port of `MonitoringWorkspaceController.create/2`: a fresh sign-in, then the
 * save. A refused save never clears the cookie: after a double click, the
 * second post has an ended session, and the browser already has the cookie of
 * the workspace. A view also keeps the cookie of an ended session.
 */
const saveToWorkspace = (input: ActionInput) =>
  Effect.gen(function* () {
    const access = yield* accessOf(input);
    if (access === null || access.capability === "setup" || access.capability === "workspace") {
      return answer(home(input.locale), null);
    }
    return yield* withManageSite({ ...input, siteId: access.site.id }, (context) =>
      Effect.gen(function* () {
        if (!isSessionFresh(access.session, yield* Clock.currentTimeMillis)) {
          return yield* sensitiveLink(input, context, "reauth");
        }
        const saved = yield* Effect.result(saveSiteToWorkspace(access.session.id));
        if (saved._tag === "Success") {
          return answer(home(input.locale), status("saved_to_workspace"), {
            _tag: "Set",
            token: saved.success.sessionToken,
          });
        }
        return saved.failure._tag === "@isagentready/monitoring/AccessDenied"
          ? locked(input, context.siteId)
          : yield* saved.failure;
      }),
    );
  });

/** Port of `MonitoringAccessController.delete/2`. */
const logout = (input: ActionInput) =>
  revokeSession(input.sessionToken).pipe(
    Effect.as(answer(home(input.locale), null, { _tag: "Clear" })),
  );

type ActionHandler = (
  input: ActionInput,
) => Effect.Effect<ActionAnswer, ActionError, ActionServices>;

/**
 * Port of `handle_event("delete_outcome_import", ...)`: the session must
 * manage a verified site with a current ownership, else the page locks.
 */
const deleteOutcomeImport = (input: ActionInput) =>
  withManageSite(input, ({ site, siteId }) =>
    Effect.gen(function* () {
      if (site.status !== "verified") {
        return locked(input, siteId);
      }
      const deleted = yield* Effect.result(deleteImport(siteId, field(input, "batch_id")));
      const path = outcomeImportsPath(input.locale, siteId);
      if (deleted._tag === "Success") {
        return answer(path, status("outcome_import_deleted"));
      }
      return deleted.failure._tag === "@isagentready/outcomes/OutcomeNotFound"
        ? answer(path, alert("outcome_error_failed"))
        : yield* deleted.failure;
    }),
  );

const actionHandlers: Readonly<Record<ActionRequest["action"], ActionHandler>> = {
  request_setup: (input) => requestLink(input, "setup"),
  request_recovery: (input) => requestLink(input, "recovery"),
  request_workspace: requestWorkspace,
  select_proof_method: chooseProof,
  check_proof: checkProof,
  cancel_setup: cancelSetup,
  activate,
  update_schedule: (input) => changeSite(input, "schedule"),
  pause: (input) => changeSite(input, "pause"),
  resume: (input) => changeSite(input, "resume"),
  check_site_verification: (input) => recheck(input, "checking", true),
  reverify_ownership: (input) => recheck(input, "verification_checking", false),
  select_reverification_method: reverificationMethod,
  request_email_change: (input) =>
    withManageSite(input, (context) => sensitiveLink(input, context, "change_email")),
  request_sensitive_confirmation: (input) =>
    withManageSite(input, (context) => sensitiveLink(input, context, "reauth")),
  remove_monitoring: removeSite,
  choose_baseline: chooseBaseline,
  start_baseline_scan: (input) => startBaselineScan(input, false),
  start_fresh_baseline_scan: (input) => startBaselineScan(input, true),
  save_to_workspace: saveToWorkspace,
  logout,
  delete_outcome_import: deleteOutcomeImport,
};

/** Runs one action. */
export const runAction = (
  input: ActionInput,
): Effect.Effect<ActionAnswer, ActionError, ActionServices> => actionHandlers[input.action](input);
