import { DatabaseError, LimitExceeded } from "@isagentready/db/Errors";
import {
  deliverLeadMail,
  InvalidMailJob,
  MailWindowExpired,
  prepareLeadMail,
  type PreparedMail,
} from "@isagentready/leads/Jobs";
import { isRetryableMail, MailFailed } from "@isagentready/mail/Mailer";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Activity, Workflow } from "effect/workflow";

const id = Schema.String.check(Schema.isUUID());
const event = Schema.Struct({
  kind: Schema.Literals(["verification", "ready", "access"]),
  requestId: id,
  leadId: id,
  locale: Schema.Literals(["en", "nl"]),
  issuedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}) satisfies Schema.Codec<PreparedMail["message"]>;

/** Only the workflow stores this envelope. It contains the recipient and signed links. */
const envelope = Schema.NullOr(
  Schema.Struct({
    preparedAt: Schema.Int,
    message: event,
    email: Schema.Struct({
      to: Schema.String,
      from: Schema.Struct({ name: Schema.String, address: Schema.String }),
      subject: Schema.String,
      text: Schema.String,
      html: Schema.String,
      headers: Schema.optionalKey(
        Schema.Struct({
          "List-Unsubscribe": Schema.String,
          "List-Unsubscribe-Post": Schema.Literal("List-Unsubscribe=One-Click"),
        }),
      ),
      idempotencyKey: Schema.optional(Schema.String),
    }),
  }),
) satisfies Schema.Codec<PreparedMail | null>;

const storageErrors = [DatabaseError, LimitExceeded] as const;
const preparationErrors = Schema.Union([...storageErrors, InvalidMailJob, MailFailed]);
const deliveryErrors = Schema.Union([...storageErrors, MailFailed, MailWindowExpired]);

export const LeadMailWorkflow = Workflow.make("LeadMail", {
  payload: event,
  success: Schema.Void,
  error: Schema.Union([...storageErrors, InvalidMailJob, MailFailed, MailWindowExpired]),
  idempotencyKey: ({ kind, requestId, locale, issuedAt }) =>
    `${kind}:${requestId}:${locale}:${issuedAt}`,
});

const retryable = (error: typeof preparationErrors.Type | typeof deliveryErrors.Type): boolean =>
  error._tag === "@isagentready/db/DatabaseError" ||
  (error._tag === "@isagentready/monitoring/MailFailed" && isRetryableMail(error));

/** Retry a transient failure at the step that failed. */
export const runLeadMail = (message: PreparedMail["message"]): ReturnType<typeof runSteps> =>
  runSteps(message);

const runSteps = (message: PreparedMail["message"]) =>
  Effect.gen(function* () {
    const prepared = yield* Activity.make({
      name: "prepare",
      success: envelope,
      error: preparationErrors,
      execute: prepareLeadMail(message),
    }).pipe(
      Activity.retry({
        name: "retry-prepare",
        times: 4,
        schedule: Schedule.exponential("2 seconds"),
        while: retryable,
      }),
    );
    yield* Activity.make({
      name: "deliver",
      success: Schema.Void,
      error: deliveryErrors,
      execute: deliverLeadMail(prepared),
    }).pipe(
      Activity.retry({
        name: "retry-deliver",
        times: 4,
        schedule: Schedule.exponential("2 seconds"),
        while: retryable,
      }),
    );
  });
