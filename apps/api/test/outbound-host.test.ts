/**
 * The program of the outbound host object, with a runner double and memory
 * storage: one start for a burst, the warm window, the rate limit per
 * destination host, and a refusal that never reaches the runner.
 */
import { describe, expect, it } from "@effect/vitest";
import { TransportError } from "@isagentready/outbound-transport/errors";
import {
  encodeWireCall,
  encodeWireOutcome,
  type WireCall,
  type WireCallJson,
  WireOutcome,
} from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { RunnerNotReady } from "../src/scans/errors.ts";
import { startRunner } from "../src/scans/runnerStart.ts";
import { OutboundRunnerFailed } from "../src/outbound/errors.ts";
import {
  type HostSettings,
  makeOutboundHost,
  type OutboundRunnerPort,
} from "../src/outbound/host.ts";
import { outboundStart } from "../src/outbound/start.ts";
import { memoryStore } from "./support/harness.ts";

const settings: HostSettings = {
  warmMs: 30_000,
  callMarginMs: 5_000,
  readyWaitMs: 20_000,
  rate: { requests: 3, windowMs: 60_000 },
};

interface Runner {
  readonly port: OutboundRunnerPort<never>;
  readonly starts: Ref.Ref<number>;
  readonly destroys: Ref.Ref<number>;
  readonly calls: Ref.Ref<ReadonlyArray<WireCallJson>>;
}

/** A runner double. `answer` gives the outcome of each call. */
const makeRunner = (
  answer: (call: WireCallJson) => Effect.Effect<unknown, OutboundRunnerFailed> = () =>
    encodeWireOutcome({ _tag: "Response", status: 200, headers: {}, body: "", finalUrl: "x" }),
  start: Effect.Effect<void, RunnerNotReady> = Effect.void,
): Effect.Effect<Runner> =>
  Effect.gen(function* () {
    const running = yield* Ref.make(false);
    const starts = yield* Ref.make(0);
    const destroys = yield* Ref.make(0);
    const calls = yield* Ref.make<ReadonlyArray<WireCallJson>>([]);
    const port: OutboundRunnerPort<never> = {
      running: Ref.get(running),
      start: Effect.andThen(
        start,
        Effect.andThen(
          Ref.update(starts, (count) => count + 1),
          Ref.set(running, true),
        ),
      ),
      call: (call) =>
        Effect.andThen(
          Ref.update(calls, (list) => [...list, call]),
          answer(call),
        ),
      destroy: Effect.andThen(
        Ref.update(destroys, (count) => count + 1),
        Ref.set(running, false),
      ),
    };
    return { port, starts, destroys, calls };
  });

/** Memory storage with one alarm. */
const makeStorage = Effect.gen(function* () {
  const entries = new Map<string, unknown>();
  const alarm = yield* Ref.make<number | null>(null);
  return {
    entries,
    alarm,
    storage: {
      ...memoryStore(entries),
      getAlarm: Ref.get(alarm),
      setAlarm: (at: number) => Ref.set(alarm, at),
    },
  };
});

const webhook = (url = "https://hooks.example/a"): Effect.Effect<WireCallJson> =>
  encodeWireCall({
    _tag: "Request",
    url,
    method: "POST",
    options: { body: "e30=", headers: [["content-type", "application/json"]] },
  });

const decode = (value: unknown): Effect.Effect<WireOutcome> =>
  Schema.decodeUnknownEffect(WireOutcome)(value).pipe(Effect.orDie);

/** A native error with the transient marker of workerd, as its fetch throws on a lost socket. */
const transient = (error: Error): Error => Object.assign(error, { retryable: true });

/** Moves the test clock one second at a time, so a fiber that starts late still sees each step. */
const advance = (seconds: number): Effect.Effect<void> =>
  Effect.forEach(
    Arr.range(1, seconds),
    () => Effect.andThen(Effect.yieldNow, TestClock.adjust("1 second")),
    { discard: true },
  );

const failureOf = (outcome: WireOutcome): unknown =>
  outcome._tag === "RequestFailed" ? outcome.error : outcome._tag;

