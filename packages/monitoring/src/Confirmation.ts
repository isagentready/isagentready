import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringChannelRow, MonitoringOutboxRow } from "@isagentready/db/Rows";
import type { Locale } from "@isagentready/i18n";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpBody from "effect/http/HttpBody";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { sha256 } from "./Crypto.ts";
import { renderChannelVerificationEmail } from "./Emails.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import { MonitoringConfig, type OutgoingEmail } from "./Services.ts";
import { signLink } from "./Tokens.ts";

const Confirmation = Schema.Struct({
  keyId: Schema.String,
  issuedAt: Schema.Int,
  expiresAt: Schema.Int,
  baseUrl: Schema.String,
  locale: Schema.Literals(["en", "nl"]),
  digest: Schema.String,
});
const Payload = Schema.Struct({
  confirmation: Schema.optional(Confirmation),
  snapshot_attempts: Schema.optional(Schema.Int),
});

/**
 * True when an attempt of an older sender could already have sent a different
 * body under this key. When each attempt is counted, no saved confirmation
 * means that no attempt came to its send.
 */
const olderSenderCanHaveSent = (payload: typeof Payload.Type, attempts: number): boolean =>
  payload.confirmation === undefined && attempts > 1 && payload.snapshot_attempts !== attempts;

/** SHA-256 of the UTF-8 request body that the Resend adapter sends. */
const bodyDigest = (email: OutgoingEmail): Effect.Effect<string> =>
  Effect.map(
    sha256(
      HttpBody.jsonUnsafe({
        from: `${email.from.name} <${email.from.address}>`,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
      }).body,
    ),
    Hex.encode,
  );

/** Restores the same provider body on a retry. The outbox contains no usable token. */
export const preparedVerificationEmail = (input: {
  readonly row: MonitoringOutboxRow;
  readonly channel: MonitoringChannelRow;
  readonly locale: Locale;
  readonly subject: string;
  readonly now: number;
  readonly lifetime: number;
}): Effect.Effect<
  OutgoingEmail | null,
  QueryError,
  Monitoring | MonitoringConfig | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const ring = (yield* MonitoringSecrets).linkKeys;
    const payload = Schema.decodeUnknownOption(Payload)(input.row.payload);
    if (Option.isNone(payload)) return null;
    const saved = payload.value.confirmation;
    if (olderSenderCanHaveSent(payload.value, input.row.attempts)) return null;
    const settings = saved ?? {
      keyId: Arr.headNonEmpty(ring.keys).id,
      issuedAt: input.now,
      expiresAt: input.now + input.lifetime,
      baseUrl: (yield* MonitoringConfig).baseUrl,
      locale: input.locale,
    };
    const key = Arr.findFirst(ring.keys, (candidate) => candidate.id === settings.keyId);
    if (Option.isNone(key) || settings.expiresAt <= input.now) return null;
    const token = yield* signLink(
      { keys: [key.value] },
      {
        purpose: "channel_verification",
        subject: input.subject,
        version: input.channel.secret_version,
        expiresAt: settings.expiresAt,
      },
    );
    const email = renderChannelVerificationEmail({
      to: input.channel.target,
      token,
      baseUrl: settings.baseUrl,
      locale: settings.locale,
      year: DateTime.getPartUtc(DateTime.makeUnsafe(settings.issuedAt), "year"),
    });
    const digest = yield* bodyDigest(email);
    const matches =
      saved === undefined
        ? yield* (yield* Monitoring).saveConfirmation(input.row, { ...settings, digest })
        : saved.digest === digest;
    return matches ? { ...email, idempotencyKey: input.row.id } : null;
  });
