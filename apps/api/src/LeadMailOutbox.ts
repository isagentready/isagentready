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
  type MailAttempt,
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
    enqueue: (trigger: MailTrigger) => Effect.Effect<void, never, RuntimeContext>;
    /**
     * `enqueue` with a record of the attempt. It has its own name: during a
     * deploy, an object of the earlier version must refuse this call.
     */
    enqueueAttempt: (
      trigger: MailTrigger,
      attempt: MailAttempt,
    ) => Effect.Effect<void, never, RuntimeContext>;
    /** True when no message of the attempt went out or can still go out. */
    refuse: (attempt: MailAttempt) => Effect.Effect<boolean, never, RuntimeContext>;
  }
>()("LeadMailOutbox") {}

export const LeadMailOutboxLive = LeadMailOutbox.make(
  Effect.map(Workflows.RunWorkflow(LeadMailWorkflow), (workflow) =>
    Effect.gen(function* () {
      const { storage } = yield* Cloudflare.DurableObjectState;
      const accept = (trigger: MailTrigger, attempt: MailAttempt | null) =>
        storage
          .transaction((txn) =>
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis;
              const last = yield* txn.get<Message>(LATEST);
              if (yield* acceptMail(counterStoreOf(txn), last, trigger, attempt, now)) {
                yield* txn.setAlarm(now);
              }
            }),
          )
          .pipe(Effect.orDie);
      return {
        enqueue: (trigger: MailTrigger) => accept(trigger, null),
        enqueueAttempt: accept,
        refuse: (attempt: MailAttempt) =>
          storage
            .transaction((txn) =>
              Effect.gen(function* () {
                const now = yield* Clock.currentTimeMillis;
                const refused = yield* refuseAttempt(counterStoreOf(txn), attempt, now);
                // Each alarm sets the next one while an attempt is stored.
                if ((yield* txn.getAlarm()) === null) {
                  yield* txn.setAlarm(attempt.expiresAt);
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
        const sent =
          attemptId === undefined
            ? enqueueOrRefuse({
                enqueue: outbox().enqueue(trigger),
                refuse: Effect.succeed(false),
              })
            : Effect.flatMap(Clock.currentTimeMillis, (now) => {
                const attempt = { id: attemptId, expiresAt: now + ATTEMPT_LIFETIME_MS };
                return enqueueOrRefuse({
                  enqueue: outbox().enqueueAttempt(trigger, attempt),
                  // A new stub: a stub can stay broken after a failed call.
                  refuse: Effect.suspend(() => outbox().refuse(attempt)),
                });
              });
        return sent.pipe(Effect.provideContext(context));
      },
    })),
  );
