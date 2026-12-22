/**
 * The request of a PDF report from the scan page. Port of
 * `Scanning.ReportRequestFlow.request/3` and the `Lead` changeset: the
 * hourly limit per client address first, then the form check, the lead, the
 * hourly limit per recipient, the durable request and the e-mail. The response never tells whether an
 * address or a report already exists.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { ScanQuota } from "../scans/quota.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";
import { isFullUuid } from "./load.ts";
import { ReportMailer } from "./services.ts";

/** `leads_per_ip_per_hour` of `RateLimit`. */
const LEADS_PER_IP_PER_HOUR = 20;

/** The report e-mails of one mailbox in an hour, from any client. */
const MAILS_PER_RECIPIENT_PER_HOUR = 5;

const GMAIL_DOMAINS: ReadonlyArray<string> = ["gmail.com", "googlemail.com"];

/**
 * The mailbox of the key of an address. A `+` tag and the dots of a Gmail
 * local part give other keys for the same mailbox, so the mailbox drops them.
 */
export const mailboxOf = (emailKey: string): string => {
  // A key has exactly one `@` (`parseEmailAddress`).
  const [address, domain = ""] = Str.split("@")(emailKey);
  const [local] = Str.split("+")(address);
  return GMAIL_DOMAINS.includes(domain)
    ? `${Str.replaceAll(".", "")(local)}@gmail.com`
    : `${local}@${domain}`;
};

/** The bucket key of a mailbox: a SHA-256, so a key holds no e-mail address. */
const mailboxBucket = (emailKey: string): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() =>
      crypto.subtle.digest("SHA-256", new TextEncoder().encode(mailboxOf(emailKey))),
    ),
    (digest) => `lead-mail:${Base64Url.encode(new Uint8Array(digest))}`,
  );

const EMAIL_MAX = 254;
const COMPANY_MAX = 255;
const emailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** One error of a form field, as the `Lead` changeset gives it. */
type FieldError =
  | { readonly field: "email" | "company_name"; readonly code: "blank" }
  | { readonly field: "email"; readonly code: "format" }
  | { readonly field: "email" | "company_name"; readonly code: "too_long"; readonly count: number };

interface ReportRequestInput {
  readonly ip: string;
  readonly scanId: string;
  readonly domain: string;
  readonly email: string;
  readonly companyName: string;
  readonly locale: string;
  readonly source: "isagentready" | "webmcpaudit";
}

type ReportRequestOutcome =
  | { readonly status: "verification_sent" }
  | { readonly status: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly status: "invalid"; readonly errors: ReadonlyArray<FieldError> }
  | { readonly status: "not_found" }
  | { readonly status: "delivery_failed" };

const length = (value: string): number => Arr.fromIterable(value).length;

/** `Lead.changeset/2`: `validate_required`, `validate_format` and `validate_length`. */
const validateLead = (email: string, companyName: string): ReadonlyArray<FieldError> => {
  const address = Str.toLowerCase(Str.trim(email));
  const errors: Array<FieldError> = [];
  if (address === "") {
    errors.push({ field: "email", code: "blank" });
  } else {
    if (!emailFormat.test(address)) {
      errors.push({ field: "email", code: "format" });
    }
    if (length(address) > EMAIL_MAX) {
      errors.push({ field: "email", code: "too_long", count: EMAIL_MAX });
    }
  }
  if (length(companyName) > COMPANY_MAX) {
    errors.push({ field: "company_name", code: "too_long", count: COMPANY_MAX });
  }
  return errors;
};

const mailKind = (status: "pending" | "completed"): "verification" | "access" =>
  status === "pending" ? "verification" : "access";

/**
 * Takes one unit of the hourly limit of a mailbox. The attempt id names the
 * unit for a refund. The quota is a guard: when its object fails, the request
 * goes on. The unit then stays spent, because the e-mail goes out.
 */
const takeMailboxUnit = (key: string, attemptId: string) =>
  Effect.flatMap(Effect.service(ScanQuota), (quota) =>
    quota.consume({ key, limit: MAILS_PER_RECIPIENT_PER_HOUR }, { requestId: attemptId, units: 1 }),
  ).pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.as(Effect.logWarning("Mailbox quota failed").pipe(Effect.annotateLogs({ cause })), {
          _tag: "Allowed" as const,
        }),
    ),
    Effect.onInterrupt(() => returnMailboxUnit(key, attemptId)),
  );

