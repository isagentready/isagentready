/**
 * The findings of the independent review of the MCP endpoint and the A2A
 * interface. Each case failed on the code before its fix.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import { castUuid, validateArguments } from "../src/mcp/inputValidator.ts";
import { sessionIdOf } from "../src/mcp/protocol.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
import { faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";
const MODERN = "2026-07-28";

type Fields = Readonly<Record<string, unknown>>;

/** A burst limit that allows `count` calls in all. */
const burstOf = (count: Ref.Ref<number>): Layer.Layer<ApiRateLimit> =>
  Layer.succeed(ApiRateLimit, {
    allow: () => Ref.modify(count, (left) => [left > 0, Math.max(left - 1, 0)] as const),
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

const encode = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const call = (
  method: string,
  path: string,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body: Option.getOrElse(encode(body), () => "") }),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return {
      status: response.status,
      headers: response.headers,
      body: fieldsOf(Option.getOrNull(decode(text))),
    };
  });

const tool = (name: string, args: unknown, address?: string) =>
  call(
    "POST",
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    address === undefined ? {} : { "cf-connecting-ip": address },
  );

const modern = (method: string, params: Fields, headers: Readonly<Record<string, string>> = {}) =>
  call(
    "POST",
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
    { "mcp-protocol-version": MODERN, "mcp-method": method, ...headers },
  );

const SEND = {
  message: {
    messageId: "m1",
    role: "ROLE_USER",
    parts: [{ data: { skillId: "explain_checkpoint", arguments: { id: "ia.robots-txt" } } }],
  },
};

const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

