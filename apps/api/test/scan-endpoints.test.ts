/**
 * The scan endpoints of API v1 through the frame: the start, the poll and the
 * cancel of a scan, with the status and the error code of each answer.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import { jsonText } from "../src/http/frame/json.ts";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import { defaultScanLimits, ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";
import { fieldsOf, textOf } from "./support/mcp-views.ts";

const services = (recorder: Recorder, open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body(recorder).pipe(Effect.provide(services(recorder, open)));
  });

const send = (method: string, path: string, body?: unknown, token?: string) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`https://api.example${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.9",
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
        ...(body === undefined ? {} : { body: jsonText(body) }),
      }),
    );
    const json: unknown = yield* Effect.promise(() => response.json());
    return { status: response.status, headers: response.headers, body: fieldsOf(json) };
  });

const start = (url: string) => send("POST", "/api/v1/scan", { url });

const started = (domain: string) =>
  Effect.map(start(`https://${domain}`), ({ body, status }) => {
    expect(status).toBe(202);
    return { id: textOf(body["id"]), token: textOf(body["cancel_token"]) };
  });

describe("POST /api/v1/scan", () => {
  it.effect("answers 422 for a private host, and starts nothing", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const refused = yield* start("http://127.0.0.1");
        expect(refused).toMatchObject({ status: 422, body: { error: "validation_error" } });
        expect(yield* Ref.get(recorder.started)).toEqual([]);
      }),
    ),
  );

  it.effect("answers 429 with the time to wait when the client has no scans left", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        const refused = yield* start("https://site.example.com").pipe(
          Effect.provideService(ScanQuota, {
            ...quota,
            consume: () => Effect.succeed({ _tag: "Denied" as const, retryAfterSeconds: 120 }),
          }),
        );
        expect(refused).toMatchObject({
          status: 429,
          body: { error: "rate_limited", retry_after: 120 },
        });
        expect(refused.headers.get("retry-after")).toBe("120");
        expect(refused.headers.get("ratelimit-limit")).toBe(
          String(defaultScanLimits.scansPerIpPerHour),
        );
        expect(yield* Ref.get(recorder.started)).toEqual([]);
      }),
    ),
  );
});

describe("GET /api/v1/scan/{domain}", () => {
  const poll = send("GET", "/api/v1/scan/site.example.com");

  it.effect("answers 202 while the scan waits and runs, and 404 after it failed", () =>
    run(() =>
      Effect.gen(function* () {
        expect(yield* poll).toMatchObject({ status: 404, body: { error: "not_found" } });
        const { id } = yield* started("site.example.com");
        const scanning = yield* Scanning;
        const pending = yield* poll;
        expect(pending).toMatchObject({ status: 202, body: { status: "pending" } });
        expect(Number(pending.headers.get("retry-after"))).toBeGreaterThan(0);
        yield* scanning.markRunning(id);
        expect(yield* poll).toMatchObject({ status: 202, body: { status: "running" } });
        yield* scanning.failScan(id, "Domain not found.");
        expect(yield* poll).toMatchObject({ status: 404, body: { error: "not_found" } });
      }),
    ),
  );
});

describe("POST /api/v1/scans/{id}/cancel", () => {
  const cancel = (id: string, token?: string) =>
    send("POST", `/api/v1/scans/${id}/cancel`, undefined, token);

  it.effect("cancels a scan one time, and only with the token of that scan", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scan = yield* started("site.example.com");
        const other = yield* started("other.example.com");
        const unauthorized = { status: 401, body: { error: "unauthorized" } };
        expect(yield* cancel(scan.id)).toMatchObject(unauthorized);
        expect(yield* cancel(scan.id, other.token)).toMatchObject(unauthorized);
        expect(yield* Ref.get(recorder.stopped)).toEqual([]);
        expect(yield* cancel(scan.id, scan.token)).toMatchObject({
          status: 200,
          body: { id: scan.id, status: "canceled" },
        });
        expect(yield* Ref.get(recorder.stopped)).toEqual([scan.id]);
        // The open progress stream of the scan shows the cancel.
        expect(yield* Ref.get(recorder.updates)).toContainEqual({
          scanId: scan.id,
          update: { _tag: "Canceled" },
        });
        expect(yield* cancel(scan.id, scan.token)).toMatchObject({
          status: 409,
          body: { error: "not_cancelable" },
        });
        expect(yield* Ref.get(recorder.stopped)).toEqual([scan.id]);
      }),
    ),
  );

  it.effect("answers 429 over the burst limit, and does not stop the scan", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scan = yield* started("site.example.com");
        const refused = yield* cancel(scan.id, scan.token).pipe(
          Effect.provideService(ApiRateLimit, { allow: () => Effect.succeed(false) }),
        );
        expect(refused).toMatchObject({
          status: 429,
          body: { error: "rate_limited", retry_after: 60 },
        });
        expect(refused.headers.get("retry-after")).toBe("60");
        expect(yield* Ref.get(recorder.stopped)).toEqual([]);
      }),
    ),
  );

  it.effect("logs only defectLogFields without raw error message when cancel fails", () =>
    run(() =>
      Effect.gen(function* () {
        const scan = yield* started("site.example.com");
        const secretMessage = "D1 failed for alice@example.com?token=secret-cancel-token";
        const lines: Array<string> = [];
        const capture = Logger.layer([
          Logger.map(Logger.formatJson, (line) => {
            lines.push(line);
          }),
        ]);
        const failingScanning = Layer.effect(
          Scanning,
          Effect.map(Effect.service(Scanning), (scanning) => ({
            ...scanning,
            cancelScan: () =>
              Effect.fail(
                new DatabaseError({
                  operation: "scanning.cancelScan",
                  message: secretMessage,
                }),
              ),
          })),
        );
        const answer = yield* cancel(scan.id, scan.token).pipe(
          Effect.provide(Layer.merge(failingScanning, capture)),
        );
        expect(answer).toMatchObject({
          status: 503,
          body: { error: "unavailable" },
        });
        const joined = Arr.join(lines, "\n");
        expect(joined).toContain("Scan cancel failed");
        expect(joined).toContain("@isagentready/db/DatabaseError");
        expect(joined).toContain("scanning.cancelScan");
        expect(joined).not.toContain(secretMessage);
        expect(joined).not.toContain("alice@example.com");
        expect(joined).not.toContain("secret-cancel-token");
      }),
    ),
  );
});
