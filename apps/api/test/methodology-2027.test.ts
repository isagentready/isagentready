/**
 * The switch to methodology 2027-01 in the API: report contract 4.0 for a
 * new scan, contract 3.2 for an older one, and the methodology documents of
 * the new version.
 */
import { describe, expect, it } from "@effect/vitest";
import { ReportV4 } from "@isagentready/report/next/report-v4";
import { MethodologyDocument, ScoringDocument } from "@isagentready/report/schema";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ogCardV4 } from "@isagentready/rendering/og-card-v4";
import { OG_MIN_TEXT } from "@isagentready/rendering/og-panel";
import { reportHtmlV4 } from "@isagentready/rendering/report-v4";
import { reportV4Model } from "@isagentready/rendering/report-v4-model";
import { renderTexts } from "../src/rendering/texts.ts";
import { loadReport } from "../src/rendering/storedReport.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";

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

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const parseJson = (text: string): unknown =>
  Option.getOrNull(Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text));

const get = (path: string) =>
  Effect.gen(function* () {
    const response = yield* serve(new Request(`${BASE}${path}`));
    const text = yield* Effect.promise(() => response.text());
    return { status: response.status, body: parseJson(text) };
  });

const field = (value: unknown, key: string): unknown =>
  Predicate.isObject(value) && !Arr.isArray(value) ? Reflect.get(value, key) : undefined;

describe("report contract 4.0 in the API", () => {
  it.live("serves contract 4.0 for a scan under 2027-01", () =>
    run(
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult(["1.2"]));
        const { status, body } = yield* get("/api/v2/scans/site.example.com/report");
        expect(status).toBe(200);
        expect(
          Result.isSuccess(
            Schema.decodeUnknownResult(ReportV4, { onExcessProperty: "error" })(body),
          ),
        ).toBe(true);
        expect(field(body, "contract_version")).toBe("4.0");
        expect(field(field(body, "outcome"), "status")).toBe("scored");
      }),
    ),
  );

  it.live("loads the localized 4.0 snapshot for the PDF and OG renderers", () =>
    run(
      Effect.gen(function* () {
        const scan = yield* completedScan("site.example.com", completeResult(["1.2"]));
        const loaded = yield* loadReport(scan, "site.example.com", {
          locale: "nl",
        });
        const report = Option.getOrThrow(loaded).report;
        if (report.schema_version !== "4")
          return expect.unreachable("Expected the stored 4.0 snapshot");
        const texts = renderTexts("nl");
        const print = reportHtmlV4(report, { texts, fonts: [], generatedAt: "" });
        const card = ogCardV4(reportV4Model(report), texts);
        expect(print).toContain("Webbeveiligingshygiëne");
        expect(print).toContain("Toegang en vindbaarheid");
        expect(print).toContain("A vanaf 90");
        expect(print).toContain("Wat eerst te verbeteren");
        expect(print).toContain('Pagina " counter(page) " van " counter(pages)');
        for (const step of ["Toegang", "Vinden", "Lezen", "Handelen"]) {
          expect(card).toContain(`>${step}</text>`);
        }
        for (const markup of [print, card]) {
          expect(markup).not.toContain("≥");
        }
        // The real Dutch catalog keeps every text of the card at the minimum size.
        const sizes = Arr.map(
          Arr.fromIterable(Str.matchAll(/<text[^>]*font-size="([\d.]+)"/g)(card)),
          (match) => Number(match[1]),
        );
        expect(Arr.filter(sizes, (size) => size < OG_MIN_TEXT)).toEqual([]);
      }),
    ),
  );

  it.live("gives the PDF and OG renderers no evidence from behind a failed gate", () =>
    run(
      Effect.gen(function* () {
        const scan = yield* completedScan(
          "blocked.example.com",
          completeResult(["1.8", "1.2", "2.3"]),
        );
        const loaded = yield* loadReport(scan, "blocked.example.com", { locale: "nl" });
        const report = Option.getOrThrow(loaded).report;
        if (report.schema_version !== "4")
          return expect.unreachable("Expected the stored 4.0 snapshot");
        expect(report.outcome.status).toBe("not_measurable");
        expect(report.issues).toEqual([]);
        expect(Arr.flatMap(report.categories, (category) => category.checkpoints)).toEqual([]);
        const texts = renderTexts("nl");
        const print = reportHtmlV4(report, { texts, fonts: [], generatedAt: "" });
        const card = ogCardV4(reportV4Model(report), texts);
        for (const markup of [print, card]) {
          expect(markup).not.toContain("AI-crawlerrichtlijnen");
          expect(markup).not.toContain("Webbeveiligingshygiëne");
        }
        expect(print).toContain(report.access_gate.blocker?.message.text ?? "missing blocker");
        expect(print).toContain(report.access_gate.remedy?.message.text ?? "missing remedy");
        expect(print).not.toContain(texts.topRecommendations);
        // No policy groups in this fixture: the print has no robots.txt section.
        expect(print).not.toContain(texts.robotsPolicy);
      }),
    ),
  );

  it.live("answers 404 for a domain without a completed scan", () =>
    run(
      Effect.gen(function* () {
        const { status } = yield* get("/api/v2/scans/missing.example.com/report");
        expect(status).toBe(404);
      }),
    ),
  );
});

