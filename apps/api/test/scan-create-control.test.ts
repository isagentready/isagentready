/**
 * `POST /api/v1/scan` when the Durable Object of the scan does not answer.
 * The scan exists and its workflow runs, so the client gets the 202 of the
 * scan without a cancel token, not a 500 (#337).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import { ScanControl } from "../src/scans/cancel.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";

/** The defect of the RPC stub of Alchemy when the object does not answer. */
class RpcCallError extends Schema.TaggedError<RpcCallError>()("RpcCallError", {
  method: Schema.String,
}) {}

const controlWith = (register: Effect.Effect<void>): Layer.Layer<ScanControl> =>
  Layer.succeed(ScanControl, {
    registerCancelToken: () => register,
    isCancelToken: () => Effect.succeed(false),
    stop: () => Effect.void,
  });

const startRequest = (path: string): Request =>
  new Request(`${BASE}${path}`, {
    method: "POST",
    body: '{"url":"https://busy.example"}',
    headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" },
  });

/** Sends one start request for each path, in order, to one set of services. */
const startScans = (control: Layer.Layer<ScanControl>, paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    const answers = yield* Effect.forEach(paths, (path) =>
      Effect.gen(function* () {
        const response = yield* serve(startRequest(path));
        const body: unknown = yield* Effect.promise(() => response.json());
        return { response, body };
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          testServices(recorder),
          memoryRequestQuota(new Map()),
          burstLimit(open),
          faviconDoubles(),
          control,
        ),
      ),
    );
    return { answers, started: yield* Ref.get(recorder.started) };
  });

const startScan = (control: Layer.Layer<ScanControl>, path = "/api/v1/scan") =>
  Effect.map(startScans(control, [path]), ({ answers: [first], started }) => ({
    response: first?.response ?? new Response(null, { status: 599 }),
    body: first?.body,
    started,
  }));

describe("POST /api/v1/scan when the cancel token cannot be stored", () => {
  it.effect("answers 202 without a cancel token when the registration dies", () =>
    Effect.gen(function* () {
      const { response, body, started } = yield* startScan(
        controlWith(Effect.die(new RpcCallError({ method: "registerCancelToken" }))),
      );
      expect(response.status).toBe(202);
      expect(response.headers.get("retry-after")).not.toBeNull();
      expect(body).toMatchObject({ domain: "busy.example", status: "pending" });
      expect(body).not.toHaveProperty("cancel_token");
      expect(started).toHaveLength(1);
    }),
  );

  /**
   * Starts a scan whose registration waits for `wait`, then succeeds. The clock moves only
   * after the registration started, so the time before it does not count.
   */
  const startWithSlowRegistration = (wait: Effect.Effect<void>, seconds: number) =>
    Effect.gen(function* () {
      const called = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        startScan(controlWith(Effect.andThen(Deferred.succeed(called, undefined), wait))),
      );
      yield* Deferred.await(called);
      yield* TestClock.adjust(`${seconds - 1} seconds`);
      yield* TestClock.withLive(Effect.sleep("50 millis"));
      const early = fiber.pollUnsafe();
      yield* TestClock.adjust("1 second");
      const result = yield* Fiber.join(fiber);
      return { early, ...result };
    });

  it.effect("answers 202 without a cancel token when the registration does not answer", () =>
    Effect.gen(function* () {
      const { early, response, body } = yield* startWithSlowRegistration(Effect.never, 30);
      // The limit of the registration is 30 seconds: the answer comes at that time, not before.
      expect(early).toBeUndefined();
      expect(response.status).toBe(202);
      expect(body).not.toHaveProperty("cancel_token");
    }),
  );

  it.effect("keeps the cancel token of a registration that is slow but succeeds", () =>
    Effect.gen(function* () {
      // Production calls that failed took about 12 seconds. A success in 20 seconds keeps its token.
      const { response, body } = yield* startWithSlowRegistration(Effect.sleep("20 seconds"), 20);
      expect(response.status).toBe(202);
      expect(body).toHaveProperty("cancel_token");
    }),
  );

  it.effect("still gives the cancel token when the registration works", () =>
    Effect.gen(function* () {
      const { response, body } = yield* startScan(controlWith(Effect.void));
      expect(response.status).toBe(202);
      expect(body).toHaveProperty("cancel_token");
    }),
  );
});

describe("POST /internal/web/scans", () => {
  const dies = controlWith(Effect.die(new RpcCallError({ method: "registerCancelToken" })));

  it.effect("reports a created scan also when the cancel token cannot be stored (#409)", () =>
    Effect.gen(function* () {
      const { response, body, started } = yield* startScan(dies, "/internal/web/scans");
      expect(response.status).toBe(202);
      expect(body).toMatchObject({ domain: "busy.example", initiation: "created" });
      expect(body).not.toHaveProperty("cancel_token");
      expect(started).toHaveLength(1);
    }),
  );

  it.effect("reports a reused scan as active", () =>
    Effect.gen(function* () {
      const { answers, started } = yield* startScans(controlWith(Effect.void), [
        "/internal/web/scans",
        "/internal/web/scans",
      ]);
      expect(Arr.map(answers, ({ response }) => response.status)).toEqual([202, 202]);
      expect(Arr.map(answers, ({ body }) => Reflect.get(Object(body), "initiation"))).toEqual([
        "created",
        "active",
      ]);
      expect(started).toHaveLength(1);
    }),
  );

  it.effect("keeps the initiation out of the public answer", () =>
    Effect.gen(function* () {
      const { body } = yield* startScan(controlWith(Effect.void));
      expect(body).not.toHaveProperty("initiation");
    }),
  );
});