describe("the MCP endpoint and the A2A interface (review findings)", () => {
  it.live("finding 1: a client that asks for a +json media type gets JSON", () =>
    run(
      Effect.gen(function* () {
        const a2a = yield* call("POST", "/a2a/v1/message:send", SEND, {
          accept: "application/a2a+json",
        });
        expect(a2a.status).toBe(200);
        const mcp = yield* call("POST", "/mcp", TOOLS_LIST, { accept: "text/x+json" });
        expect(mcp.status).toBe(200);
        // The MIME table of Phoenix maps this type to `json-api`.
        const jsonApi = yield* call("POST", "/mcp", TOOLS_LIST, {
          accept: "application/vnd.api+json",
        });
        expect(jsonApi.status).toBe(406);
      }),
    ),
  );

  it.live("finding 2: compare_websites takes one burst token per scan that it can start", () =>
    run(
      Effect.gen(function* () {
        const first = yield* tool("compare_websites", {
          url_a: "https://one.example.com",
          url_b: "https://two.example.com",
        });
        expect(fieldsOf(first.body["result"])["isError"]).toBeUndefined();
        const second = yield* tool("compare_websites", {
          url_a: "https://three.example.com",
          url_b: "https://four.example.com",
        });
        expect(second.body["result"]).toMatchObject({
          isError: true,
          content: [{ text: "Rate limit exceeded. Try again in 60 seconds." }],
        });
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql`SELECT count(*) AS n FROM scans`;
        expect(row?.["n"]).toBe(2);
      }),
      3,
    ),
  );

  it.live("logs a call that a limit refused: the tool and the bucket, not the address", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.map(Logger.formatJson, (line) => {
          lines.push(line);
        }),
      ]);
      const address = "203.0.113.77";
      const calls = (count: number) =>
        Effect.forEach(Arr.range(1, count), (n) =>
          Effect.all([
            tool("scan_website", { url: `https://s${n}.example.com` }, address),
            tool(
              "compare_websites",
              { url_a: `https://a${n}.example.com`, url_b: `https://b${n}.example.com` },
              address,
            ),
          ]),
        );
      const refused = () => Arr.filter(lines, (line) => Str.includes("MCP call refused")(line));
      yield* run(calls(1), 0).pipe(Effect.provide(capture));
      expect(refused()).toHaveLength(2);
      expect(refused()[0]).toMatch(/"tool":"scan_website".*"bucket":"burst"/);
      expect(refused()[1]).toMatch(/"tool":"compare_websites".*"bucket":"burst"/);
      lines.length = 0;
      // Each round needs three units of the hourly quota.
      yield* run(calls(Math.ceil(defaultScanLimits.scansPerIpPerHour / 3) + 1), 1000).pipe(
        Effect.provide(capture),
      );
      expect(Arr.some(refused(), (line) => /"scan_website".*"hourly"/.test(line))).toBe(true);
      expect(Arr.some(refused(), (line) => /"compare_websites".*"hourly"/.test(line))).toBe(true);
      expect(Arr.some(refused(), (line) => Str.includes(address)(line))).toBe(false);
    }),
  );

  it.live("finding 3: events/subscribe answers the errors of its checks as Phoenix", () =>
    run(
      Effect.gen(function* () {
        const empty = yield* modern("events/subscribe", {});
        expect(empty.status).toBe(400);
        expect(empty.body["error"]).toMatchObject({ code: -32_602 });
        const noToken = yield* modern(
          "events/subscribe",
          {
            name: "monitoring.regression",
            arguments: { site_id: "6f1d1c3e-0000-4000-8000-000000000301" },
            delivery: {
              mode: "webhook",
              url: "https://hooks.example/mcp",
              secret: "whsec_c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0",
            },
          },
          { "mcp-name": "monitoring.regression" },
        );
        expect(noToken.body["error"]).toMatchObject({ code: -32_012 });
        expect(noToken.status).toBe(403);
      }),
    ),
  );

  it("finding 4: an id passes Ecto.UUID.cast/1 before a lookup", () => {
    expect(castUuid("6F1D1C3E-0000-4000-8000-000000000301")).toBe(
      "6f1d1c3e-0000-4000-8000-000000000301",
    );
    expect(castUuid("abcdefghijklmnop")).toBe("61626364-6566-6768-696a-6b6c6d6e6f70");
    expect(castUuid("nope")).toBeUndefined();
  });

  it.live("finding 5: every method but POST on /mcp gets 405", () =>
    run(
      Effect.gen(function* () {
        for (const method of ["GET", "PROPFIND", "DELETE"]) {
          const response = yield* call(method, "/mcp");
          expect(response.status).toBe(405);
          expect(response.headers.get("allow")).toBe("POST");
        }
      }),
    ),
  );

  it.live("finding 6: a completed scan without a document is not found, not a server error", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult());
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at)
          VALUES ('w-lost', 'https://lost.example.com', 'lost.example.com', 1, 1)`;
        yield* sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at,
            updated_at, completed_at, document_sha256)
          VALUES ('6f1d1c3e-0000-4000-8000-0000000000aa', 'w-lost', 'completed', '2026-10-30',
            2, 2, 3, randomblob(32))`;
        const mcp = yield* tool("get_scan_results", { domain: "lost.example.com" });
        expect(fieldsOf(mcp.body["result"])["structuredContent"]).toMatchObject({
          state: "not_found",
        });
        const task = yield* call("GET", "/a2a/v1/tasks/6f1d1c3e-0000-4000-8000-0000000000aa");
        expect(task.status).toBe(404);
      }),
    ),
  );

  it.live("finding 7: the small parity gaps", () =>
    run(
      Effect.gen(function* () {
        expect((yield* call("POST", "/a2a/v1/message/send", SEND)).status).toBe(404);
        expect(sessionIdOf("abc, def", "fresh")).toBe("fresh");
        expect(sessionIdOf("abc", "fresh")).toBe("abc");
        const domain = {
          type: "object",
          properties: { domain: { type: "string", pattern: "^[a-z.]+$" } },
        };
        expect(validateArguments({ domain: "example.com\n" }, domain)).toEqual([]);
      }),
    ),
  );
});

describe("JSON-RPC method names", () => {
  it.effect("answers -32601 for a name of the object prototype", () =>
    run(
      Effect.gen(function* () {
        for (const method of ["constructor", "hasOwnProperty", "__proto__", "toString"]) {
          const answer = yield* call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params: {} });
          expect(answer.status).toBe(200);
          expect(answer.body).toMatchObject({
            error: { code: -32_601, message: `Method not found: ${method}` },
          });
        }
      }),
    ),
  );
});
