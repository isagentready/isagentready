/**
 * The program of the audit runner host, with a runner double: which `stop`
 * ends the container that the attempts of one run share.
 */
import { describe, expect, it } from "@effect/vitest";
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { RunnerCrashed, RunnerNotReady } from "../src/scans/errors.ts";
import { AttemptReplaced, type AuditStepRequest } from "../src/siteAudits/engine.ts";
import { type AuditRunnerPort, makeAuditHost } from "../src/siteAudits/host.ts";

const done: AuditRunnerAnswer = { _tag: "Done", value: null };

/** A runner double. It records each start and each destroy. */
const makeRunner = (overrides: Partial<AuditRunnerPort<never>> = {}) => {
  const trace: Array<string> = [];
  let runs = false;
  const port: AuditRunnerPort<never> = {
    running: Effect.sync(() => runs),
    start: () =>
      Effect.sync(() => {
        runs = true;
        trace.push("start");
      }),
    call: () => Effect.succeed(done),
    finish: Effect.void,
    destroy: Effect.sync(() => {
      runs = false;
      trace.push("destroy");
    }),
    ...overrides,
  };
  return { port, trace };
};

const stepOf = (attempt: number): AuditStepRequest => ({
  runId: "run-1",
  attempt,
  step: {
    kind: "prepare",
    input: { url: "https://example.com/", maxPages: 1, version: "1", timeoutMillis: 1_000 },
  },
  deadlineMs: 1_000,
  minIntervalMs: 0,
});

/** A start that waits for `capacity` before the container runs. */
const heldStart =
  (
    port: AuditRunnerPort<never>,
    starting: Deferred.Deferred<void>,
    capacity: Deferred.Deferred<void>,
  ): AuditRunnerPort<never>["start"] =>
  (cleanUp) =>
    Deferred.succeed(starting, undefined).pipe(
      Effect.andThen(Deferred.await(capacity)),
      Effect.andThen(port.start(cleanUp)),
    );

