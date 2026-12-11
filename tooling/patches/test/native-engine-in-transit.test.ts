/**
 * The deploy retry of `NativeEngine` in `patches/@alchemy.run__cloudflare@2.0.0-beta.87.patch`.
 * For about one minute after a deploy, Cloudflare answers a Workflows binding call with
 * "Worker not found". `NativeEngine` retries that call. `Effect.tryPromise` puts the original
 * error in `cause`, so the check reads the `cause` chain. Before the patch, the check read only
 * the outer message and never retried (#117).
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";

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
