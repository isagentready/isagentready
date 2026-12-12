/**
 * The status lookup of `NativeEngine` in `patches/@alchemy.run__cloudflare@2.0.0-beta.87.patch`.
 * A missing workflow instance gives no status. A failed status call is a defect, so
 * `ScanWorkflows.isLive` fails and `POST /api/v1/scan` answers 503. Before the patch, a
 * Workflows outage read as "not started" (#67).
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";

type Instance = Cloudflare.Workflows.WorkflowInstance;
type Status = Cloudflare.Workflows.WorkflowInstanceStatus;

/** A call of the binding as `Workflow.ts` wraps it: a rejected promise is a defect. */
const binding = <A>(call: () => Promise<A>): Effect.Effect<A> =>
  Effect.orDie(Effect.tryPromise(call));

const instanceWith = (status: () => Promise<Status>): Instance => ({
  id: "ScanWorkflow-run",
  status: () => binding(status),
  pause: () => Effect.void,
  resume: () => Effect.void,
  restart: () => Effect.void,
  terminate: () => Effect.void,
  delete: () => Effect.void,
  subscribe: () => Stream.empty,
  sendEvent: () => Effect.void,
});

const handleWith = (get: () => Promise<Instance>): Cloudflare.Workflows.WorkflowHandle => ({
  Type: "Cloudflare.Workflow",
  name: "NativeEngine",
  workflowName: "native-engine",
  create: () => Effect.die(new Error("create is not part of this test")),
  createBatch: () => Effect.die(new Error("createBatch is not part of this test")),
  get: () => binding(get),
  deleteBatch: () => Effect.die(new Error("deleteBatch is not part of this test")),
});

describe("NativeEngine instance status", () => {
  it.effect("gives the status of an instance that exists", () =>
    Effect.gen(function* () {
      const instance = instanceWith(() => Promise.resolve({ status: "running" }));
      const status = yield* Cloudflare.Workflows.instanceStatus(
        handleWith(() => Promise.resolve(instance)),
        instance.id,
      );
      expect(status).toEqual({ status: "running" });
    }),
  );

  it.effect("gives no status when Cloudflare reports instance.not_found", () =>
    Effect.gen(function* () {
      const status = yield* Cloudflare.Workflows.instanceStatus(
        handleWith(() => Promise.reject(new Error("(instance.not_found) Instance not found"))),
        "ScanWorkflow-missing",
      );
      expect(status).toBeUndefined();
    }),
  );

  it.effect("gives no status when the local binding reports instance.not_found", () =>
    Effect.gen(function* () {
      const status = yield* Cloudflare.Workflows.instanceStatus(
        handleWith(() => Promise.reject(new Error("instance.not_found"))),
        "ScanWorkflow-missing",
      );
      expect(status).toBeUndefined();
    }),
  );

  it.effect("dies when the status call fails with an error that only mentions the code", () =>
    Effect.gen(function* () {
      const message = `Unexpected token 'i', "instance.not_found" is not valid JSON`;
      const instance = instanceWith(() => Promise.reject(new SyntaxError(message)));
      const exit = yield* Effect.exit(
        Cloudflare.Workflows.instanceStatus(
          handleWith(() => Promise.resolve(instance)),
          instance.id,
        ),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );

  it.effect("dies when an error in the cause chain only mentions the code", () =>
    Effect.gen(function* () {
      const cause = new SyntaxError(`Unexpected token in "(instance.not_found) Instance"`);
      const exit = yield* Effect.exit(
        Cloudflare.Workflows.instanceStatus(
          handleWith(() => Promise.reject(new Error("status read failed", { cause }))),
          "ScanWorkflow-run",
        ),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );

  it.effect("dies when the status call fails for another reason", () =>
    Effect.gen(function* () {
      const instance = instanceWith(() => Promise.reject(new Error("internal error")));
      const exit = yield* Effect.exit(
        Cloudflare.Workflows.instanceStatus(
          handleWith(() => Promise.resolve(instance)),
          instance.id,
        ),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );

  it.effect("dies when the instance lookup fails for another reason", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Cloudflare.Workflows.instanceStatus(
          handleWith(() => Promise.reject(new Error("network connection lost"))),
          "ScanWorkflow-run",
        ),
      );
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );
});
