import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
/** One e-mail. `to` is the entered form of the stored address. */
export interface OutgoingEmail {
  readonly to: string;
  readonly from: { readonly name: string; readonly address: string };
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly headers?: {
    readonly "List-Unsubscribe": string;
    readonly "List-Unsubscribe-Post": "List-Unsubscribe=One-Click";
  };
  /**
   * The key that makes a repeated send of the same e-mail a no-op at the
   * provider (the `Idempotency-Key` header of Resend). An outbox send passes
   * its row id.
   */
  readonly idempotencyKey?: string | undefined;
}

/** The sender of the report and monitoring e-mails. Port of `@from`. */
export const MAIL_SENDER = {
  name: "IsAgentReady.com",
  address: "hello@send.isagentready.com",
} as const;

/** The provider did not accept an e-mail. The fields hold no address and no token. */
export class MailFailed extends Schema.TaggedError<MailFailed>()(
  "@isagentready/monitoring/MailFailed",
  {
    reason: Schema.Literals(["rate_limited", "unavailable", "rejected", "timeout", "failed"]),
  },
) {}

/** True when a later attempt can succeed. Port of the retry rule of `retry_delivery/2`. */
export const isRetryableMail = (error: MailFailed): boolean =>
  error.reason === "rate_limited" || error.reason === "unavailable" || error.reason === "timeout";

/** The e-mail provider. The layer applies a 15-second timeout. */
export class Mailer extends Context.Service<
  Mailer,
  { readonly send: (email: OutgoingEmail) => Effect.Effect<void, MailFailed> }
>()("@isagentready/monitoring/Mailer") {
  /** A mailer that records each e-mail in a `Ref`, for tests. */
  static readonly recording = (
    sent: Ref.Ref<ReadonlyArray<OutgoingEmail>>,
    fail: (email: OutgoingEmail) => MailFailed | null = () => null,
  ): Layer.Layer<Mailer> =>
    Layer.succeed(Mailer, {
      send: (email) => {
        const failure = fail(email);
        return failure === null
          ? Ref.update(sent, (list) => [...list, email])
          : Effect.fail(failure);
      },
    });
}