describe("the outbound host", () => {
  it.effect("refuses an unknown purpose and never starts the runner", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const answer = yield* host.call({ purpose: "shell", call: yield* webhook() });
      expect(failureOf(yield* decode(answer.outcome))).toEqual(
        new TransportError({ reason: "unknown_purpose" }),
      );
      const invalid = yield* host.call({ purpose: "webhook_delivery", call: { _tag: "Shell" } });
      expect(failureOf(yield* decode(invalid.outcome))).toEqual(
        new TransportError({ reason: "invalid_call" }),
      );
      expect(yield* Ref.get(runner.starts)).toBe(0);
      expect(yield* Ref.get(runner.calls)).toEqual([]);
    }),
  );

  it.effect("sends the call with the limits of the purpose to the runner", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const answer = yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
      expect(answer.startMs).not.toBeNull();
      const [sent] = yield* Ref.get(runner.calls);
      expect(sent?._tag === "Request" ? sent.options.maxRedirects : undefined).toBe(0);
      expect(sent?._tag === "Request" ? sent.options.totalTimeoutMillis : undefined).toBe(10_000);
    }),
  );

  it.effect("refuses an oversized request body before it starts a container", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const call = yield* encodeWireCall({
        _tag: "Request",
        url: "https://hooks.example/a",
        method: "POST",
        options: { body: "e30=", maxRequestBodySize: 1 },
      });
      const reply = yield* host.call({ purpose: "webhook_delivery", call });
      expect(failureOf(yield* decode(reply.outcome))).toMatchObject({
        _tag: "@isagentready/outbound-transport/RequestBodyTooLarge",
        limit: 1,
      });
      expect(yield* Ref.get(runner.starts)).toBe(0);
    }),
  );

  it.effect("starts one instance for a burst of calls", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, {
        ...settings,
        rate: { requests: 100, windowMs: 60_000 },
      });
      const call = yield* webhook();
      const answers = yield* Effect.forEach(
        Arr.range(1, 20),
        () => host.call({ purpose: "webhook_delivery", call }),
        { concurrency: "unbounded" },
      );
      expect(yield* Ref.get(runner.starts)).toBe(1);
      expect((yield* Ref.get(runner.calls)).length).toBe(20);
      expect(Arr.filter(answers, (answer) => answer.startMs !== null).length).toBe(1);
      const stats = yield* host.stats;
      expect(stats.starts.length).toBe(1);
      expect(stats.calls.length).toBe(20);
    }),
  );

  it.effect("keeps the instance warm for the warm window, then destroys it", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage, alarm } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
      expect(yield* Ref.get(alarm)).toBe(30_000);
      yield* TestClock.adjust("20 seconds");
      yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
      expect(yield* Ref.get(alarm)).toBe(50_000);
      // An early alarm finds the window still open and moves the alarm.
      yield* TestClock.adjust("15 seconds");
      yield* host.alarm;
      expect(yield* Ref.get(runner.destroys)).toBe(0);
      expect(yield* Ref.get(alarm)).toBe(50_000);
      yield* TestClock.adjust("15 seconds");
      yield* host.alarm;
      expect(yield* Ref.get(runner.destroys)).toBe(1);
      // The next call starts a new instance.
      yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
      expect(yield* Ref.get(runner.starts)).toBe(2);
    }),
  );

  it.effect("starts a fresh instance when a call arrives during idle shutdown", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner(() => encodeWireOutcome({ _tag: "Valid" }));
      const { storage } = yield* makeStorage;
      const stopping = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const host = yield* makeOutboundHost(
        {
          ...runner.port,
          destroy: Effect.gen(function* () {
            yield* Deferred.succeed(stopping, undefined);
            yield* Deferred.await(stopped);
            yield* runner.port.destroy;
          }),
        },
        storage,
        settings,
      );
      const request = {
        purpose: "channel_check",
        call: yield* encodeWireCall({
          _tag: "ValidateUrl",
          url: "https://hooks.example/",
          options: {},
        }),
      };
      yield* host.call(request);
      yield* TestClock.adjust("31 seconds");
      const alarm = yield* Effect.forkChild(host.alarm);
      yield* Deferred.await(stopping);
      const next = yield* Effect.forkChild(host.call(request), { startImmediately: true });
      yield* Deferred.succeed(stopped, undefined);
      yield* Fiber.join(alarm);
      const answer = yield* Fiber.join(next);
      expect((yield* decode(answer.outcome))._tag).toBe("Valid");
      expect(yield* Ref.get(runner.starts)).toBe(2);
      expect(yield* runner.port.running).toBe(true);
    }),
  );

  it.effect("never destroys the instance during a call", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner((call) =>
        Effect.andThen(
          Effect.sleep("40 seconds"),
          encodeWireOutcome({
            _tag: "Response",
            status: 200,
            headers: {},
            body: "",
            finalUrl: call.url,
          }),
        ),
      );
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, {
        ...settings,
        warmMs: 1_000,
        callMarginMs: 60_000,
      });
      const fiber = yield* Effect.forkChild(
        host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* TestClock.adjust("2 seconds");
      yield* host.alarm;
      expect(yield* Ref.get(runner.destroys)).toBe(0);
      yield* TestClock.adjust("40 seconds");
      const answer = yield* Fiber.join(fiber);
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
    }),
  );

  it.effect("shares the last destination slots between concurrent calls", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const call = yield* webhook();
      const results = yield* Effect.forEach(
        Arr.range(1, 6),
        () => host.call({ purpose: "webhook_delivery", call }),
        { concurrency: "unbounded" },
      );
      const answers = yield* Effect.forEach(results, (result) => decode(result.outcome));
      expect(Arr.filter(answers, (answer) => answer._tag === "Response")).toHaveLength(3);
      expect(
        Arr.map(
          Arr.filter(answers, (answer) => answer._tag === "RequestFailed"),
          failureOf,
        ),
      ).toEqual(Arr.replicate(new TransportError({ reason: "rate_limited" }), 3));
    }),
  );

  it.effect("limits the requests per destination host across all callers", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage, entries } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const outcomes = yield* Effect.forEach(Arr.range(1, 4), () =>
        Effect.flatMap(webhook("https://Hooks.Example./a"), (call) =>
          Effect.flatMap(host.call({ purpose: "webhook_delivery", call }), (answer) =>
            decode(answer.outcome),
          ),
        ),
      );
      expect(Arr.map(outcomes, (outcome) => outcome._tag)).toEqual([
        "Response",
        "Response",
        "Response",
        "RequestFailed",
      ]);
      expect(failureOf(outcomes[3] ?? { _tag: "Valid" })).toEqual(
        new TransportError({ reason: "rate_limited" }),
      );
      expect((yield* Ref.get(runner.calls)).length).toBe(3);
      // Another host has its own window.
      const other = yield* host.call({
        purpose: "webhook_delivery",
        call: yield* webhook("https://other.example/a"),
      });
      expect((yield* decode(other.outcome))._tag).toBe("Response");
      // A URL check sends no request to the host and spends no slot.
      const check = yield* host.call({
        purpose: "channel_check",
        call: yield* encodeWireCall({
          _tag: "ValidateUrl",
          url: "https://hooks.example/a",
          options: {},
        }),
      });
      expect((yield* Ref.get(runner.calls)).length).toBe(5);
      expect(check.outcome).toBeDefined();
      // The next window allows the host again, and the alarm deletes the old window.
      yield* TestClock.adjust("60 seconds");
      const next = yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
      expect((yield* decode(next.outcome))._tag).toBe("Response");
      yield* TestClock.adjust("40 seconds");
      yield* host.alarm;
      expect(Arr.filter(Arr.fromIterable(entries.keys()), Str.startsWith("host:0:"))).toEqual([]);
    }),
  );

  it.effect("answers a retryable failure when no runner starts or a call hangs", () =>
    Effect.gen(function* () {
      const { storage } = yield* makeStorage;
      const down = yield* makeRunner(
        undefined,
        Effect.fail(new RunnerNotReady({ reason: "no instance" })),
      );
      const hostDown = yield* makeOutboundHost(down.port, storage, {
        ...settings,
        readyWaitMs: 3_000,
      });
      const fiber = yield* Effect.forkChild(
        hostDown.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(5);
      const refused = yield* Fiber.join(fiber);
      expect(failureOf(yield* decode(refused.outcome))).toEqual(
        new TransportError({ reason: "unavailable" }),
      );
      // The failed start is its own entry, apart from the starts and the calls.
      expect(yield* hostDown.stats).toEqual({ starts: [], failedStarts: [3_000], calls: [] });

      const hanging = yield* makeRunner(() => Effect.never);
      const hostHanging = yield* makeOutboundHost(hanging.port, storage, settings);
      const slow = yield* Effect.forkChild(
        hostHanging.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(16);
      expect(failureOf(yield* decode((yield* Fiber.join(slow)).outcome))).toEqual(
        new TransportError({ reason: "unavailable" }),
      );

      const broken = yield* makeRunner(() =>
        Effect.fail(new OutboundRunnerFailed({ reason: "connection reset" })),
      );
      const hostBroken = yield* makeOutboundHost(broken.port, storage, settings);
      const failed = yield* hostBroken.call({
        purpose: "webhook_delivery",
        call: yield* webhook("https://third.example/a"),
      });
      expect(failureOf(yield* decode(failed.outcome))).toEqual(
        new TransportError({ reason: "unavailable" }),
      );
    }),
  );

  it.effect("serves the call after a slow start when the start wait allows it", () =>
    Effect.gen(function* () {
      const { storage } = yield* makeStorage;
      const slow = yield* makeRunner(undefined, Effect.sleep("25 seconds"));
      const host = yield* makeOutboundHost(slow.port, storage, {
        ...settings,
        readyWaitMs: 90_000,
      });
      const fiber = yield* Effect.forkChild(
        host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(26);
      const answer = yield* Fiber.join(fiber);
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
      expect(answer.startMs).toBe(25_000);
      expect((yield* host.stats).failedStarts).toEqual([]);
    }),
  );

  it.effect("serves the call when the runner program answers after 35 s of a 90 s wait", () =>
    Effect.gen(function* () {
      const { storage } = yield* makeStorage;
      const running = yield* Ref.make(false);
      const starts = yield* Ref.make(0);
      const destroy = Ref.set(running, false);
      const slowSettings = { ...settings, readyWaitMs: 90_000 };
      // Only the program of the container is slow: the start itself answers at once.
      const container = {
        start: () => Ref.update(starts, (count) => count + 1),
        ready: () => Effect.sleep("35 seconds"),
      };
      const port: OutboundRunnerPort<never> = {
        running: Ref.get(running),
        start: Effect.andThen(
          outboundStart(container, destroy, slowSettings),
          Ref.set(running, true),
        ),
        call: () =>
          encodeWireOutcome({
            _tag: "Response",
            status: 200,
            headers: {},
            body: "",
            finalUrl: "x",
          }),
        destroy,
      };
      const host = yield* makeOutboundHost(port, storage, slowSettings);
      const fiber = yield* Effect.forkChild(
        host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(40);
      const answer = yield* Fiber.join(fiber);
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
      expect(answer.startMs).toBe(35_000);
      expect(yield* Ref.get(starts)).toBe(1);
    }),
  );

  it.effect("keeps a slow instance while its port does not answer for 85 s of a 90 s wait", () =>
    Effect.gen(function* () {
      const { storage } = yield* makeStorage;
      const running = yield* Ref.make(false);
      const starts = yield* Ref.make(0);
      const destroys = yield* Ref.make(0);
      const startedAt = yield* Ref.make(0);
      const slowSettings = { ...settings, readyWaitMs: 90_000 };
      const destroy = Effect.andThen(
        Ref.update(destroys, (count) => count + 1),
        Ref.set(running, false),
      );
      // As the container handle of Alchemy: one ready question probes the port for about
      // 20 s. Then the RPC stub fails with a ContainerError cause while the instance still runs.
      const container = {
        start: () =>
          Effect.gen(function* () {
            yield* Ref.update(starts, (count) => count + 1);
            yield* Ref.set(startedAt, yield* Clock.currentTimeMillis);
          }),
        ready: () =>
          Effect.gen(function* () {
            const openAt = (yield* Ref.get(startedAt)) + 85_000;
            const now = yield* Clock.currentTimeMillis;
            yield* Effect.sleep(Math.min(20_000, Math.max(0, openAt - now)));
            if ((yield* Clock.currentTimeMillis) < openAt) {
              return yield* Effect.fail({
                _tag: "RpcCallError",
                message: "port is not ready",
                cause: { _tag: "ContainerError" },
              });
            }
            return true;
          }),
      };
      const port: OutboundRunnerPort<never> = {
        running: Ref.get(running),
        start: Effect.andThen(
          outboundStart(container, destroy, slowSettings),
          Ref.set(running, true),
        ),
        call: () =>
          encodeWireOutcome({
            _tag: "Response",
            status: 200,
            headers: {},
            body: "",
            finalUrl: "x",
          }),
        destroy,
      };
      const host = yield* makeOutboundHost(port, storage, slowSettings);
      const fiber = yield* Effect.forkChild(
        host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(92);
      const answer = yield* Fiber.join(fiber);
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
      expect(yield* Ref.get(starts)).toBe(1);
      expect(yield* Ref.get(destroys)).toBe(0);
    }),
  );

  it.effect("asks a running instance again only for a port that does not answer yet", () =>
    Effect.gen(function* () {
      const rpc = (cause: unknown) => ({ _tag: "RpcCallError", message: "ready", cause });
      const httpError = (reason: string) => ({ _tag: "HttpClientError", reason: { _tag: reason } });
      const decodeError = (cause: Error) => ({
        _tag: "HttpClientError",
        reason: { _tag: "DecodeError", cause },
      });
      const cases = [
        ["port not open", rpc({ _tag: "ContainerError" }), true],
        ["connection refused", rpc(httpError("TransportError")), true],
        ["direct connection reset", httpError("TransportError"), true],
        ["socket closed in the body", rpc(decodeError(transient(new Error("lost")))), true],
        ["truncated JSON after HTTP 200", rpc(httpError("DecodeError")), false],
        ["broken JSON of the program", rpc(decodeError(new SyntaxError("JSON"))), false],
        ["direct decode error", httpError("DecodeError"), false],
        ["HTTP 500 of the program", rpc("HTTP 500"), false],
        ["crashed container", rpc({ _tag: "ContainerCrashedError" }), false],
      ] as const;
      const outcomes = yield* Effect.forEach(cases, ([name, error]) =>
        Effect.gen(function* () {
          const asks = yield* Ref.make(0);
          const destroys = yield* Ref.make(0);
          const fiber = yield* Effect.forkChild(
            Effect.result(
              startRunner(
                {
                  start: () => Effect.void,
                  ready: () =>
                    Effect.flatMap(
                      Ref.updateAndGet(asks, (count) => count + 1),
                      (count) => (count === 1 ? Effect.fail(error) : Effect.succeed(true)),
                    ),
                },
                Ref.update(destroys, (count) => count + 1),
                { readyTimeoutMs: 90_000 },
              ),
            ),
          );
          yield* advance(2);
          const result = yield* Fiber.join(fiber);
          return {
            name,
            served: result._tag === "Success",
            asks: yield* Ref.get(asks),
            destroys: yield* Ref.get(destroys),
          };
        }),
      );
      expect(outcomes).toEqual(
        Arr.map(cases, ([name, , retried]) =>
          retried
            ? { name, served: true, asks: 2, destroys: 0 }
            : { name, served: false, asks: 1, destroys: 1 },
        ),
      );
    }),
  );

  it.effect("asks a running instance again after a native connection reset", () =>
    Effect.gen(function* () {
      // The fetch adapter of Alchemy turns a rejected native fetch into a defect.
      const cases = [
        ["workerd connection lost", transient(new Error("Network connection lost.")), true],
        ["transient type error", transient(new TypeError("Network connection lost.")), true],
        ["Node fetch failure", new TypeError("fetch failed"), false],
        ["other type error", new TypeError("x is not a function"), false],
        ["same message without the marker", new Error("Network connection lost."), false],
      ] as const;
      const outcomes = yield* Effect.forEach(cases, ([name, defect]) =>
        Effect.gen(function* () {
          const asks = yield* Ref.make(0);
          const destroys = yield* Ref.make(0);
          const fiber = yield* Effect.forkChild(
            Effect.exit(
              startRunner(
                {
                  start: () => Effect.void,
                  ready: () =>
                    Effect.flatMap(
                      Ref.updateAndGet(asks, (count) => count + 1),
                      (count) => (count === 1 ? Effect.die(defect) : Effect.succeed(true)),
                    ),
                },
                Ref.update(destroys, (count) => count + 1),
                { readyTimeoutMs: 90_000 },
              ),
            ),
          );
          yield* advance(2);
          const exit = yield* Fiber.join(fiber);
          return {
            name,
            exit: exit._tag,
            asks: yield* Ref.get(asks),
            destroys: yield* Ref.get(destroys),
          };
        }),
      );
      expect(outcomes).toEqual(
        Arr.map(cases, ([name, , retried]) =>
          retried
            ? { name, exit: "Success", asks: 2, destroys: 0 }
            : { name, exit: "Failure", asks: 1, destroys: 0 },
        ),
      );
    }),
  );

  it.effect("keeps an interruption of the readiness RPC an interruption", () =>
    Effect.gen(function* () {
      const asks = yield* Ref.make(0);
      const exit = yield* Effect.exit(
        startRunner(
          {
            start: () => Effect.void,
            ready: () =>
              Effect.andThen(
                Ref.update(asks, (count) => count + 1),
                Effect.interrupt,
              ),
          },
          Effect.void,
          { readyTimeoutMs: 90_000 },
        ),
      );
      expect(exit._tag === "Failure" && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(yield* Ref.get(asks)).toBe(1);
    }),
  );

  it.effect("replaces an instance whose program answers with broken JSON", () =>
    Effect.gen(function* () {
      const { storage } = yield* makeStorage;
      const running = yield* Ref.make(false);
      const starts = yield* Ref.make(0);
      const destroys = yield* Ref.make(0);
      const slowSettings = { ...settings, readyWaitMs: 90_000 };
      const destroy = Effect.andThen(
        Ref.update(destroys, (count) => count + 1),
        Ref.set(running, false),
      );
      const container = {
        start: () => Ref.update(starts, (count) => count + 1),
        // The first instance answers HTTP 200 with truncated JSON. The next instance works.
        ready: () =>
          Effect.flatMap(Ref.get(starts), (count) =>
            count === 1
              ? Effect.fail({
                  _tag: "RpcCallError",
                  message: "ready",
                  cause: { _tag: "HttpClientError", reason: { _tag: "DecodeError" } },
                })
              : Effect.succeed(true),
          ),
      };
      const port: OutboundRunnerPort<never> = {
        running: Ref.get(running),
        start: Effect.andThen(
          outboundStart(container, destroy, slowSettings),
          Ref.set(running, true),
        ),
        call: () =>
          encodeWireOutcome({
            _tag: "Response",
            status: 200,
            headers: {},
            body: "",
            finalUrl: "x",
          }),
        destroy,
      };
      const host = yield* makeOutboundHost(port, storage, slowSettings);
      const fiber = yield* Effect.forkChild(
        host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
      );
      yield* advance(3);
      const answer = yield* Fiber.join(fiber);
      expect((yield* decode(answer.outcome))._tag).toBe("Response");
      expect(yield* Ref.get(starts)).toBe(2);
      expect(yield* Ref.get(destroys)).toBeGreaterThanOrEqual(1);
    }),
  );

  it.effect("destroys an instance that exits while the host waits for its port", () =>
    Effect.gen(function* () {
      const starts = yield* Ref.make(0);
      const destroys = yield* Ref.make(0);
      const container = {
        start: () => Ref.update(starts, (count) => count + 1),
        ready: () => Effect.fail({ _tag: "ContainerCrashedError", message: "the process exited" }),
      };
      const result = yield* Effect.result(
        startRunner(
          container,
          Ref.update(destroys, (count) => count + 1),
          { readyTimeoutMs: 90_000 },
        ),
      );
      expect(result._tag).toBe("Failure");
      expect(yield* Ref.get(destroys)).toBe(1);
    }),
  );

  it.effect("answers a refused URL check with the error of a URL check", () =>
    Effect.gen(function* () {
      const runner = yield* makeRunner();
      const { storage } = yield* makeStorage;
      const host = yield* makeOutboundHost(runner.port, storage, settings);
      const calls: ReadonlyArray<WireCall> = [
        { _tag: "ResolveDestination", url: "https://hooks.example/", options: {} },
        { _tag: "TcpReachable", url: "https://hooks.example/", options: {} },
        { _tag: "ValidateUrl", url: "ftp://hooks.example/", options: {} },
      ];
      const outcomes = yield* Effect.forEach(calls, (call) =>
        Effect.flatMap(encodeWireCall(call), (json) =>
          Effect.flatMap(host.call({ purpose: "channel_check", call: json }), (answer) =>
            decode(answer.outcome),
          ),
        ),
      );
      expect(outcomes).toEqual([
        {
          _tag: "DestinationFailed",
          error: expect.objectContaining({
            _tag: "@isagentready/outbound-transport/DnsResolutionFailed",
          }),
        },
        { _tag: "Reachable", reachable: false },
        {
          _tag: "DestinationFailed",
          error: expect.objectContaining({
            _tag: "@isagentready/outbound-transport/InvalidScheme",
          }),
        },
      ]);
      expect(yield* Ref.get(runner.calls)).toEqual([]);
    }),
  );

  it.effect(
    "updates the warm timestamp before releasing in-flight so an alarm cannot destroy it",
    () =>
      Effect.gen(function* () {
        const runner = yield* makeRunner();
        const { storage, entries } = yield* makeStorage;
        const touchEntered = yield* Deferred.make<void>();
        const releaseTouch = yield* Deferred.make<void>();
        const writes = yield* Ref.make(0);
        const gatedStorage = {
          ...storage,
          put: (key: string, value: unknown) =>
            Effect.gen(function* () {
              if (key === "warm:last") {
                const count = yield* Ref.updateAndGet(writes, (n) => n + 1);
                if (count === 2) {
                  yield* Deferred.succeed(touchEntered, undefined);
                  yield* Deferred.await(releaseTouch);
                }
              }
              yield* storage.put(key, value);
            }),
        };
        const host = yield* makeOutboundHost(runner.port, gatedStorage, settings);
        yield* host.call({ purpose: "webhook_delivery", call: yield* webhook() });
        // Age the previous last-call timestamp past the warm window without triggering alarm yet.
        yield* TestClock.adjust("31 seconds");
        const second = yield* Effect.forkChild(
          host.call({ purpose: "webhook_delivery", call: yield* webhook() }),
        );
        yield* Deferred.await(touchEntered);
        // Alarm fires after send finishes its RPC, while touch is still writing LAST_CALL_KEY.
        yield* host.alarm;
        expect(yield* Ref.get(runner.destroys)).toBe(0);
        yield* Deferred.succeed(releaseTouch, undefined);
        yield* Fiber.join(second);
        expect(entries.get("warm:last")).toBe(31_000);
      }),
  );

  it.effect("passes the requested V8 heap limit to startRunner", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([]);
      const container = {
        start: (options: {
          readonly enableInternet: boolean;
          readonly env: Record<string, string>;
        }) => Ref.update(seen, (all) => [...all, options.env["NODE_OPTIONS"] ?? ""]),
        ready: () => Effect.void,
      };
      yield* startRunner(container, Effect.void);
      yield* startRunner(container, Effect.void, { maxOldSpaceSizeMb: 128 });
      expect(yield* Ref.get(seen)).toEqual([
        "--max-old-space-size=256",
        "--max-old-space-size=128",
      ]);
    }),
  );
});
