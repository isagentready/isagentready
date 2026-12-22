/** The outbox of the report e-mails: a failed call spends no allowance when no message can go out. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  acceptMail,
  ATTEMPT_LIFETIME_MS,
  enqueueOrRefuse,
  expireAttempts,
  refuseAttempt,
} from "../src/reportMail/attempts.ts";
import type { MailTrigger } from "../src/reportMail/reservation.ts";
import { memoryStore } from "./support/harness.ts";

const mail: MailTrigger = {
  kind: "verification",
  requestId: "request",
  leadId: "lead",
  locale: "nl",
};

/** An outbox in memory. `fail` breaks the enqueue call before or after the outbox stores the message. */
const outbox = (fail: "before" | "after" | "never", refuseFails = false) => {
  const entries = new Map<string, unknown>();
  const store = memoryStore(entries);
  const accept = (attemptId: string, now = 1_000) =>
    acceptMail(store, undefined, mail, attemptId, now);
  const lost = Effect.die("connection lost");
  return {
    store,
    accept,
    pending: () => Arr.filter([...entries.keys()], Str.startsWith("pending:")),
    send: (attemptId: string) =>
      Effect.result(
        enqueueOrRefuse({
          enqueue: Effect.gen(function* () {
            if (fail === "before") return yield* lost;
            yield* accept(attemptId);
            if (fail === "after") return yield* lost;
          }),
          refuse: refuseFails ? lost : refuseAttempt(store, attemptId, 1_000),
        }),
      ),
  };
};

const neverSent = (result: Effect.Success<ReturnType<ReturnType<typeof outbox>["send"]>>) =>
  Result.isFailure(result) ? result.failure.neverSent === true : "accepted";

describe("a failed enqueue of a report e-mail", () => {
  it.effect("refuses the message, also when the call arrives late", () =>
    Effect.gen(function* () {
      const box = outbox("before");
      expect(neverSent(yield* box.send("a"))).toBe(true);
      expect(yield* box.accept("a")).toBe(false);
      expect(box.pending()).toEqual([]);
      // A new attempt of the person sends the message.
      expect(yield* box.accept("b")).toBe(true);
      expect(box.pending()).toHaveLength(1);
    }),
  );

  it.effect("does not claim that a stored message is never sent when only the reply is lost", () =>
    Effect.gen(function* () {
      const box = outbox("after");
      expect(neverSent(yield* box.send("a"))).toBe(false);
      expect(box.pending()).toHaveLength(1);
      // The alarm started the message. The answer stays the same.
      for (const key of box.pending()) yield* box.store.delete(key);
      expect(yield* refuseAttempt(box.store, "a", 2_000)).toBe(false);
    }),
  );

  it.effect("does not claim it when the outbox gives no answer", () =>
    Effect.gen(function* () {
      expect(neverSent(yield* outbox("before", true).send("a"))).toBe(false);
    }),
  );

  it.effect("accepts one message for an attempt and forgets the attempt after its lifetime", () =>
    Effect.gen(function* () {
      const box = outbox("never");
      expect(neverSent(yield* box.send("a"))).toBe("accepted");
      expect(yield* box.accept("a", 10_000_000)).toBe(false);
      // The window of the first message is open: no new message, so the outbox can refuse the attempt.
      const first = { ...mail, issuedAt: 1_000 };
      expect(yield* acceptMail(box.store, first, mail, "b", 2_000)).toBe(false);
      expect(yield* refuseAttempt(box.store, "b", 2_000)).toBe(true);
      expect(yield* expireAttempts(box.store, 3_000)).toBe(1_000 + ATTEMPT_LIFETIME_MS);
      expect(yield* expireAttempts(box.store, 2_000 + ATTEMPT_LIFETIME_MS)).toBeUndefined();
      expect(yield* box.store.keys("attempt:")).toEqual([]);
    }),
  );
});
