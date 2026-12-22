/**
 * The outbox: a send that follows a committed batch. Elixir inserts an Oban
 * job in the transaction that needs it. A Worker can send a queue message
 * only after its batch, so the batch writes an outbox row, and the sender
 * claims the row, sends, and marks it sent.
 *
 * Contract:
 *
 * 1. The batch that commits the state writes the row (`createChannel`,
 *    `scheduleSite`).
 * 2. The caller sends the queue message or starts the workflow after the
 *    batch. The handler runs the send through `sendOnce`.
 * 3. `sendOnce` claims the row. A row that is sent, or that another sender
 *    holds, gives `skipped` and sends nothing.
 * 4. A failed send frees the row. The Cron Trigger of `Jobs.outboxMessages`
 *    (every 5 minutes) sends each row again that is unsent after
 *    `OUTBOX_RESEND_AFTER_MS`, at most `OUTBOX_MAX_ATTEMPTS` times.
 * 5. The row id makes the send idempotent at the receiver: the e-mail gets
 *    it as the idempotency key, and the scan workflow uses the scan id as
 *    its instance id.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringOutboxRow } from "@isagentready/db/Rows";

/** A row is sent again when it is still unsent 10 minutes after the batch. */
export const OUTBOX_RESEND_AFTER_MS = 600_000;

const ChannelEmailPayload = Schema.Struct({
  purpose: Schema.Literal("verification"),
  channel_id: Schema.String,
  channel_updated_at: Schema.Int,
  ownership_token_version: Schema.Int,
});

const ScanStartPayload = Schema.Struct({ scan_id: Schema.String, run_id: Schema.String });

/** The send of one outbox row. */
export type OutboxItem =
  | {
      readonly kind: "channel_email";
      readonly outboxId: string;
      readonly siteId: string;
      readonly channelId: string;
      readonly channelUpdatedAt: number;
      readonly ownershipTokenVersion: number;
    }
  | {
      readonly kind: "scan_start";
      readonly outboxId: string;
      readonly siteId: string;
      readonly scanId: string;
      readonly runId: string;
    };

/** The send of a stored row, or `null` when its payload does not match its kind. */
export const outboxItem = (row: MonitoringOutboxRow): OutboxItem | null => {
  if (row.kind === "channel_email") {
    return Option.match(Schema.decodeUnknownOption(ChannelEmailPayload)(row.payload), {
      onNone: () => null,
      onSome: (payload) => ({
        kind: "channel_email",
        outboxId: row.id,
        siteId: row.monitored_site_id,
        channelId: payload.channel_id,
        channelUpdatedAt: payload.channel_updated_at,
        ownershipTokenVersion: payload.ownership_token_version,
      }),
    });
  }
  return Option.match(Schema.decodeUnknownOption(ScanStartPayload)(row.payload), {
    onNone: () => null,
    onSome: (payload) => ({
      kind: "scan_start",
      outboxId: row.id,
      siteId: row.monitored_site_id,
      scanId: payload.scan_id,
      runId: payload.run_id,
    }),
  });
};

/**
 * Runs the send of an outbox row once: claim, send, then mark the row sent,
 * or free it after a failed send. `skipped` means the row is sent, another
 * sender holds it, or a confirmation e-mail had its last attempt.
 */
export const sendOnce = <A, E, R>(
  outboxId: string,
  send: Effect.Effect<A, E, R> | ((row: MonitoringOutboxRow) => Effect.Effect<A, E, R>),
): Effect.Effect<A | "skipped", E | QueryError, R | Monitoring> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const claim = yield* monitoring.claimOutbox(outboxId);
    if (Option.isNone(claim)) {
      return "skipped" as const;
    }
    const sent = yield* Effect.result(typeof send === "function" ? send(claim.value) : send);
    yield* monitoring.finishOutbox(
      outboxId,
      sent._tag === "Success" ? "sent" : "failed",
      claim.value.attempts,
    );
    return sent._tag === "Success" ? sent.success : yield* Effect.fail(sent.failure);
  });
