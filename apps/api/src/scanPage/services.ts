/** Queue a report e-mail for the saved request and locale. */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The verification e-mail of a report request could not be sent. */
export class ReportDeliveryFailed extends Schema.TaggedError<ReportDeliveryFailed>()(
  "@isagentready/api/ReportDeliveryFailed",
  {
    reason: Schema.String,
    /** True when no message of the attempt went out or can still go out. */
    neverSent: Schema.optionalKey(Schema.Boolean),
  },
) {}

/** The request of one report, as the e-mail needs it. */
export interface ReportRequestMail {
  readonly requestId: string;
  readonly kind: "verification" | "access" | "ready";
  readonly leadId: string;
  readonly locale: string;
}

/**
 * Sends the e-mail of a report request. Port of `Leads.enqueue_verification_email/3`
 * for a pending request and `Scanning.enqueue_report_access_email/1` for a
 * completed request. Owner: the leads unit.
 */
export class ReportMailer extends Context.Service<
  ReportMailer,
  {
    /** With an attempt id, a failure tells whether the message can still go out (`neverSent`). */
    readonly send: (
      mail: ReportRequestMail,
      attemptId?: string,
    ) => Effect.Effect<void, ReportDeliveryFailed>;
  }
>()("@isagentready/api/ReportMailer") {}