describe("the methodology documents of 2027-01", () => {
  it.live("name 2027-01 as the current version first in the changelog", () =>
    run(
      Effect.gen(function* () {
        const { body } = yield* get("/api/v2/methodology/changelog");
        expect(field(body, "current_version")).toBe("2027-01");
        const versions = field(body, "versions");
        expect(Arr.isArray(versions) ? field(versions[0], "version") : null).toBe("2027-01");
      }),
    ),
  );

  it.live("publish the scoring document of 2027-01 in the published schema", () =>
    run(
      Effect.gen(function* () {
        const { status, body } = yield* get("/api/v2/methodology/2027-01/scoring");
        expect(status).toBe(200);
        expect(Result.isSuccess(Schema.decodeUnknownResult(ScoringDocument)(body))).toBe(true);
        expect(field(field(body, "category_weights"), "access_discovery")).toBe(0.35);
      }),
    ),
  );

  it.live("give each checkpoint of 2027-01 its scope, and no scope before 2027-01", () =>
    run(
      Effect.gen(function* () {
        const definitions = (path: string) =>
          Effect.gen(function* () {
            const { body } = yield* get(path);
            return (yield* Schema.decodeUnknownEffect(MethodologyDocument)(body)).checkpoints;
          });
        const current = yield* definitions("/api/v2/methodology/2027-01");
        const scopes = Arr.map(current, ({ id, scope }) => [id, scope]);
        expect(scopes).toEqual(
          Arr.map(version202701.checkpoints, ({ stableId, scope }) => [stableId, scope]),
        );
        const one = yield* get("/api/v2/checkpoints/ia.meta-robots");
        expect(field(one.body, "scope")).toBe("page");
        const older = yield* definitions("/api/v2/methodology/2026-10-30");
        expect(Arr.filter(older, (definition) => "scope" in definition)).toEqual([]);
      }),
    ),
  );

  it.live("list the merged checkpoints and keep the older versions", () =>
    run(
      Effect.gen(function* () {
        const current = yield* get("/api/v2/checkpoints");
        const list = field(current.body, "checkpoints");
        const ids = Arr.map(Arr.isArray(list) ? list : [], (entry) => field(entry, "id"));
        expect(ids).toContain("ia.site-identity-schema");
        expect(ids).not.toContain("ia.json-ld");
        const older = yield* get("/api/v2/methodology/2026-10-30/scoring");
        expect(older.status).toBe(200);
      }),
    ),
  );
});

const post = (path: string, payload: unknown) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: yield* encodeJson(payload),
      }),
    );
    return parseJson(yield* Effect.promise(() => response.text()));
  });

const rpc = (method: string, params: unknown) =>
  Effect.map(post("/mcp", { jsonrpc: "2.0", id: 1, method, params }), (body) =>
    field(body, "result"),
  );

const mcpTool = (name: string, args: unknown) =>
  Effect.map(rpc("tools/call", { name, arguments: args }), (result) =>
    field(result, "structuredContent"),
  );

const listed = (body: unknown): ReadonlyArray<unknown> => {
  const list = field(body, "checkpoints");
  return Arr.map(Arr.isArray(list) ? list : [], (entry) => field(entry, "id"));
};

