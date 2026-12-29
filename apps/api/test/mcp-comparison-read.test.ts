/**
 * Tests for the read-only `get_comparison_results` MCP tool:
 * returns stored comparisons, reports running or not_found states without
 * starting scans, and consumes no scan burst or hourly quota.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";

type Fields = Readonly<Record<string, unknown>>;

const encode = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const burstOf = (count: Ref.Ref<number>): Layer.Layer<ApiRateLimit> =>
  Layer.succeed(ApiRateLimit, {
    allow: () => Ref.modify(count, (left) => [left > 0, Math.max(left - 1, 0)] as const),
  });

const deniedQuota = Layer.succeed(ScanQuota, {
  consume: () => Effect.succeed({ _tag: "Denied", retryAfterSeconds: 60 } as const),
  refund: () => Effect.void,
  refundOnce: () => Effect.void,
});

const services = (recorder: Parameters<typeof testServices>[0], count: Ref.Ref<number>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstOf(count),
    faviconDoubles(),
  );

const run = <A, E>(
  body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
  burst = 100,
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const count = yield* Ref.make(burst);
    return yield* body.pipe(Effect.provide(services(recorder, count)));
  });

const callTool = (name: string, args: Fields, query = "") =>
  Effect.gen(function* () {
    const suffix = query === "" ? "" : `?${query}`;
    const response = yield* serve(
      new Request(`${BASE}/mcp${suffix}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: Option.getOrElse(
          encode({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
          () => "",
        ),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return fieldsOf(fieldsOf(Option.getOrNull(decode(text)))["result"]);
  });

const scanCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly n: number }>`SELECT count(*) AS n FROM scans`;
  return row?.n ?? 0;
});

describe("get_comparison_results MCP tool", () => {
  it.live("returns the ready comparison when both sites have completed scans", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("alpha.example.com", completeResult(["1.2", "2.3"]));
        yield* completedScan("beta.example.com", completeResult(["1.2"]));
        const before = yield* scanCount;

        const result = yield* callTool("get_comparison_results", {
          url_a: "https://alpha.example.com",
          url_b: "https://beta.example.com",
        });

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "ready",
          comparable: true,
          left: { domain: "alpha.example.com" },
          right: { domain: "beta.example.com" },
        });
        expect(yield* scanCount).toBe(before);
      }),
    ),
  );

  it.live("returns not_found with side statuses and starts no scan when a site is missing", () =>
    run(
      Effect.gen(function* () {
        const leftId = yield* completedScan("alpha.example.com", completeResult(["1.2"]));
        const before = yield* scanCount;

        const result = yield* callTool("get_comparison_results", {
          url_a: "https://alpha.example.com",
          url_b: "https://missing.example.com",
        });

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "not_found",
          left: { domain: "alpha.example.com", status: "completed", scan_id: leftId },
          right: { domain: "missing.example.com", status: "not_found", scan_id: null },
        });
        expect(yield* scanCount).toBe(before);
      }),
    ),
  );

  it.live("returns running with side statuses when one scan is in progress", () =>
    run(
      Effect.gen(function* () {
        const leftId = yield* completedScan("alpha.example.com", completeResult(["1.2"]));
        yield* callTool("scan_website", { url: "https://pending.example.com" });
        const before = yield* scanCount;

        const result = yield* callTool("get_comparison_results", {
          url_a: "https://alpha.example.com",
          url_b: "https://pending.example.com",
        });

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "running",
          left: { domain: "alpha.example.com", status: "completed", scan_id: leftId },
          right: { domain: "pending.example.com", status: "pending" },
        });
        expect(yield* scanCount).toBe(before);
      }),
    ),
  );

  it.live("returns not_found with failed status when a scan failed and neither is running", () =>
    run(
      Effect.gen(function* () {
        const leftId = yield* completedScan("alpha.example.com", completeResult(["1.2"]));
        yield* callTool("scan_website", { url: "https://failed.example.com" });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE scans SET status = 'failed' WHERE id != ${leftId}`;
        const before = yield* scanCount;

        const result = yield* callTool("get_comparison_results", {
          url_a: "https://alpha.example.com",
          url_b: "https://failed.example.com",
        });

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "not_found",
          left: { domain: "alpha.example.com", status: "completed", scan_id: leftId },
          right: { domain: "failed.example.com", status: "failed" },
        });
        expect(yield* scanCount).toBe(before);
      }),
    ),
  );

  it.live("works in read_only scope and consumes no burst limit or scan quota", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("alpha.example.com", completeResult(["1.2"]));
        yield* completedScan("beta.example.com", completeResult(["1.2"]));

        const result = yield* callTool(
          "get_comparison_results",
          { url_a: "https://alpha.example.com", url_b: "https://beta.example.com" },
          "read_only=true",
        ).pipe(Effect.provide(deniedQuota));

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "ready",
          comparable: true,
        });
      }),
      0,
    ),
  );

  it.live("finds an older websites row stored under its ASCII xn-- form for an IDN URL", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("münchen.example.com", completeResult(["1.2", "2.3"]));
        yield* completedScan("beta.example.com", completeResult(["1.2"]));
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE websites SET domain = 'xn--mnchen-3ya.example.com' WHERE domain = 'münchen.example.com'`;
        const before = yield* scanCount;

        const result = yield* callTool("get_comparison_results", {
          url_a: "https://münchen.example.com",
          url_b: "https://beta.example.com",
        });

        expect(result["isError"]).toBeUndefined();
        expect(result["structuredContent"]).toMatchObject({
          state: "ready",
          comparable: true,
          left: { domain: "xn--mnchen-3ya.example.com" },
          right: { domain: "beta.example.com" },
        });
        expect(yield* scanCount).toBe(before);
      }),
    ),
  );

  it.live("refuses invalid URLs, private addresses, and identical domains with invalid_url", () =>
    run(
      Effect.gen(function* () {
        for (const args of [
          { url_a: "https://127.0.0.1", url_b: "https://beta.example.com" },
          { url_a: "https://alpha.example.com", url_b: "https://www.alpha.example.com/docs" },
        ]) {
          const result = yield* callTool("get_comparison_results", args);
          expect(result["isError"]).toBe(true);
          expect(fieldsOf(result["_meta"])["io.isagentready/error"]).toEqual({
            code: "invalid_url",
          });
        }
      }),
    ),
  );
});