/**
 * Gives the unit of the attempt back. The counter does this at most one time
 * for an attempt, so a retry is safe. The unit stays spent when each try fails.
 * A client that goes away does not stop the refund.
 */
const returnMailboxUnit = (key: string, attemptId: string) =>
  Effect.flatMap(Effect.service(ScanQuota), (quota) => quota.refundOnce(key, attemptId)).pipe(
    Effect.sandbox,
    Effect.retry({ times: 2 }),
    Effect.catch((cause) =>
      Effect.logWarning("Mailbox quota refund failed").pipe(Effect.annotateLogs({ cause })),
    ),
    Effect.uninterruptible,
  );

/**
 * The hourly limit per mailbox, the durable request and the e-mail. A full
 * bucket gives the same answer, so the answer does not tell that the
 * address got e-mails. The mailbox gets its unit back only when no e-mail of
 * this request can still go out.
 */
const sendReport = (
  scanId: string,
  lead: { readonly id: string; readonly email_key: string },
  input: ReportRequestInput,
): Effect.Effect<
  ReportRequestOutcome,
  QueryError,
  ScanQuota | SecureRandom.SecureRandom | Scanning | ReportMailer
> =>
  Effect.gen(function* () {
    const bucket = yield* mailboxBucket(lead.email_key);
    const attemptId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    const recipient = yield* takeMailboxUnit(bucket, attemptId);
    if (recipient._tag === "Denied") {
      return { status: "verification_sent" } as const;
    }
    // Without the stored request, no e-mail goes out.
    const request = yield* (yield* Scanning)
      .requestReport({
        scanId,
        leadId: lead.id,
        locale: input.locale,
        site: input.source,
      })
      .pipe(Effect.onError(() => returnMailboxUnit(bucket, attemptId)));
    const sent = yield* (yield* ReportMailer)
      .send(
        {
          requestId: request.id,
          kind: mailKind(request.status),
          leadId: request.lead_id,
          locale: request.locale,
        },
        attemptId,
      )
      .pipe(Effect.result);
    if (sent._tag === "Failure") {
      yield* Effect.logError("Could not enqueue report email").pipe(
        Effect.annotateLogs({ reason: sent.failure.reason }),
      );
      if (sent.failure.neverSent === true) {
        yield* returnMailboxUnit(bucket, attemptId);
      }
      return { status: "delivery_failed" } as const;
    }
    return { status: "verification_sent" } as const;
  });

/** Requests the report of one completed scan of the domain. */
export const requestReport = (
  input: ReportRequestInput,
): Effect.Effect<
  ReportRequestOutcome,
  QueryError,
  RequestQuota | ScanQuota | SecureRandom.SecureRandom | Scanning | Leads | ReportMailer
> =>
  Effect.gen(function* () {
    const quota = yield* RequestQuota;
    const hit = yield* quota.hit(`lead:${input.ip}`, LEADS_PER_IP_PER_HOUR);
    if (hit._tag === "Denied") {
      return { status: "rate_limited", retryAfterSeconds: hit.retryAfterSeconds } as const;
    }
    const errors = validateLead(input.email, input.companyName);
    if (errors.length > 0) {
      return { status: "invalid", errors } as const;
    }
    const domain = yield* publicWebsiteDomain(input.domain);
    if (domain === undefined || !isFullUuid(input.scanId)) {
      return { status: "not_found" } as const;
    }
    const scanning = yield* Scanning;
    const scan = yield* scanning.scanForDomain(domain, input.scanId, { completedOnly: true });
    if (Option.isNone(scan)) {
      return { status: "not_found" } as const;
    }
    const leads = yield* Leads;
    const company = Str.trim(input.companyName);
    const found = yield* leads
      .findOrCreate({
        email: Str.trim(input.email),
        companyName: company === "" ? null : company,
        source: input.source,
      })
      .pipe(
        Effect.catchTag("@isagentready/email-address/InvalidEmailAddress", () =>
          Effect.succeed(null),
        ),
      );
    if (found === null) {
      return { status: "invalid", errors: [{ field: "email", code: "format" }] } as const;
    }
    return yield* sendReport(scan.value.id, found.lead, input);
  });