describe("the agent surfaces give the methodology of the JSON API", () => {
  it.live("the MCP tools default to 2027-01 and take it as a version", () =>
    run(
      Effect.gen(function* () {
        const rest = yield* get("/api/v2/checkpoints");
        for (const args of [{}, { version: "2027-01" }]) {
          const list = yield* mcpTool("list_checkpoints", args);
          expect(field(list, "methodology_version")).toBe("2027-01");
          expect(listed(list)).toEqual(listed(rest.body));
          const scoring = yield* mcpTool("get_methodology", { ...args, document: "scoring" });
          const published = yield* get("/api/v2/methodology/2027-01/scoring");
          expect(scoring).toEqual(published.body);
        }
        const spec = yield* mcpTool("get_methodology", {});
        expect(field(spec, "version")).toBe("2027-01");
        const stats = yield* mcpTool("get_checkpoint_stats", {});
        expect(field(stats, "methodology_version")).toBe("2027-01");
        const changelog = yield* mcpTool("get_methodology", { document: "changelog" });
        expect(changelog).toEqual((yield* get("/api/v2/methodology/changelog")).body);
      }),
    ),
  );

  it.live("the MCP tools keep the older versions", () =>
    run(
      Effect.gen(function* () {
        const rest = yield* get("/api/v2/checkpoints?version=2026-10-30");
        const list = yield* mcpTool("list_checkpoints", { version: "2026-10-30" });
        expect(field(list, "methodology_version")).toBe("2026-10-30");
        expect(listed(list)).toEqual(listed(rest.body));
      }),
    ),
  );

  it.live("every checkpoint surface resolves the ids of 2027-01", () =>
    run(
      Effect.gen(function* () {
        for (const id of ["ia.semantic-structure", "ia.robots-txt", "1.1", "ia.json-ld"]) {
          const rest = (yield* get(`/api/v2/checkpoints/${id}`)).body;
          expect(field(rest, "id")).toEqual(expect.any(String));
          expect(yield* mcpTool("get_checkpoint", { id })).toEqual(rest);
          const contents = field(
            yield* rpc("resources/read", { uri: `isagentready://checkpoints/${id}` }),
            "contents",
          );
          const text = field(Arr.isArray(contents) ? contents[0] : null, "text");
          expect(parseJson(typeof text === "string" ? text : "")).toEqual(rest);
          const a2a = yield* post("/a2a/v1/message:send", {
            message: {
              messageId: "m1",
              role: "ROLE_USER",
              parts: [{ data: { skillId: "explain_checkpoint", arguments: { id } } }],
            },
          });
          const parts = field(field(a2a, "message"), "parts");
          expect(field(Arr.isArray(parts) ? parts[0] : null, "data")).toEqual(rest);
        }
      }),
    ),
  );

  it.live("the stats of a retired checkpoint stay available", () =>
    run(
      Effect.gen(function* () {
        const ids = (value: unknown) => {
          const rows = field(value, "checkpoints");
          return Arr.map(Arr.isArray(rows) ? rows : [], (row) => field(row, "checkpoint_id"));
        };
        for (const args of [{ version: "2026-10-30" }, { include_retired: true }]) {
          const stats = yield* mcpTool("get_checkpoint_stats", { id: "ia.json-ld", ...args });
          expect(ids(stats)).toEqual(["ia.json-ld"]);
        }
      }),
    ),
  );

  it.live("the text of the methodology names its version", () =>
    run(
      Effect.gen(function* () {
        const result = yield* rpc("tools/call", { name: "get_methodology", arguments: {} });
        const content = field(result, "content");
        const text = field(Arr.isArray(content) ? content[0] : null, "text");
        expect(field(parseJson(typeof text === "string" ? text : ""), "version")).toBe("2027-01");
      }),
    ),
  );

  it.live("the methodology resource resolves current and 2027-01", () =>
    run(
      Effect.gen(function* () {
        const rest = (yield* get("/api/v2/methodology")).body;
        for (const version of ["current", "2027-01"]) {
          const contents = field(
            yield* rpc("resources/read", { uri: `isagentready://methodology/${version}` }),
            "contents",
          );
          const text = field(Arr.isArray(contents) ? contents[0] : null, "text");
          expect(parseJson(typeof text === "string" ? text : "")).toEqual(rest);
        }
      }),
    ),
  );
});
