import * as DateTime from "effect/DateTime";
import * as Str from "effect/String";
import type { ReportRow } from "@isagentready/db/Rows";
import type { QueryError } from "@isagentready/db/Errors";
import { emailOptedIn, Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import type { Locale } from "@isagentready/i18n";
import { Mailer, type MailFailed, type OutgoingEmail } from "@isagentready/mail/Mailer";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { reportEmail, verificationEmail, type ReportCopy } from "./Emails.ts";
import { LeadLinks } from "./Links.ts";

const uuid = Schema.String.check(Schema.isUUID());
const Message = Schema.Struct({
  kind: Schema.Literals(["verification", "ready", "access"]),
  requestId: uuid,
  leadId: uuid,
  locale: Schema.Literals(["en", "nl"]),
  issuedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
type Message = typeof Message.Type;

export class InvalidMailJob extends Schema.TaggedError<InvalidMailJob>()(
  "@isagentready/leads/InvalidMailJob",
  {},
) {}

export class LeadMailContent extends Context.Service<
  LeadMailContent,
  {
    readonly origin: string;
    readonly report: (report: ReportRow, locale: Locale) => Effect.Effect<ReportCopy, MailFailed>;
  }
>()("@isagentready/leads/LeadMailContent") {}

export class MailWindowExpired extends Schema.TaggedError<MailWindowExpired>()(
  "@isagentready/leads/MailWindowExpired",
  {},
) {}

export interface PreparedMail {
  readonly preparedAt: number;
  readonly message: Message;
  readonly email: OutgoingEmail;
}
type JobServices = LeadLinks | LeadMailContent | Scanning | Leads;

const recipient = (message: Message) =>
  Effect.gen(function* () {
    const request = Option.getOrNull(yield* (yield* Scanning).getReportRequest(message.requestId));
    if (
      request === null ||
      request.lead_id !== message.leadId ||
      request.locale !== message.locale ||
      request.status !== (message.kind === "verification" ? "pending" : "completed")
    )
      return null;
    const lead = Option.getOrNull(yield* (yield* Leads).get(request.lead_id));
    return lead === null || !emailOptedIn(lead) ? null : { lead, request };
  });

/** Save the result in a private workflow step before the provider call. */
export const prepareLeadMail = (
  input: unknown,
): Effect.Effect<PreparedMail | null, InvalidMailJob | QueryError | MailFailed, JobServices> =>
  Effect.gen(function* () {
    const message = yield* Schema.decodeUnknownEffect(Message)(input).pipe(
      Effect.mapError(() => new InvalidMailJob()),
    );
    const now = yield* Clock.currentTimeMillis;
    if (message.issuedAt > now) return yield* new InvalidMailJob();
    const target = yield* recipient(message);
    if (target === null) return null;
    const content = yield* LeadMailContent;
    const links = yield* LeadLinks;
    const { request, lead } = target;
    const context = {
      locale: message.locale,
      to: lead.email,
      baseUrl: content.origin,
      year: DateTime.getPartUtc(DateTime.makeUnsafe(now), "year"),
    };
    const family = message.kind === "verification" ? "verify" : "report";
    const identity = `lead:${family}:${request.id}:${message.issuedAt}:${message.locale}`;
    if (message.kind === "verification") {
      const token = yield* links.issue({
        purpose: "verify",
        leadId: lead.id,
        requestId: request.id,
      });
      return {
        preparedAt: now,
        message,
        email: { ...verificationEmail(context, token), idempotencyKey: identity },
      };
    }
    const report = Option.getOrNull(
      yield* (yield* Scanning).getReportForScanAndLead(request.scan_id, lead.id),
    );
    if (report === null) return null;
    const copy = yield* content.report(report, message.locale);
    if (
      !Str.startsWith(`/${message.locale}/reports/`)(copy.downloadPath) ||
      !/^\/(en|nl)\/reports\/[\w.-]{1,512}$/.test(copy.downloadPath)
    )
      return yield* new InvalidMailJob();
    const token = yield* links.issue({ purpose: "unsubscribe", leadId: lead.id });
    return {
      preparedAt: now,
      message,
      email: { ...reportEmail(context, copy, token), idempotencyKey: identity },
    };
  });

/** The workflow supplies its own saved result. Check consent again before each attempt. */
export const deliverLeadMail = (
  prepared: PreparedMail | null,
): Effect.Effect<void, MailWindowExpired | QueryError | MailFailed, Scanning | Leads | Mailer> =>
  Effect.gen(function* () {
    if (prepared === null) return;
    const { message, email } = prepared;
    if ((yield* Clock.currentTimeMillis) - prepared.preparedAt >= 86_400_000)
      return yield* new MailWindowExpired();
    const target = yield* recipient(message);
    if (target === null || email.to !== target.lead.email) return;
    if (message.kind !== "verification") {
      const claimed = yield* (yield* Scanning).claimReportEmail(message.requestId, {
        deliveryAt: message.issuedAt,
        resendAfterMs: message.kind === "access" ? 60_000 : undefined,
      });
      if (!claimed) return;
    }
    yield* (yield* Mailer).send(email);
  });
