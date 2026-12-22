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

/** A call of an attempt is valid for 5 minutes. */
export const ATTEMPT_LIFETIME_MS = 300_000;

/** One attempt to enqueue a message. The outbox stores nothing for it from `expiresAt`. */
export interface MailAttempt {
  readonly id: string;
  readonly expiresAt: number;
}

/** The record of an attempt. The outbox keeps it until the attempt expires. */
const AttemptRecord = Schema.Struct({
  state: Schema.Literals(["accepted", "refused"]),
  expiresAt: Schema.Int,
});

/** The call of an attempt came after its end. The outbox cannot know if it stored a message before. */
class MailAttemptExpired extends Schema.TaggedError<MailAttemptExpired>()(
  "@isagentready/api/MailAttemptExpired",
  {},
) {}

const readAttempt = <R>(store: CounterStore<R>, key: string) =>
  Effect.map(store.get(key), Schema.decodeUnknownOption(AttemptRecord));

const saveAttempt = <R>(
  store: CounterStore<R>,
  attempt: MailAttempt,
  state: (typeof AttemptRecord.Type)["state"],
): Effect.Effect<void, never, R> =>
  store.put(`${ATTEMPT}${attempt.id}`, { state, expiresAt: attempt.expiresAt });

/**
 * Stores the message of an attempt. Returns false when the outbox stores no
 * new message: the outbox knows the attempt, or the delivery window already
 * has a message. Fails for an expired attempt. Run it in one transaction.
 */
export const acceptMail = <R>(
  store: CounterStore<R>,
  latest: Message | undefined,
  trigger: MailTrigger,
  attempt: MailAttempt | null,
  now: number,
): Effect.Effect<boolean, MailAttemptExpired, R> =>
  Effect.gen(function* () {
    if (attempt !== null) {
      if (now >= attempt.expiresAt) return yield* new MailAttemptExpired();
      if (Option.isSome(yield* readAttempt(store, `${ATTEMPT}${attempt.id}`))) return false;
    }
    const event = reserveEvent(trigger, latest, now);
    if (event === null) return false;
    yield* store.put(LATEST, event);
    yield* store.put(`${PENDING}${event.issuedAt}`, event);
    if (attempt !== null) yield* saveAttempt(store, attempt, "accepted");
    return true;
  });

/**
 * Refuses an attempt that stored no message. A later call of the attempt then
 * stores nothing. Returns false when the outbox accepted a message of the
 * attempt, or when the attempt expired and its record can be gone. Run it in
 * one transaction.
 */
export const refuseAttempt = <R>(
  store: CounterStore<R>,
  attempt: MailAttempt,
  now: number,
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const known = yield* readAttempt(store, `${ATTEMPT}${attempt.id}`);
    if (Option.isSome(known)) return known.value.state === "refused";
    if (now >= attempt.expiresAt) return false;
    yield* saveAttempt(store, attempt, "refused");
    return true;
  });

/** Deletes the records of expired attempts. Returns the next expiry, or `undefined`. */
export const expireAttempts = <R>(
  store: CounterStore<R>,
  now: number,
): Effect.Effect<number | undefined, never, R> =>
  Effect.gen(function* () {
    const ends: Array<number> = [];
    for (const key of yield* store.keys(ATTEMPT)) {
      const attempt = yield* readAttempt(store, key);
      if (Option.isSome(attempt) && attempt.value.expiresAt > now) {
        ends.push(attempt.value.expiresAt);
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
