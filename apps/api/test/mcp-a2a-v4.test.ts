/**
 * Opt-in report contract 4.0 on the MCP and A2A surfaces.
 *
 * Default callers stay on contract 3.2. Callers that request
 * `contract_version: "4.0"` receive a strict `ReportV4` for scans under
 * methodology `2027-01`, and a contract-3.2 refusal for older scans.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { ReportV4 } from "@isagentready/report/next/report-v4";
import { ReportV3 } from "@isagentready/report/schema";
import { methodologyVersion as legacyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ApiRateLimit } from "../src/http/handlers/scanHandlers.ts";
import { projectionBuilder } from "../src/reports/builder.ts";
import { buildScanDocument, completionOf, withPublicSnapshot } from "../src/scans/document.ts";
import { initiateScans } from "../src/scans/initiation.ts";
import { defaultScanLimits } from "../src/scans/quota.ts";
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
      body: fieldsOf(Option.getOrNull(decode(text))),
    };
  });

const mcpTool = (name: string, args: unknown) =>
  call("POST", "/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });

const a2aSkill = (skillId: string, args: Fields) =>
  call("POST", "/a2a/v1/message:send", {
    message: {
      messageId: "msg-1",
      role: "ROLE_USER",
      parts: [{ data: { skillId, arguments: args } }],
    },
  });

const completedLegacyScan = (domain: string) =>
  Effect.gen(function* () {
    const initiated = yield* initiateScans(
      [domain],
      { kind: "ip", ip: "192.0.2.50" },
      { limits: defaultScanLimits, startGraceMs: 60_000 },
    );
    const scanId = initiated.scans[0]?.scan.id ?? "";
    const scanning = yield* Scanning;
    yield* scanning.markRunning(scanId);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE scans SET methodology_version = ${legacyVersion} WHERE id = ${scanId}`;
    const detail = Option.getOrThrow(yield* scanning.getScanDetail(scanId));
    const result = { ...completeResult(["1.2"]), methodology_version: legacyVersion };
    const document = Result.getOrThrow(
      withPublicSnapshot(
        buildScanDocument({
          scan: detail.scan,
          website: detail.website,
          result,
          completedAt: detail.scan.updated_at + 1_500,
        }),
        projectionBuilder,
      ),
    );
    const store = yield* ScanDocumentStore;
    const stored = yield* store.put(scanId, document);
    yield* scanning.completeScan(
      Result.getOrThrow(completionOf(document, stored.sha256, projectionBuilder)),
    );
    return scanId;
  });

const decodeStrictV4 = (value: unknown) =>
  Schema.decodeUnknownResult(ReportV4, { onExcessProperty: "error" })(value);

const decodeStrictV3 = (value: unknown) =>
  Schema.decodeUnknownResult(ReportV3, { onExcessProperty: "error" })(value);

describe("MCP opt-in report contract 4.0", () => {
  it.live("keeps contract 3.2 as default and returns ReportV4 when contract_version is 4.0", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult(["1.2"]));

        const v3 = yield* mcpTool("get_scan_results", { domain: "site.example.com" });
        const v3Result = fieldsOf(v3.body["result"]);
        expect(v3Result["isError"]).toBeUndefined();
        expect(Result.isSuccess(decodeStrictV3(v3Result["structuredContent"]))).toBe(true);

        const v4 = yield* mcpTool("get_scan_results", {
          domain: "site.example.com",
          contract_version: "4.0",
        });
        const v4Result = fieldsOf(v4.body["result"]);
        expect(v4Result["isError"]).toBeUndefined();
        const decoded = decodeStrictV4(v4Result["structuredContent"]);
        expect(Result.isSuccess(decoded)).toBe(true);
        if (Result.isSuccess(decoded)) {
          expect(decoded.success.contract_version).toBe("4.0");
          expect(decoded.success.methodology_version).toBe("2027-01");
          expect(decoded.success.outcome.status).toBe("scored");
        }
      }),
    ),
  );

  it.live(
    "localizes contract 4.0 reports and filters only_failing checkpoints in categories and panels",
    () =>
      run(
        Effect.gen(function* () {
          yield* completedScan("site.example.com", completeResult(["1.2", "5.3"]));

          const response = yield* mcpTool("get_scan_results", {
            domain: "site.example.com",
            contract_version: "4.0",
            locale: "nl",
            only_failing: true,
          });
          const result = fieldsOf(response.body["result"]);
          expect(result["isError"]).toBeUndefined();
          const decoded = decodeStrictV4(result["structuredContent"]);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            const labels = Arr.map(decoded.success.categories, (category) => category.label);
            expect(labels).toContain("Toegang en vindbaarheid");
            const panelLabels = Arr.map(decoded.success.panels, (panel) => panel.label);
            expect(panelLabels).toContain("Webbeveiligingshygiëne");
            const categoryStatuses = Arr.flatMap(decoded.success.categories, (category) =>
              Arr.map(category.checkpoints, (checkpoint) => checkpoint.status),
            );
            const panelIds = Arr.flatMap(decoded.success.panels, (panel) =>
              Arr.map(panel.checkpoints, (checkpoint) => checkpoint.checkpoint_id),
            );
            expect(categoryStatuses).toEqual(["fail"]);
            expect(panelIds).toEqual(["ia.hsts"]);
          }
        }),
      ),
  );

  it.live(
    "refuses contract 4.0 for an older 2026-10-30 scan with canonical domain and rejects invalid options",
    () =>
      run(
        Effect.gen(function* () {
          yield* completedLegacyScan("old.example.com");

          const older = yield* mcpTool("get_scan_results", {
            domain: "https://WWW.Old.Example.COM/anything",
            contract_version: "4.0",
          });
          const olderResult = fieldsOf(older.body["result"]);
          expect(olderResult["isError"]).toBe(true);
          expect(olderResult["_meta"]).toEqual({
            "io.isagentready/error": { code: "report_contract" },
          });
          expect(olderResult["content"]).toMatchObject([
            { type: "text", text: expect.stringContaining("old.example.com") },
          ]);
          expect(olderResult["content"]).toMatchObject([
            { type: "text", text: expect.not.stringContaining("WWW.Old") },
          ]);

          const olderCooldown = yield* mcpTool("scan_website", {
            url: "https://old.example.com",
            contract_version: "4.0",
          });
          expect(fieldsOf(olderCooldown.body["result"])["isError"]).toBe(true);

          const badVersion = yield* mcpTool("get_scan_results", {
            domain: "old.example.com",
            contract_version: "5.0",
          });
          expect(fieldsOf(badVersion.body["result"])["isError"]).toBe(true);

          const badLocale = yield* mcpTool("get_scan_results", {
            domain: "old.example.com",
            locale: "de",
          });
          expect(fieldsOf(badLocale.body["result"])["isError"]).toBe(true);
        }),
      ),
  );

  it.live(
    "returns ReportV4 on scan_website cooldown reuse and started state for a fresh scan",
    () =>
      run(
        Effect.gen(function* () {
          yield* completedScan("site.example.com", completeResult(["1.2"]));

          const cached = yield* mcpTool("scan_website", {
            url: "https://site.example.com",
            contract_version: "4.0",
            locale: "nl",
          });
          const cachedResult = fieldsOf(cached.body["result"]);
          expect(cachedResult["isError"]).toBeUndefined();
          const decoded = decodeStrictV4(cachedResult["structuredContent"]);
          expect(Result.isSuccess(decoded)).toBe(true);
          if (Result.isSuccess(decoded)) {
            expect(decoded.success.categories[0]?.label).toBe("Toegang en vindbaarheid");
          }

          const started = yield* mcpTool("scan_website", {
            url: "https://fresh.example.com",
            contract_version: "4.0",
          });
          expect(fieldsOf(started.body["result"])["structuredContent"]).toMatchObject({
            state: "started",
            domain: "fresh.example.com",
          });
        }),
      ),
  );
});

describe("A2A opt-in report contract 4.0", () => {
  it.live("serves default v3 wrapper and opt-in strict ReportV4 on get_scan_results", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult(["1.2"]));

        const v3 = yield* a2aSkill("get_scan_results", { domain: "site.example.com" });
        expect(v3.status).toBe(200);
        const v3Parts = fieldsOf(v3.body["message"])["parts"];
        const v3Data = Arr.isArray(v3Parts) ? fieldsOf(fieldsOf(v3Parts[0])["data"]) : {};
        expect(v3Data["schema_version"]).toBe("3");
        expect(v3Data["overallScore"]).toBeDefined();

        const v4 = yield* a2aSkill("get_scan_results", {
          domain: "site.example.com",
          contract_version: "4.0",
          locale: "nl",
        });
        expect(v4.status).toBe(200);
        const v4Parts = fieldsOf(v4.body["message"])["parts"];
        const v4Data = Arr.isArray(v4Parts) ? fieldsOf(v4Parts[0])["data"] : undefined;
        const decoded = decodeStrictV4(v4Data);
        expect(Result.isSuccess(decoded)).toBe(true);
        if (Result.isSuccess(decoded)) {
          expect(decoded.success.contract_version).toBe("4.0");
          expect(decoded.success.categories[0]?.label).toBe("Toegang en vindbaarheid");
        }
      }),
    ),
  );

  it.live("serves ReportV4 on scan_website cooldown and GET /a2a/v1/tasks/:id", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com", completeResult(["1.2"]));

        const cooldown = yield* a2aSkill("scan_website", {
          url: "https://site.example.com",
          contract_version: "4.0",
        });
        expect(cooldown.status).toBe(200);
        const cooldownArtifacts = fieldsOf(cooldown.body["task"])["artifacts"];
        const cooldownParts = Arr.isArray(cooldownArtifacts)
          ? fieldsOf(cooldownArtifacts[0])["parts"]
          : undefined;
        const cooldownData = Arr.isArray(cooldownParts)
          ? fieldsOf(cooldownParts[0])["data"]
          : undefined;
        expect(Result.isSuccess(decodeStrictV4(cooldownData))).toBe(true);

        const task = yield* call("GET", `/a2a/v1/tasks/${scanId}?contract_version=4.0&locale=nl`);
        expect(task.status).toBe(200);
        const taskArtifacts = task.body["artifacts"];
        const taskParts = Arr.isArray(taskArtifacts)
          ? fieldsOf(taskArtifacts[0])["parts"]
          : undefined;
        const taskData = Arr.isArray(taskParts) ? fieldsOf(taskParts[0])["data"] : undefined;
        const decoded = decodeStrictV4(taskData);
        expect(Result.isSuccess(decoded)).toBe(true);
        if (Result.isSuccess(decoded)) {
          expect(decoded.success.categories[0]?.label).toBe("Toegang en vindbaarheid");
        }
      }),
    ),
  );

  it.live(
    "returns 409 with canonical domain for older scans and 400 for invalid, repeated, or structured options",
    () =>
      run(
        Effect.gen(function* () {
          const oldScanId = yield* completedLegacyScan("old.example.com");

          const skillOld = yield* a2aSkill("get_scan_results", {
            domain: "https://WWW.Old.Example.COM/path",
            contract_version: "4.0",
          });
          expect(skillOld.status).toBe(409);
          expect(skillOld.body["error"]).toMatchObject({
            code: 409,
            status: "FAILED_PRECONDITION",
            message: expect.stringContaining("old.example.com"),
            details: [{ reason: "REPORT_CONTRACT_V3" }],
          });
          expect(fieldsOf(skillOld.body["error"])["message"]).not.toContain("WWW.Old");

          const cooldownOld = yield* a2aSkill("scan_website", {
            url: "https://old.example.com",
            contract_version: "4.0",
          });
          expect(cooldownOld.status).toBe(409);

          const taskOld = yield* call("GET", `/a2a/v1/tasks/${oldScanId}?contract_version=4.0`);
          expect(taskOld.status).toBe(409);
          expect(taskOld.body["error"]).toMatchObject({
            code: 409,
            status: "FAILED_PRECONDITION",
            details: [{ reason: "REPORT_CONTRACT_V3" }],
          });

          const badSkill = yield* a2aSkill("scan_website", {
            url: "https://fresh.example.com",
            contract_version: "9.0",
          });
          expect(badSkill.status).toBe(400);
          expect(badSkill.body["error"]).toMatchObject({
            code: 400,
            status: "INVALID_ARGUMENT",
          });

          const badTask = yield* call("GET", `/a2a/v1/tasks/${oldScanId}?locale=fr`);
          expect(badTask.status).toBe(400);
          expect(badTask.body["error"]).toMatchObject({
            code: 400,
            status: "INVALID_ARGUMENT",
          });

          const repeatedTask = yield* call(
            "GET",
            `/a2a/v1/tasks/${oldScanId}?contract_version=4.0&contract_version=invalid`,
          );
          expect(repeatedTask.status).toBe(400);

          const structuredTask = yield* call(
            "GET",
            `/a2a/v1/tasks/${oldScanId}?contract_version[]=4.0`,
          );
          expect(structuredTask.status).toBe(400);
        }),
      ),
  );

  it.live("handles fresh pending scans and not_measurable scans under contract 4.0", () =>
    run(
      Effect.gen(function* () {
        const started = yield* a2aSkill("scan_website", {
          url: "https://pending.example.com",
          contract_version: "4.0",
        });
        expect(started.status).toBe(200);
        const pendingId = String(fieldsOf(started.body["task"])["id"]);
        const polled = yield* call("GET", `/a2a/v1/tasks/${pendingId}?contract_version=4.0`);
        expect(polled.status).toBe(200);
        expect(polled.body["artifacts"]).toBeUndefined();

        yield* completedScan("blocked.example.com", completeResult(["1.8", "1.2", "2.3", "5.3"]));
        const blocked = yield* a2aSkill("get_scan_results", {
          domain: "blocked.example.com",
          contract_version: "4.0",
        });
        expect(blocked.status).toBe(200);
        const parts = fieldsOf(blocked.body["message"])["parts"];
        const data = Arr.isArray(parts) ? fieldsOf(parts[0])["data"] : undefined;
        const decoded = decodeStrictV4(data);
        expect(Result.isSuccess(decoded)).toBe(true);
        if (Result.isSuccess(decoded)) {
          expect(decoded.success.outcome.status).toBe("not_measurable");
          expect(decoded.success.overall_score).toBeNull();
          expect(decoded.success.letter_grade).toBeNull();
          expect(decoded.success.issues).toEqual([]);
          expect(
            Arr.flatMap(decoded.success.categories, (category) => category.checkpoints),
          ).toEqual([]);
          expect(decoded.success.panels).toEqual([]);
          expect(decoded.success.access_gate.remedy?.id).not.toBeUndefined();
        }

        // MCP: the same report, and no failing checkpoint behind the gate.
        for (const onlyFailing of [false, true]) {
          const response = yield* mcpTool("get_scan_results", {
            domain: "blocked.example.com",
            contract_version: "4.0",
            only_failing: onlyFailing,
          });
          const content = fieldsOf(response.body["result"])["structuredContent"];
          const report = decodeStrictV4(content);
          expect(Result.isSuccess(report)).toBe(true);
          if (Result.isSuccess(report)) {
            expect(report.success.issues).toEqual([]);
            expect(
              Arr.flatMap(report.success.categories, (category) => category.checkpoints),
            ).toEqual([]);
            expect(report.success.access_gate.blocker).not.toBeNull();
          }
        }
        const legacy = yield* mcpTool("get_scan_results", { domain: "blocked.example.com" });
        const v3 = decodeStrictV3(fieldsOf(legacy.body["result"])["structuredContent"]);
        expect(Result.isSuccess(v3)).toBe(true);
        if (Result.isSuccess(v3)) {
          expect(v3.success.issues).toEqual([]);
          expect(
            Arr.flatMap(v3.success.categories, (category) =>
              Arr.map(category.checkpoints, (checkpoint) => checkpoint.id),
            ),
          ).toEqual(["1.1", "1.2", "1.8"]);
        }
      }),
    ),
  );
});

describe("GET /api/v2/scans/{domain}/report", () => {
  it.live("answers 409 for an older scan, and names the endpoint that serves it", () =>
    run(
      Effect.gen(function* () {
        yield* completedLegacyScan("old.example.com");
        const answer = yield* call("GET", "/api/v2/scans/old.example.com/report");
        expect(answer).toMatchObject({
          status: 409,
          body: {
            error: "report_contract_v3",
            detail: expect.stringContaining("/api/v1/scan/old.example.com"),
          },
        });
        expect((yield* call("GET", "/api/v1/scan/old.example.com")).status).toBe(200);
      }),
    ),
  );

  it.live("serves the last completed scan while a rescan runs and after it fails", () =>
    run(
      Effect.gen(function* () {
        const path = "/api/v2/scans/site.example.com/report";
        const scanId = yield* completedScan("site.example.com", completeResult(["1.2"]));
        const before = yield* call("GET", path);
        expect(before.status).toBe(200);

        // The completed scan leaves the cooldown, so the next request starts a new scan.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE scans SET inserted_at = inserted_at - 172800000,
          completed_at = completed_at - 172800000 WHERE id = ${scanId}`;
        const aged = yield* call("GET", path);
        const rescan = yield* initiateScans(
          ["site.example.com"],
          { kind: "ip", ip: "192.0.2.51" },
          { limits: defaultScanLimits, startGraceMs: 60_000 },
        );
        const rescanId = rescan.scans[0]?.scan.id ?? "";
        expect(rescanId).not.toBe(scanId);
        expect(rescan.scans[0]?.scan.status).toBe("pending");

        expect(yield* call("GET", path)).toEqual(aged);
        const scanning = yield* Scanning;
        yield* scanning.markRunning(rescanId);
        expect(yield* call("GET", path)).toEqual(aged);
        yield* scanning.failScan(rescanId, "The site did not answer.");
        expect(yield* call("GET", path)).toEqual(aged);
      }),
    ),
  );

  it.live("names the stored domain for each spelling of the domain", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult(["1.2"]));
        const canonical = yield* call("GET", "/api/v2/scans/site.example.com/report");
        expect(canonical.body).toMatchObject({ domain: "site.example.com" });
        const spelling = encodeURIComponent("site\u3002example\u3002com");
        expect(yield* call("GET", `/api/v2/scans/${spelling}/report`)).toEqual(canonical);

        yield* completedLegacyScan("old.example.com");
        const link = encodeURIComponent("https://WWW.Old.Example.COM/foo");
        const older = yield* call("GET", `/api/v2/scans/${link}/report`);
        expect(older.status).toBe(409);
        expect(older.body["detail"]).toContain("GET /api/v1/scan/old.example.com ");
      }),
    ),
  );

  it.live("answers 404 when the document of the completed scan is missing", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com", completeResult(["1.2"]));
        const store = yield* ScanDocumentStore;
        const answer = yield* call("GET", "/api/v2/scans/site.example.com/report").pipe(
          Effect.provideService(ScanDocumentStore, {
            ...store,
            get: () =>
              Effect.fail(
                new ScanDocumentError({ scanId, reason: "missing", message: "No document" }),
              ),
          }),
        );
        expect(answer).toMatchObject({ status: 404, body: { error: "not_found" } });
      }),
    ),
  );
});
