/**
 * The deploy retry of `NativeEngine` in `patches/@alchemy.run__cloudflare@2.0.0-beta.87.patch`.
 * For about one minute after a deploy, Cloudflare answers a Workflows binding call with
 * "Worker not found". `NativeEngine` retries that call. `Effect.tryPromise` puts the original
 * error in `cause`, so the check reads the `cause` chain. Before the patch, the check read only
 * the outer message and never retried (#117).
 *
 * `instanceEvent` retries for about one minute, and checks the status between attempts. That
 * status check makes one call only, so one event never retries inside a retry.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

type Instance = Cloudflare.Workflows.WorkflowInstance;

/** A call of the binding as `Workflow.ts` wraps it: a rejected promise is a defect. */
const binding = <A>(call: () => Promise<A>): Effect.Effect<A> =>
  Effect.orDie(Effect.tryPromise(call));

const runningInstance: Instance = {
  id: "ScanWorkflow-run",
  status: () => Effect.succeed({ status: "running" }),
  pause: () => Effect.void,
  resume: () => Effect.void,
  restart: () => Effect.void,
  terminate: () => Effect.void,
  delete: () => Effect.void,
  subscribe: () => Stream.empty,
  sendEvent: () => Effect.void,
};

/** A handle whose `get` rejects with each error in `failures`, then gives the instance. */
const handleFailingWith = (
  failures: ReadonlyArray<Error>,
): { readonly handle: Cloudflare.Workflows.WorkflowHandle; readonly calls: () => number } => {
  let calls = 0;
  const handle: Cloudflare.Workflows.WorkflowHandle = {
    Type: "Cloudflare.Workflow",
    name: "NativeEngine",
    workflowName: "native-engine",
    create: () => Effect.die(new Error("create is not part of this test")),
    createBatch: () => Effect.die(new Error("createBatch is not part of this test")),
    get: () =>
      binding(() => {
        const failure = failures[calls];
        calls += 1;
        return failure === undefined ? Promise.resolve(runningInstance) : Promise.reject(failure);
      }),
    deleteBatch: () => Effect.die(new Error("deleteBatch is not part of this test")),
  };
  return { handle, calls: () => calls };
};

describe("NativeEngine deploy retry", () => {
  it.live("retries a call while Cloudflare reports Worker not found", () =>
    Effect.gen(function* () {
      const { handle, calls } = handleFailingWith([
        new Error("Worker not found"),
        new Error("Worker not found"),
      ]);
      const status = yield* Cloudflare.Workflows.instanceStatus(handle, runningInstance.id);
      expect(status).toEqual({ status: "running" });
      expect(calls()).toBe(3);
    }),
  );

  it.live("does not retry a call that fails for another reason", () =>
    Effect.gen(function* () {
      const { handle, calls } = handleFailingWith([new Error("internal error")]);
      const exit = yield* Effect.exit(
        Cloudflare.Workflows.instanceStatus(handle, runningInstance.id),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      expect(calls()).toBe(1);
    }),
  );
});

/** A handle whose `get` always rejects as during a deploy, and an instance in `status`. */
const handleWithEventFailure = (
  get: () => Promise<Instance>,
): { readonly handle: Cloudflare.Workflows.WorkflowHandle; readonly calls: () => number } => {
  let calls = 0;
  const handle: Cloudflare.Workflows.WorkflowHandle = {
    Type: "Cloudflare.Workflow",
    name: "NativeEngine",
    workflowName: "native-engine",
    create: () => Effect.die(new Error("create is not part of this test")),
    createBatch: () => Effect.die(new Error("createBatch is not part of this test")),
    get: () =>
      binding(() => {
        calls += 1;
        return get();
      }),
    deleteBatch: () => Effect.die(new Error("deleteBatch is not part of this test")),
  };
  return { handle, calls: () => calls };
};

describe("NativeEngine instance event", () => {
  it.effect("stops after one retry budget while Cloudflare reports Worker not found", () =>
    Effect.gen(function* () {
      const { handle, calls } = handleWithEventFailure(() =>
        Promise.reject(new Error("Worker not found")),
      );
      const fiber = yield* Effect.forkChild(
        Effect.exit(
          Cloudflare.Workflows.instanceEvent(handle, runningInstance.id, { type: "interrupt" }),
        ),
      );
      // One retry budget is 35 retries, about 63 seconds.
      yield* TestClock.adjust("70 seconds");
      const exit = fiber.pollUnsafe();
      expect(exit !== undefined && Exit.isSuccess(exit) && Exit.isFailure(exit.value)).toBe(true);
      // 36 attempts. Each attempt gets the instance once to send and once to check the status.
      expect(calls()).toBe(72);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("succeeds without a retry when the instance has finished", () =>
    Effect.gen(function* () {
      const finished: Instance = {
        ...runningInstance,
        status: () => Effect.succeed({ status: "complete" }),
        sendEvent: () => Effect.die(new Error("instance is complete")),
      };
      const { handle, calls } = handleWithEventFailure(() => Promise.resolve(finished));
      yield* Cloudflare.Workflows.instanceEvent(handle, finished.id, { type: "interrupt" });
      expect(calls()).toBe(2);
    }),
  );
});
