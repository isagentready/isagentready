/**
 * The answer of a runner before the end of its stream, and the end of the container after it.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { makeRunEnding, readAhead } from "../src/scans/runnerStream.ts";

/** A container that records each destroy. */
const fakeContainer = () => {
  const trace: Array<string> = [];
  let runs = true;
  return {
    trace,
    start: () => {
      runs = true;
    },
    running: Effect.sync(() => runs),
    destroy: Effect.sync(() => {
      runs = false;
      trace.push("destroy");
    }),
  };
};

/** A stream that gives one event and ends when `end` completes. */
const eventThenWait = (end: Deferred.Deferred<void>) =>
  Stream.concat(Stream.make("result"), Stream.drain(Stream.fromEffect(Deferred.await(end))));

describe("readAhead", () => {
  it.live("gives the first event before the stream ends", () =>
    Effect.gen(function* () {
      const end = yield* Deferred.make<void>();
      const answer = yield* readAhead(eventThenWait(end));
      expect(yield* answer.first).toEqual(Option.some("result"));
      expect(yield* Effect.timeoutOption(answer.ended, "20 millis")).toEqual(Option.none());
      yield* Deferred.succeed(end, undefined);
      yield* answer.ended;
    }),
  );

  it.live("gives none for a stream without an event, and the failure of a broken stream", () =>
    Effect.gen(function* () {
      const empty = yield* readAhead(Stream.empty);
      expect(yield* empty.first).toEqual(Option.none());
      const failed = yield* readAhead(Stream.fail("broken"));
      expect(yield* Effect.exit(failed.first)).toEqual(Exit.fail("broken"));
      const died = yield* readAhead(Stream.die("defect"));
      expect(yield* Effect.exit(died.first)).toEqual(Exit.die("defect"));
    }),
  );

  it.live("keeps the first event when the stream breaks after it", () =>
    Effect.gen(function* () {
      const answer = yield* readAhead(Stream.concat(Stream.make("result"), Stream.fail("broken")));
      yield* answer.ended;
      expect(yield* answer.first).toEqual(Option.some("result"));
    }),
  );
});

describe("makeRunEnding", () => {
  it.live("destroys the container at the end of the stream, and settle waits for it", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const ending = makeRunEnding(container);
      const end = yield* Deferred.make<void>();
      yield* ending.begin(yield* readAhead(eventThenWait(end)));
      expect(yield* Effect.timeoutOption(ending.settle, "20 millis")).toEqual(Option.none());
      expect(container.trace).toEqual([]);
      yield* Deferred.succeed(end, undefined);
      yield* ending.settle;
      expect(container.trace).toEqual(["destroy"]);
    }),
  );

  it.live("destroys the container of a stream that does not end", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const ending = makeRunEnding({ ...container, endWait: "20 millis" });
      yield* ending.begin(yield* readAhead(Stream.concat(Stream.make("result"), Stream.never)));
      yield* ending.settle.pipe(Effect.timeout("5 seconds"));
      expect(container.trace).toEqual(["destroy"]);
    }),
  );

  it.live("settle tells that a destroy failed or hangs, and the next settle tries again", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      let tries = 0;
      const ending = makeRunEnding({
        running: container.running,
        destroyWait: "20 millis",
        // The first destroy fails without an effect, the second one hangs.
        destroy: Effect.suspend(() => {
          tries += 1;
          return tries === 1 ? Effect.void : tries === 2 ? Effect.never : container.destroy;
        }),
      });
      yield* ending.begin(yield* readAhead(Stream.make("result")));
      expect(yield* ending.settle).toBe(false);
      expect(yield* ending.settle).toBe(true);
      expect(tries).toBe(3);
    }),
  );

  it.live("settle destroys a container that runs without a known end", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      yield* makeRunEnding(container).settle;
      expect(container.trace).toEqual(["destroy"]);
    }),
  );

  it.live("destroys the container when the cancel of its stream hangs", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const ending = makeRunEnding({ ...container, endWait: "20 millis" });
      const hanging = Stream.concat(
        Stream.make("result"),
        Stream.fromEffect(Effect.onInterrupt(Effect.never, () => Effect.never)),
      );
      const answer = yield* readAhead(hanging);
      yield* answer.first;
      yield* ending.begin(answer);
      yield* ending.settle.pipe(Effect.timeout("2 seconds"));
      expect(container.trace).toEqual(["destroy"]);
    }),
  );

  it.live.each([
    ["fails", Effect.fail("broken")],
    ["dies", Effect.die("defect")],
    ["hangs and ignores its cancel", Effect.onInterrupt(Effect.never, () => Effect.never)],
  ] as const)("destroys the container when the call that ends the run %s", ([, ended]) =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const ending = makeRunEnding({ ...container, endWait: "20 millis" });
      yield* ending.begin({ ended });
      yield* ending.done.pipe(Effect.timeout("2 seconds"));
      expect(container.trace).toEqual(["destroy"]);
    }),
  );

  it.live("settleBegun leaves a container alone until an end began", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      let tries = 0;
      const ending = makeRunEnding({
        running: container.running,
        destroyWait: "20 millis",
        // The first two destroys take longer than the limit.
        destroy: Effect.suspend(() => {
          tries += 1;
          return tries <= 2 ? Effect.never : container.destroy;
        }),
      });
      expect(yield* ending.settleBegun).toBe(true);
      expect(tries).toBe(0);
      yield* ending.begin({ ended: Effect.void });
      // The container of the ended run still runs, so a next step must not use it.
      expect(yield* ending.settleBegun).toBe(false);
      expect(yield* ending.settleBegun).toBe(true);
      expect(container.trace).toEqual(["destroy"]);
      container.start();
      expect(yield* ending.settleBegun).toBe(true);
      expect(yield* container.running).toBe(true);
    }),
  );

  it.live("counts a stop that comes during the wait, and the stop ends that wait", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const end = yield* Deferred.make<void>();
      const ending = makeRunEnding({
        running: container.running,
        // The stream of a destroyed container ends.
        destroy: Effect.asVoid(Effect.andThen(container.destroy, Deferred.succeed(end, undefined))),
      });
      yield* ending.begin(yield* readAhead(eventThenWait(end)));
      const before = yield* ending.stops;
      const wait = yield* Effect.forkChild(ending.settle);
      yield* ending.stop;
      yield* Fiber.join(wait).pipe(Effect.timeout("2 seconds"));
      expect(yield* ending.stops).toBe(before + 1);
    }),
  );

  it.live("settle leaves no destroy that can hit the container of the next run", () =>
    Effect.gen(function* () {
      const container = fakeContainer();
      const end = yield* Deferred.make<void>();
      const ending = makeRunEnding(container);
      yield* ending.begin(yield* readAhead(eventThenWait(end)));
      yield* Deferred.succeed(end, undefined);
      yield* ending.settle;
      const before = container.trace.length;
      container.start();
      yield* Effect.sleep("20 millis");
      expect(container.trace.length).toBe(before);
      expect(yield* container.running).toBe(true);
    }),
  );
});