describe("makeAuditHost", () => {
  it.live("keeps the container of attempt 2 after a late stop of attempt 1", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const host = makeAuditHost(port);
      yield* host.runStep(stepOf(1));
      yield* host.runStep(stepOf(2));
      yield* host.stop(1);
      expect(trace).toEqual(["start"]);
      expect(yield* host.runStep(stepOf(2))).toEqual(done);
      yield* host.stop(2);
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live(
    "keeps the container when attempt 2 starts its step while a stop of attempt 1 waits",
    () =>
      Effect.gen(function* () {
        const { port, trace } = makeRunner({ finish: Effect.sleep("20 millis") });
        let slow = false;
        const host = makeAuditHost({
          ...port,
          // The state of the container comes late for the second stop only.
          running: Effect.suspend(() => {
            const delay = slow ? "30 millis" : "0 millis";
            slow = false;
            return Effect.andThen(Effect.sleep(delay), port.running);
          }),
        });
        yield* host.runStep(stepOf(1));
        const first = yield* Effect.forkChild(host.stop(1));
        yield* Effect.sleep("5 millis");
        slow = true;
        const second = yield* Effect.forkChild(host.stop(1));
        yield* Effect.sleep("1 millis");
        yield* host.runStep(stepOf(2));
        yield* Fiber.join(first);
        yield* Fiber.join(second);
        expect(trace).toEqual(["start", "destroy", "start"]);
      }),
  );

  it.live("ends the container for the stop of the attempt that uses it", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const host = makeAuditHost(port);
      yield* host.runStep(stepOf(2));
      yield* host.stop(1);
      expect(trace).toEqual(["start"]);
      yield* host.stop(2);
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live("refuses a late step of attempt 1, also after the stop of attempt 2", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const host = makeAuditHost(port);
      yield* host.runStep(stepOf(2));
      expect(yield* Effect.flip(host.runStep(stepOf(1)))).toEqual(new AttemptReplaced());
      yield* host.stop(2);
      expect(yield* Effect.flip(host.runStep(stepOf(1)))).toEqual(new AttemptReplaced());
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live("keeps the container of attempt 2 when a call of attempt 1 fails late", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const inCall = yield* Deferred.make<void>();
      const crash = yield* Deferred.make<never, RunnerCrashed>();
      let calls = 0;
      const host = makeAuditHost({
        ...port,
        call: () =>
          Effect.suspend(() => {
            calls += 1;
            return calls === 1
              ? Effect.andThen(Deferred.succeed(inCall, undefined), Deferred.await(crash))
              : Effect.succeed(done);
          }),
      });
      const late = yield* Effect.forkChild(Effect.flip(host.runStep(stepOf(1))));
      yield* Deferred.await(inCall);
      yield* host.runStep(stepOf(2));
      yield* Deferred.fail(crash, new RunnerCrashed({ reason: "connection lost" }));
      expect(yield* Fiber.join(late)).toEqual(new AttemptReplaced());
      expect(trace).toEqual(["start"]);
    }),
  );

  it.live("leaves no container behind when the stop comes during the start", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const starting = yield* Deferred.make<void>();
      const capacity = yield* Deferred.make<void>();
      const host = makeAuditHost({
        ...port,
        start: heldStart(port, starting, capacity),
      });
      const step = yield* Effect.forkChild(Effect.exit(host.runStep(stepOf(3))));
      yield* Deferred.await(starting);
      yield* host.stop(3);
      yield* Deferred.succeed(capacity, undefined);
      yield* Fiber.join(step);
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live("leaves no container of attempt 2 behind when the stop of attempt 3 comes first", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const starting = yield* Deferred.make<void>();
      const capacity = yield* Deferred.make<void>();
      const host = makeAuditHost({ ...port, start: heldStart(port, starting, capacity) });
      const step = yield* Effect.forkChild(Effect.exit(host.runStep(stepOf(2))));
      yield* Deferred.await(starting);
      yield* host.stop(3);
      yield* Deferred.succeed(capacity, undefined);
      yield* Fiber.join(step);
      yield* host.stop(2);
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live("cleans up a start of attempt 2 that fails after the stop of attempt 3", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const starting = yield* Deferred.make<void>();
      const capacity = yield* Deferred.make<void>();
      const held = heldStart(port, starting, capacity);
      const host = makeAuditHost({
        ...port,
        start: (cleanUp) =>
          held(cleanUp).pipe(
            Effect.andThen(new RunnerNotReady({ reason: "no answer" })),
            Effect.tapError(() => cleanUp),
          ),
      });
      const step = yield* Effect.forkChild(Effect.exit(host.runStep(stepOf(2))));
      yield* Deferred.await(starting);
      yield* host.stop(3);
      yield* Deferred.succeed(capacity, undefined);
      yield* Fiber.join(step);
      expect(trace).toEqual(["start", "destroy"]);
    }),
  );

  it.live("keeps the container of attempt 2 when the start of attempt 1 fails late", () =>
    Effect.gen(function* () {
      const { port, trace } = makeRunner();
      const starting = yield* Deferred.make<void>();
      const noAnswer = yield* Deferred.make<never, RunnerNotReady>();
      const host = makeAuditHost({
        ...port,
        // The container runs, but its program does not answer attempt 1.
        start: (cleanUp) =>
          port.start(cleanUp).pipe(
            Effect.andThen(Deferred.succeed(starting, undefined)),
            Effect.andThen(Deferred.await(noAnswer)),
            Effect.tapError(() => cleanUp),
          ),
      });
      const late = yield* Effect.forkChild(Effect.flip(host.runStep(stepOf(1))));
      yield* Deferred.await(starting);
      yield* host.runStep(stepOf(2));
      yield* Deferred.fail(noAnswer, new RunnerNotReady({ reason: "no answer" }));
      expect(yield* Fiber.join(late)).toEqual(new AttemptReplaced());
      expect(trace).toEqual(["start"]);
    }),
  );

  it.live("refuses a late answer for attempt 1", () =>
    Effect.gen(function* () {
      const { port } = makeRunner();
      const inCall = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<AuditRunnerAnswer>();
      let calls = 0;
      const host = makeAuditHost({
        ...port,
        call: () =>
          Effect.suspend(() => {
            calls += 1;
            return calls === 1
              ? Effect.andThen(Deferred.succeed(inCall, undefined), Deferred.await(answer))
              : Effect.succeed(done);
          }),
      });
      const late = yield* Effect.forkChild(Effect.flip(host.runStep(stepOf(1))));
      yield* Deferred.await(inCall);
      yield* host.runStep(stepOf(2));
      yield* Deferred.succeed(answer, { _tag: "InvalidAuditUrl" });
      expect(yield* Fiber.join(late)).toEqual(new AttemptReplaced());
    }),
  );

  describe("with a Worker of an earlier version, which sends no attempt", () => {
    const { attempt: _, ...oldStep } = stepOf(1);

    it.live("runs its retry, and ends the container for its stop", () =>
      Effect.gen(function* () {
        const { port, trace } = makeRunner();
        const host = makeAuditHost(port);
        yield* host.runStep(stepOf(1));
        yield* host.stop(1);
        expect(yield* host.runStep(oldStep)).toEqual(done);
        yield* host.stop();
        expect(trace).toEqual(["start", "destroy", "start", "destroy"]);
      }),
    );

    it.live("ends the container of its retry when no stop of attempt 1 came", () =>
      Effect.gen(function* () {
        const { port, trace } = makeRunner();
        let calls = 0;
        const host = makeAuditHost({
          ...port,
          call: () =>
            Effect.suspend(() => {
              calls += 1;
              return calls === 1
                ? Effect.fail(new RunnerCrashed({ reason: "hostile page" }))
                : Effect.succeed(done);
            }),
        });
        yield* Effect.exit(host.runStep(stepOf(1)));
        expect(yield* host.runStep(oldStep)).toEqual(done);
        yield* host.stop();
        expect(trace).toEqual(["start", "destroy", "start", "destroy"]);
      }),
    );

    it.effect.each([
      { name: "its start after a late stop of attempt 1", request: oldStep, late: 1 },
      { name: "the start of attempt 2 after its late stop", request: stepOf(2), late: undefined },
    ])("goes on with $name", ({ request, late }) =>
      Effect.gen(function* () {
        const { port, trace } = makeRunner();
        const starting = yield* Deferred.make<void>();
        const capacity = yield* Deferred.make<void>();
        const host = makeAuditHost({ ...port, start: heldStart(port, starting, capacity) });
        const step = yield* Effect.forkChild(host.runStep(request));
        yield* Deferred.await(starting);
        yield* host.stop(late);
        yield* Deferred.succeed(capacity, undefined);
        expect(yield* Fiber.join(step)).toEqual(done);
        expect(trace).toEqual(["start"]);
      }),
    );

    it.live("ends its container for the stop of a numbered attempt", () =>
      Effect.gen(function* () {
        const { port, trace } = makeRunner();
        const host = makeAuditHost(port);
        yield* host.runStep(oldStep);
        yield* host.stop(3);
        expect(trace).toEqual(["start", "destroy"]);
      }),
    );

    it.live("gives it its answer after a step of attempt 2, and never a refusal", () =>
      Effect.gen(function* () {
        const { port } = makeRunner();
        const inCall = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<AuditRunnerAnswer>();
        let calls = 0;
        const host = makeAuditHost({
          ...port,
          call: () =>
            Effect.suspend(() => {
              calls += 1;
              return calls === 1
                ? Effect.andThen(Deferred.succeed(inCall, undefined), Deferred.await(answer))
                : Effect.succeed(done);
            }),
        });
        const late = yield* Effect.forkChild(host.runStep(oldStep));
        yield* Deferred.await(inCall);
        yield* host.runStep(stepOf(2));
        yield* Deferred.succeed(answer, done);
        expect(yield* Fiber.join(late)).toEqual(done);
      }),
    );
  });
});
