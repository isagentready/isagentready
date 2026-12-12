/**
 * An older website row can hold the ASCII (`xn--`) form of an
 * internationalized domain. `scanTarget` and `publicDomain` give the Unicode
 * form. Each lookup and each new scan must still use the older row.
 */
import { describe, expect, it } from "@effect/vitest";
import { Scanning } from "@isagentready/db/Scanning";
import { WebsiteDirectory } from "@isagentready/monitoring/Services";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { websiteDirectoryLayer } from "../src/monitoring/directory.ts";
import { storedWebsiteDomain } from "../src/scans/websiteDomain.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";
const ASCII = "xn--bcher-kva.example";
const UNICODE = "bücher.example";

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const encode = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const request = (method: string, path: string, body?: BodyInit, contentType = "application/json") =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method,
        headers: { "content-type": contentType, "cf-connecting-ip": "198.51.100.7" },
        ...(body === undefined ? {} : { body }),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return { status: response.status, text, body: fieldsOf(Option.getOrNull(decode(text))) };
  });

const postJson = (path: string, body: unknown) =>
  request(
    "POST",
    path,
    Option.getOrElse(encode(body), () => ""),
  );

/** A website row from before the canonical host, with a completed scan. */
const legacyScan = Effect.gen(function* () {
  const scanning = yield* Scanning;
  yield* scanning.findOrCreateWebsite({ url: `https://${ASCII}/`, domain: ASCII });
  return yield* completedWorkflowScan(`https://${UNICODE}/`, completeResult(["1.2"]));
});

/** A completed scan whose website row holds the older `xn--` domain, made without the upsert. */
const renamedLegacyScan = Effect.gen(function* () {
  const scanId = yield* completedWorkflowScan(`https://${UNICODE}/`, completeResult(["1.2"]));
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE websites SET domain = ${ASCII}, url = ${`https://${ASCII}/`}`;
  return scanId;
});

const websiteDomains = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly domain: string }>`SELECT domain FROM websites`;
  return Arr.map(rows, (row) => row.domain);
});

describe("a website row with an older xn-- domain", () => {
  it.live("gets the new scan of the Unicode form instead of a second row", () =>
    run(
      Effect.gen(function* () {
        yield* legacyScan;
        expect(yield* websiteDomains).toEqual([ASCII]);
      }),
    ),
  );

  it.live("is found by the monitoring website directory", () =>
    run(
      Effect.gen(function* () {
        yield* legacyScan;
        const website = yield* Effect.provide(
          Effect.flatMap(Effect.service(WebsiteDirectory), (directory) =>
            directory.findOrCreate(`https://WWW.${UNICODE}/x`),
          ),
          websiteDirectoryLayer,
        );
        expect(website.domain).toBe(ASCII);
        expect(yield* websiteDomains).toEqual([ASCII]);
      }),
    ),
  );

  it.live("is found by the scan API, the scan page, MCP, A2A and the badge", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* renamedLegacyScan;
        expect(yield* websiteDomains).toEqual([ASCII]);
        for (const domain of [UNICODE, ASCII]) {
          const path = encodeURIComponent(domain);
          expect((yield* request("GET", `/api/v1/scan/${path}`)).status).toBe(200);

          const page = yield* request("GET", `/internal/web/scan-page?domain=${path}`);
          expect(page.body["kind"]).not.toBe("missing");

          const mcp = yield* postJson("/mcp", {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "get_scan_results", arguments: { domain } },
          });
          const mcpResult = fieldsOf(mcp.body["result"]);
          expect(mcpResult["isError"]).toBeUndefined();
          expect(mcpResult["structuredContent"]).toBeDefined();

          const a2a = yield* postJson("/a2a/v1/message:send", {
            message: {
              messageId: "msg-1",
              role: "ROLE_USER",
              parts: [{ data: { skillId: "get_scan_results", arguments: { domain } } }],
            },
          });
          expect(a2a.status).toBe(200);

          const badge = yield* request("GET", `/badge/${path}.svg`);
          expect(badge.status).toBe(200);
          expect(badge.text).not.toContain("not scanned");
        }

        const report = yield* request(
          "POST",
          "/internal/web/report-requests",
          new URLSearchParams({
            scan_id: scanId,
            domain: UNICODE,
            email: "owner@example.com",
            company_name: "",
            locale: "en",
          }),
          "application/x-www-form-urlencoded",
        );
        expect(report.body).toEqual({ status: "verification_sent" });
      }),
    ),
  );

  it.live("loses to a row that holds the Unicode form", () =>
    run(
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        yield* scanning.findOrCreateWebsite({ url: `https://${ASCII}/`, domain: ASCII });
        expect(yield* storedWebsiteDomain(UNICODE)).toBe(ASCII);
        yield* scanning.findOrCreateWebsite({ url: `https://${UNICODE}/`, domain: UNICODE });
        expect(yield* storedWebsiteDomain(UNICODE)).toBe(UNICODE);
        expect(yield* storedWebsiteDomain("example.com")).toBe("example.com");
      }),
    ),
  );
});
