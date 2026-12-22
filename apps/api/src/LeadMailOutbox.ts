import * as Cloudflare from "@alchemy.run/cloudflare";
import type { PreparedMail } from "@isagentready/leads/Jobs";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Workflows from "alchemy/Workflows";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { counterStoreOf } from "./counterStore.ts";
import {
  acceptMail,
  ATTEMPT_LIFETIME_MS,
  enqueueOrRefuse,
  expireAttempts,
  LATEST,
  PENDING,
  refuseAttempt,
} from "./reportMail/attempts.ts";
import { mailboxId, type MailTrigger, reservationExpiry } from "./reportMail/reservation.ts";
import { LeadMailWorkflow } from "./reportMail/workflow.ts";
import { ReportDeliveryFailed, ReportMailer } from "./scanPage/services.ts";

type Message = PreparedMail["message"];

/** Each object stores the accepted events for one report and delivery window. */
export class LeadMailOutbox extends Cloudflare.DurableObject<
  LeadMailOutbox,
  {
    enqueue: (
      trigger: MailTrigger,
      attemptId?: string,
    ) => Effect.Effect<void, never, RuntimeContext>;
    /** True when no message of the attempt went out or can still go out. */
    refuse: (attemptId: string) => Effect.Effect<boolean, never, RuntimeContext>;
  }
>()("LeadMailOutbox") {}

export const LeadMailOutboxLive = LeadMailOutbox.make(
  Effect.map(Workflows.RunWorkflow(LeadMailWorkflow), (workflow) =>
    Effect.gen(function* () {
      const { storage } = yield* Cloudflare.DurableObjectState;
      return {
        enqueue: (trigger: MailTrigger, attemptId?: string) =>
          storage
            .transaction((txn) =>
              Effect.gen(function* () {
                const now = yield* Clock.currentTimeMillis;
                const last = yield* txn.get<Message>(LATEST);
                if (yield* acceptMail(counterStoreOf(txn), last, trigger, attemptId, now)) {
                  yield* txn.setAlarm(now);
                }
              }),
            )
            .pipe(Effect.orDie),
        refuse: (attemptId: string) =>
          storage
            .transaction((txn) =>
              Effect.gen(function* () {
                const now = yield* Clock.currentTimeMillis;
                const refused = yield* refuseAttempt(counterStoreOf(txn), attemptId, now);
                // Each alarm sets the next one while an attempt is stored.
                if ((yield* txn.getAlarm()) === null) {
                  yield* txn.setAlarm(now + ATTEMPT_LIFETIME_MS);
                }
                return refused;
              }),
            )
            .pipe(Effect.orDie),
        alarm: () =>
          Effect.gen(function* () {
            // Keep an alarm until each stored event has a workflow instance.
            yield* storage.setAlarm((yield* Clock.currentTimeMillis) + 60_000);
            const events = yield* storage.list<Message>({ prefix: PENDING, limit: 32 });
            for (const [key, event] of events) {
              yield* workflow.start(event);
              yield* storage.delete(key);
            }
            yield* storage
              .transaction((txn) =>
                Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis;
                  if ((yield* txn.list({ prefix: PENDING, limit: 1 })).size > 0) {
                    return yield* txn.setAlarm(now);
                  }
                  const attemptEnd = yield* expireAttempts(counterStoreOf(txn), now);
                  const accepted = yield* txn.get<Message>(LATEST);
                  const expiry = accepted === undefined ? null : reservationExpiry(accepted);
                  if (expiry !== null && expiry > now) return yield* txn.setAlarm(expiry);
                  if (expiry !== null) yield* txn.delete(LATEST);
                  if (attemptEnd !== undefined) return yield* txn.setAlarm(attemptEnd);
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
      send: (mail, attemptId) => {
        if (mail.locale !== "en" && mail.locale !== "nl") {
          return Effect.fail(
            new ReportDeliveryFailed({ reason: "invalid_locale", neverSent: true }),
          );
        }
        const trigger: MailTrigger = { ...mail, locale: mail.locale };
        const outbox = () => outboxes.getByName(mailboxId(trigger));
        return enqueueOrRefuse({
          enqueue: outbox().enqueue(trigger, attemptId),
          // A new stub: a stub can stay broken after a failed call.
          refuse:
            attemptId === undefined
              ? Effect.succeed(false)
              : Effect.suspend(() => outbox().refuse(attemptId)),
        }).pipe(Effect.provideContext(context));
      },
    })),
  );
