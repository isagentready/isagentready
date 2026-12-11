/**
 * The instance lookup of the local Workflows binding in
 * `patches/@alchemy.run__cloudflare-runtime@2.0.0-beta.87.patch`. `alchemy dev` and
 * `pnpm test:stack` run this binding in workerd. `WorkflowBinding.get` reads the instance
 * status. Only an engine that was never started is a missing instance. Before the patch, each
 * failed status read became `instance.not_found`, so `NativeEngine` read a Workflows outage as
 * "no instance" and `ScanWorkflows.isLive` gave `false` (#119).
 *
 * The test loads the bundled worker of the installed package. A small module replaces
 * `cloudflare:workers`, and a fake engine stub answers the status read.
 */
import { pathToFileURL } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Str from "effect/String";

/** The engine sends its logs as an RPC handle, so `WorkflowHandle.status` disposes them. */
interface EngineLogs extends Disposable {
  readonly logs: ReadonlyArray<unknown>;
}

interface EngineStub {
  readonly getStatus: () => Promise<number>;
  readonly readLogs: () => Promise<EngineLogs>;
}

interface Binding {
  readonly get: (id: string) => Promise<unknown>;
}

interface BindingModule {
  readonly WorkflowBinding: new (
    ctx: unknown,
    env: {
      readonly ENGINE: {
        readonly idFromName: (name: string) => string;
        readonly get: (id: string) => EngineStub;
      };
      readonly BINDING_NAME: string;
      readonly WORKFLOW_NAME: string;
    },
  ) => Binding;
}

interface BundledWorker {
  readonly modules: Readonly<Record<string, string>>;
}

const noLogs: EngineLogs = { logs: [], [Symbol.dispose]: () => undefined };

const workersStub = `
export class RpcTarget {}
export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
`;

/**
 * The bundled worker of `@alchemy.run/cloudflare-runtime`. pnpm puts it next to
 * `@alchemy.run/cloudflare`, whose entry is `cloudflare/lib/index.js`.
 */
const bundledWorkerUrl = (): string =>
  new URL(
    "../../cloudflare-runtime/dist/core/workers/bindings/workflows/binding.worker.mjs",
    import.meta.resolve("@alchemy.run/cloudflare"),
  ).href;

/** Writes the worker modules to a scoped folder and loads the binding module in Node. */
const loadBindingModule = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "workflow-binding-" });
  const bundled: BundledWorker = yield* Effect.promise(() => import(bundledWorkerUrl()));
  const stubPath = path.join(directory, "cloudflare-workers.mjs");
  yield* fs.writeFileString(stubPath, workersStub);
  for (const [name, source] of Record.toEntries(bundled.modules)) {
    const modulePath = path.join(directory, name);
    yield* fs.makeDirectory(path.dirname(modulePath), { recursive: true });
    yield* fs.writeFileString(
      modulePath,
      Str.replaceAll('"cloudflare:workers"', `"${pathToFileURL(stubPath).href}"`)(source),
    );
  }
  const loaded: BindingModule = yield* Effect.promise(
    () => import(pathToFileURL(path.join(directory, "bindings/workflows/binding.worker.mjs")).href),
  );
  return loaded;
});

/** Gets an instance from a binding over a fake engine. The error is the message of the rejection. */
const getWith = (
  getStatus: () => Promise<number>,
  id: string,
): Effect.Effect<unknown, string, FileSystem.FileSystem | Path.Path> =>
  Effect.scoped(
    Effect.flatMap(Effect.orDie(loadBindingModule), (loaded) =>
      Effect.tryPromise({
        try: () =>
          new loaded.WorkflowBinding(
            {},
            {
              ENGINE: {
                idFromName: (name) => name,
                get: () => ({ getStatus, readLogs: () => Promise.resolve(noLogs) }),
              },
              BINDING_NAME: "SCAN_WORKFLOW",
              WORKFLOW_NAME: "scan-workflow",
            },
          ).get(id),
        catch: (error): string => (error instanceof Error ? error.message : "not an Error"),
      }),
    ),
  );

describe("local WorkflowBinding.get", () => {
  it.effect("gives the handle of an instance that exists", () =>
    Effect.gen(function* () {
      const handle = yield* getWith(() => Promise.resolve(1), "ScanWorkflow-run");
      expect(handle).toHaveProperty("id", "ScanWorkflow-run");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reports instance.not_found when the engine was never started", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        getWith(() => Promise.reject(new Error("Engine was never started")), "ScanWorkflow-gone"),
      );
      expect(error).toBe("instance.not_found");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the original error when the status read fails for another reason", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        getWith(() => Promise.reject(new Error("Network connection lost.")), "ScanWorkflow-run"),
      );
      expect(error).toBe("Network connection lost.");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the original error when it only mentions instance.not_found", () =>
    Effect.gen(function* () {
      const message = `Unexpected token 'i', "instance.not_found" is not valid JSON`;
      const error = yield* Effect.flip(
        getWith(() => Promise.reject(new SyntaxError(message)), "ScanWorkflow-run"),
      );
      expect(error).toBe(message);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
