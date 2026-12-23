/**
 * The burst limit counts for each client address. With one count for all
 * clients, one visitor could stop the scan starts of each other visitor.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { noTestRoutes } from "../src/config/testLane.ts";
import { jsonText } from "../src/http/frame/json.ts";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";
import { faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const PAGE = "https://example.com/docs";
const tool = (name: string, args: Readonly<Record<string, unknown>>) => ({
  path: "/mcp",
  body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
});

/** The bucket of a request. The limit refuses the request, so nothing starts. */
const bucketOf = (path: string, body: unknown, ip: string) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const keys: Array<string> = [];
    const refuse = Layer.succeed(ApiRateLimit, {
      allow: (key) =>
        Effect.sync(() => {
          keys.push(key);
          return false;
        }),
    });
    const request = new Request(`https://isagentready.com${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: jsonText(body),
    });
    yield* serve(request, noTestRoutes, false, true).pipe(
      Effect.provideService(PageScansEnabled, true),
      Effect.provide(
        Layer.mergeAll(
          testServices(recorder),
          memoryRequestQuota(new Map()),
          refuse,
          faviconDoubles(),
        ),
      ),
    );
    expect(yield* Ref.get(recorder.started)).toEqual([]);
    expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
    return keys;
  });

describe("the burst limit", () => {
  it.effect.each([
    { name: "POST /api/v1/scan", path: "/api/v1/scan", body: { url: PAGE } },
    { name: "POST /internal/web/scans", path: "/internal/web/scans", body: { url: PAGE } },
    { name: "POST /api/v2/page-scans", path: "/api/v2/page-scans", body: { url: PAGE } },
    { name: "scan_website", ...tool("scan_website", { url: PAGE }) },
    {
      name: "compare_websites",
      ...tool("compare_websites", { url_a: PAGE, url_b: "https://example.org/" }),
    },
    { name: "scan_page", ...tool("scan_page", { url: PAGE }) },
  ])("$name shares one bucket of the client with each other scan start", ({ body, path }) =>
    Effect.gen(function* () {
      expect(yield* bucketOf(path, body, "198.51.100.7")).toEqual(["scan:198.51.100.7"]);
      expect(yield* bucketOf(path, body, "203.0.113.9")).toEqual(["scan:203.0.113.9"]);
    }),
  );

  it.effect("a cancel has its own bucket of the client", () =>
    Effect.gen(function* () {
      const path = "/api/v1/scans/00000000-0000-4000-8000-000000000000/cancel";
      expect(yield* bucketOf(path, {}, "198.51.100.7")).toEqual(["cancel:198.51.100.7"]);
    }),
  );
});
