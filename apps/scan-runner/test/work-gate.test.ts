/**
 * The gate of the tool and the audit runner: the answer does not wait for the hook after the work,
 * and the next work and the end of the runner do.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { makeWorkGate } from "../src/work/gate.ts";

/** A gate whose hook after the work ends when the test opens it. */
const heldGate = Effect.gen(function* () {
  const trace: Array<string> = [];
  const sent = yield* Deferred.make<void>();
  const gate = yield* makeWorkGate({
    onWorkStart: Effect.sync(() => {
      trace.push("start");
    }),
    onWorkFinish: Effect.andThen(
      Deferred.await(sent),
      Effect.sync(() => {
        trace.push("sent");
      }),
    ),
  });
  const work = (name: string) =>
    Effect.sync(() => {
      trace.push(name);
      return name;
    });
  return { gate, trace, sent, work };
});

describe("makeWorkGate", () => {
  it.live("answers before the hook after the work ends, and settled waits for that hook", () =>
    Effect.gen(function* () {
      const { gate, trace, sent, work } = yield* heldGate;
      yield* gate.settled;
      expect(yield* gate.run(work("first"))).toEqual(Option.some("first"));
      expect(yield* Effect.timeoutOption(gate.settled, "20 millis")).toEqual(Option.none());
      expect(trace).toEqual(["start", "first"]);
      yield* Deferred.succeed(sent, undefined);
      yield* gate.settled;
      expect(trace).toEqual(["start", "first", "sent"]);
    }),
  );

  it.live("holds the next work until the hook ends, and refuses a third one", () =>
    Effect.gen(function* () {
      const { gate, trace, sent, work } = yield* heldGate;
      yield* gate.run(work("first"));
      const second = yield* Effect.forkChild(gate.run(work("second")));
      yield* Effect.sleep("20 millis");
      expect(trace).toEqual(["start", "first"]);
      expect(yield* gate.run(work("third"))).toEqual(Option.none());
      yield* Deferred.succeed(sent, undefined);
      expect(yield* Fiber.join(second)).toEqual(Option.some("second"));
      expect(Arr.take(trace, 5)).toEqual(["start", "first", "sent", "start", "second"]);
    }),
  );

  it.live("runs the hook also after a defect and after an interrupt", () =>
    Effect.gen(function* () {
      let sends = 0;
      const gate = yield* makeWorkGate({
        onWorkFinish: Effect.sync(() => {
          sends += 1;
        }),
      });
      expect(Exit.isFailure(yield* Effect.exit(gate.run(Effect.die("defect"))))).toBe(true);
      yield* gate.settled;
      expect(sends).toBe(1);
      const running = yield* Effect.forkChild(gate.run(Effect.never));
      yield* Effect.sleep("20 millis");
      yield* Fiber.interrupt(running);
      yield* gate.settled;
      expect(sends).toBe(2);
    }),
  );
});
