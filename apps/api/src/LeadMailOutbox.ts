import * as Cloudflare from "@alchemy.run/cloudflare";
import type { PreparedMail } from "@isagentready/leads/Jobs";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Workflows from "alchemy/Workflows";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  mailboxId,
  type MailTrigger,
  reservationExpiry,
  reserveEvent,
} from "./reportMail/reservation.ts";
import { LeadMailWorkflow } from "./reportMail/workflow.ts";
import { ReportDeliveryFailed, ReportMailer } from "./scanPage/services.ts";

type Message = PreparedMail["message"];

/** Each object stores the accepted events for one report and delivery window. */
export class LeadMailOutbox extends Cloudflare.DurableObject<
  LeadMailOutbox,
  { enqueue: (trigger: MailTrigger) => Effect.Effect<void, never, RuntimeContext> }
>()("LeadMailOutbox") {}

const latest = "latest";
const pending = "pending:";

export const LeadMailOutboxLive = LeadMailOutbox.make(
  Effect.map(Workflows.RunWorkflow(LeadMailWorkflow), (workflow) =>
    Effect.gen(function* () {
      const { storage } = yield* Cloudflare.DurableObjectState;
      return {
        enqueue: (trigger: MailTrigger) =>
          storage
            .transaction((txn) =>
              Effect.gen(function* () {
                const now = yield* Clock.currentTimeMillis;
                const event = reserveEvent(trigger, yield* txn.get<Message>(latest), now);
                if (event === null) return;
                yield* txn.put({ [latest]: event, [pending + event.issuedAt]: event });
                yield* txn.setAlarm(now);
              }),
            )
            .pipe(Effect.orDie),
        alarm: () =>
          Effect.gen(function* () {
            // Keep an alarm until each stored event has a workflow instance.
            yield* storage.setAlarm((yield* Clock.currentTimeMillis) + 60_000);
            const events = yield* storage.list<Message>({ prefix: pending, limit: 32 });
            for (const [key, event] of events) {
              yield* workflow.start(event);
              yield* storage.delete(key);
            }
            yield* storage
              .transaction((txn) =>
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis;
                  if ((yield* txn.list({ prefix: pending, limit: 1 })).size > 0) {
                    return yield* txn.setAlarm(now);
                  }
                  const accepted = yield* txn.get<Message>(latest);
                  const expiry = accepted === undefined ? null : reservationExpiry(accepted);
                  if (expiry !== null && expiry > now) return yield* txn.setAlarm(expiry);
                  if (expiry !== null) yield* txn.delete(latest);
                  yield* txn.deleteAlarm();
                }),
              )
              .pipe(Effect.orDie);
          }),
      };
    }),
  ),
);

export const reportMailerLayer = (
  outboxes: Effect.Success<typeof LeadMailOutbox>,
): Layer.Layer<ReportMailer, never, RuntimeContext> =>
  Layer.effect(
    ReportMailer,
    Effect.map(Effect.context<RuntimeContext>(), (context) => ({
      send: (mail) => {
        if (mail.locale !== "en" && mail.locale !== "nl") {
          return Effect.fail(new ReportDeliveryFailed({ reason: "invalid_locale" }));
        }
        const trigger: MailTrigger = { ...mail, locale: mail.locale };
        return outboxes
          .getByName(mailboxId(trigger))
          .enqueue(trigger)
          .pipe(
            Effect.catchCause(() =>
              Effect.fail(new ReportDeliveryFailed({ reason: "queue_unavailable" })),
            ),
            Effect.provideContext(context),
          );
      },
    })),
  );
