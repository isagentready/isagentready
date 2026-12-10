/**
 * `POST /api/v1/scan` when a quota or workflow status call dies with
 * `RpcCallError` before the scan exists. The endpoint answers 503 with
 * `Retry-After`, not 500 (#24).
 */
import { describe, expect, it } from "@effect/vitest";
import { BatchConflict } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { ScanWorkflows } from "../src/scans/initiation.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";

/** The defect of the RPC stub of Alchemy when a Durable Object does not answer. */
class RpcCallError extends Schema.TaggedError<RpcCallError>()("RpcCallError", {
  method: Schema.String,
}) {}

const startRequest = (path = "/api/v1/scan"): Request =>
  new Request(`${BASE}${path}`, {
    method: "POST",
    body: '{"url":"https://busy.example"}',
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "cf-connecting-ip": "198.51.100.9",
    },
  });

const expectUnavailable = (response: Response, body: unknown, path = "/api/v1/scan") => {
  expect(response.status).toBe(503);
  const retryAfter = response.headers.get("retry-after");
  expect(retryAfter).toMatch(/^[1-9]\d*$/);
  expect(body).toMatchObject({
    status: 503,
    error: "unavailable",
    instance: path,
    retry_after: Number(retryAfter),
  });
};

describe("POST /api/v1/scan when a pre-create RPC call fails", () => {
  it.effect("answers 503 with Retry-After when ScanQuota.consume dies", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      const quota = Layer.succeed(ScanQuota, {
        consume: () => Effect.die(new RpcCallError({ method: "consume" })),
        refund: () => Effect.void,
      });
      const response = yield* serve(startRequest()).pipe(
        Effect.provide(
          Layer.mergeAll(
            testServices(recorder),
            memoryRequestQuota(new Map()),
            burstLimit(open),
            faviconDoubles(),
            quota,
          ),
        ),
      );
      const body: unknown = yield* Effect.promise(() => response.json());
      expectUnavailable(response, body);
      expect(yield* Ref.get(recorder.started)).toHaveLength(0);
    }),
  );

  it.effect("answers 503 with Retry-After on /internal/web/scans when ScanQuota.consume dies", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      const quota = Layer.succeed(ScanQuota, {
        consume: () => Effect.die(new RpcCallError({ method: "consume" })),
        refund: () => Effect.void,
      });
      const response = yield* serve(startRequest("/internal/web/scans")).pipe(
        Effect.provide(
          Layer.mergeAll(
            testServices(recorder),
            memoryRequestQuota(new Map()),
            burstLimit(open),
            faviconDoubles(),
            quota,
          ),
        ),
      );
      const body: unknown = yield* Effect.promise(() => response.json());
      expectUnavailable(response, body, "/internal/web/scans");
      expect(yield* Ref.get(recorder.started)).toHaveLength(0);
    }),
  );

  it.effect("answers 503 with Retry-After when ScanQuota.refund dies after a batch conflict", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      const base = testServices(recorder);
      const conflictingScanning = Layer.effect(
        Scanning,
        Effect.map(Effect.service(Scanning), (scanning) => ({
          ...scanning,
          createScans: () => Effect.fail(new BatchConflict({ operation: "scanning.createScans" })),
        })),
      ).pipe(Layer.provide(base));
      const quota = Layer.succeed(ScanQuota, {
        consume: () => Effect.succeed({ _tag: "Allowed" as const }),
        refund: () => Effect.die(new RpcCallError({ method: "refund" })),
      });
      const response = yield* serve(startRequest()).pipe(
        Effect.provide(
          Layer.mergeAll(
            base,
            conflictingScanning,
            memoryRequestQuota(new Map()),
            burstLimit(open),
            faviconDoubles(),
            quota,
          ),
        ),
      );
      const body: unknown = yield* Effect.promise(() => response.json());
      expectUnavailable(response, body);
      expect(yield* Ref.get(recorder.started)).toHaveLength(0);
    }),
  );

  it.effect("answers 503 with Retry-After when ScanWorkflows.isLive dies for an active scan", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      const failIsLive = yield* Ref.make(false);
      const workflows = Layer.succeed(ScanWorkflows, {
        isLive: () =>
          Effect.flatMap(Ref.get(failIsLive), (shouldFail) =>
            shouldFail ? Effect.die(new RpcCallError({ method: "status" })) : Effect.succeed(false),
          ),
        start: (scanId) =>
          Effect.andThen(
            Ref.update(recorder.started, (ids) => [...ids, scanId]),
            Effect.void,
          ),
      });
      const layer = Layer.mergeAll(
        testServices(recorder),
        memoryRequestQuota(new Map()),
        burstLimit(open),
        faviconDoubles(),
        workflows,
      );
      const response = yield* Effect.gen(function* () {
        const first = yield* serve(startRequest());
        expect(first.status).toBe(202);
        yield* Ref.set(failIsLive, true);
        return yield* serve(startRequest());
      }).pipe(Effect.provide(layer));
      const body: unknown = yield* Effect.promise(() => response.json());
      expectUnavailable(response, body);
    }),
  );
});
