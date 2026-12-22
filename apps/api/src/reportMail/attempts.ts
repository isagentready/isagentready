/**
 * The attempts to enqueue a report e-mail. A call to the outbox can fail
 * after the outbox stored the message, and it can arrive after the caller got
 * the failure. The outbox records each attempt id, so that the caller can
 * learn whether a message of its attempt can still go out.
 */
import type { PreparedMail } from "@isagentready/leads/Jobs";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ReportDeliveryFailed } from "../scanPage/services.ts";
import type { CounterStore } from "../scans/quota.ts";
import { type MailTrigger, reserveEvent } from "./reservation.ts";

type Message = PreparedMail["message"];

/** The key of the last accepted message. */
export const LATEST = "latest";
/** The prefix of the messages without a workflow instance. */
export const PENDING = "pending:";
const ATTEMPT = "attempt:";

/** The outbox keeps an attempt for one hour. No call of the attempt lives that long. */
export const ATTEMPT_LIFETIME_MS = 3_600_000;

const Attempt = Schema.Struct({
  state: Schema.Literals(["accepted", "refused"]),
  until: Schema.Int,
});

const readAttempt = <R>(store: CounterStore<R>, key: string) =>
  Effect.map(store.get(key), Schema.decodeUnknownOption(Attempt));

const saveAttempt = <R>(
  store: CounterStore<R>,
  attemptId: string,
  state: (typeof Attempt.Type)["state"],
  now: number,
): Effect.Effect<void, never, R> =>
  store.put(`${ATTEMPT}${attemptId}`, { state, until: now + ATTEMPT_LIFETIME_MS });

/**
 * Stores the message of an attempt. Returns false when the outbox stores no
 * new message: the outbox knows the attempt, or the delivery window already
 * has a message. Run it in one transaction.
 */
export const acceptMail = <R>(
  store: CounterStore<R>,
  latest: Message | undefined,
  trigger: MailTrigger,
  attemptId: string | undefined,
  now: number,
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    if (
      attemptId !== undefined &&
      Option.isSome(yield* readAttempt(store, `${ATTEMPT}${attemptId}`))
    ) {
      return false;
    }
    const event = reserveEvent(trigger, latest, now);
    if (event === null) return false;
    yield* store.put(LATEST, event);
    yield* store.put(`${PENDING}${event.issuedAt}`, event);
    if (attemptId !== undefined) yield* saveAttempt(store, attemptId, "accepted", now);
    return true;
  });

/**
 * Refuses an attempt that stored no message. A later call of the attempt then
 * stores nothing. Returns false when the outbox accepted a message of the
 * attempt. Run it in one transaction.
 */
export const refuseAttempt = <R>(
  store: CounterStore<R>,
  attemptId: string,
  now: number,
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const known = yield* readAttempt(store, `${ATTEMPT}${attemptId}`);
    if (Option.isSome(known)) return known.value.state === "refused";
    yield* saveAttempt(store, attemptId, "refused", now);
    return true;
  });

/** Deletes the attempts that ended. Returns the next end of an attempt, or `undefined`. */
export const expireAttempts = <R>(
  store: CounterStore<R>,
  now: number,
): Effect.Effect<number | undefined, never, R> =>
  Effect.gen(function* () {
    const ends: Array<number> = [];
    for (const key of yield* store.keys(ATTEMPT)) {
      const attempt = yield* readAttempt(store, key);
      if (Option.isSome(attempt) && attempt.value.until > now) {
        ends.push(attempt.value.until);
      } else {
        yield* store.delete(key);
      }
    }
    return Arr.isReadonlyArrayNonEmpty(ends) ? Math.min(...ends) : undefined;
  });

/**
 * Runs the enqueue call. After a failure, it asks the outbox to refuse the
 * attempt. `neverSent` is true only when the outbox confirms the refusal.
 */
export const enqueueOrRefuse = <R>(calls: {
  readonly enqueue: Effect.Effect<void, never, R>;
  readonly refuse: Effect.Effect<boolean, never, R>;
}): Effect.Effect<void, ReportDeliveryFailed, R> =>
  calls.enqueue.pipe(
    Effect.catchCause((cause) =>
      Effect.flatMap(
        Cause.hasInterruptsOnly(cause)
          ? Effect.succeed(false)
          : Effect.catchCause(calls.refuse, () => Effect.succeed(false)),
        (neverSent) =>
          Effect.fail(new ReportDeliveryFailed({ reason: "queue_unavailable", neverSent })),
      ),
    ),
  );
