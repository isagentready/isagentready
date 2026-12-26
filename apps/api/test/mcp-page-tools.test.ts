/**
 * The page scan tools behind `PAGE_SCANS_ENABLED`. The official SDK client
 * validates each answer against the output schema of its tool. With the switch
 * off, no public answer names the tools.
 */
import { describe, expect, it } from "@effect/vitest";
import { PageScanning } from "@isagentready/db/PageScanning";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { noTestRoutes } from "../src/config/testLane.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";
import {
  type Fields,
  fieldsOf,
  jsonOf,
  listOf,
  parseJson,
  SITE,
  textOf,
} from "./support/mcp-views.ts";
import { completePageScan, completeWithoutDocument } from "./support/pageScans.ts";

const PAGE_TOOLS = ["scan_page", "get_page_results"];
const SECRET = "token-7f3a";
const DOCS = `https://example.com/docs/${SECRET}`;
const TARGET = { url: DOCS, domain: "example.com", path: `/docs/${SECRET}` };
/** Each text that would tell a client of page scans. */
const TRACES = /scan_page|get_page_results|scan-page|page-scans|page-1|one page/u;

interface Setup {
  readonly recorder: Recorder;
  readonly open: Ref.Ref<boolean>;
}

const servicesOf = ({ open, recorder }: Setup) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

type Services = Layer.Success<ReturnType<typeof servicesOf>>;

const run = <A, E>(body: (setup: Setup) => Effect.Effect<A, E, Services>) =>
  Effect.gen(function* () {
    const setup = { recorder: yield* makeRecorder, open: yield* Ref.make(true) };
    return yield* body(setup).pipe(Effect.provide(servicesOf(setup)));
  });

const send = (request: Request, pageScans: boolean) =>
  serve(request, noTestRoutes, false, pageScans).pipe(
    Effect.provideService(PageScansEnabled, pageScans),
  );

const read = (path: string, pageScans: boolean, init?: RequestInit) =>
  send(new Request(`${SITE}${path}`, init), pageScans).pipe(
    Effect.flatMap((response) => Effect.promise(() => response.text())),
  );

const resultOf = (pageScans: boolean, method: string, params: Fields = {}, query = "") =>
  read(`/mcp${query}`, pageScans, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: jsonOf({ jsonrpc: "2.0", id: 1, method, params }),
  }).pipe(Effect.map((text) => fieldsOf(fieldsOf(parseJson(text))["result"])));

/**
 * A connected SDK client that knows the output schemas. `call` fails when an
 * answer does not match them. The clock and the services are those of the test.
 */
const connect = Effect.gen(function* () {
  const context = yield* Effect.context<Services>();
  const runRequest = Effect.runPromiseWith(context);
  const transport = new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), {
    fetch: (input, init) => runRequest(send(new Request(input, init), true)),
  });
  const client = new Client({ name: "page-tools-test", version: "1.0.0" });
  yield* Effect.promise(() => client.connect(transport));
  yield* Effect.promise(() => client.listTools());
  return (name: string, args: Fields) =>
    Effect.map(
      Effect.promise(() => client.callTool({ name, arguments: { ...args } })),
      fieldsOf,
    );
});

const contentOf = (answer: Fields): Fields => fieldsOf(answer["structuredContent"]);
const answerText = (answer: Fields): string =>
  textOf(fieldsOf(listOf(answer["content"])[0])["text"]);
const nameOf = (tool: unknown): string => textOf(fieldsOf(tool)["name"]);
const checkpointsOf = (report: Fields): ReadonlyArray<Fields> =>
  Arr.flatMap([...listOf(report["categories"]), ...listOf(report["panels"])], (section) =>
    Arr.map(listOf(fieldsOf(section)["checkpoints"]), fieldsOf),
  );

const INITIALIZE = {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "test", version: "1.0.0" },
};

describe("the page scan tools with PAGE_SCANS_ENABLED off", () => {
  const documents = [
    "/.well-known/mcp.json",
    "/AGENTS.md",
    "/.well-known/mcp/server-card.json",
    "/.well-known/agent-card.json",
    "/.well-known/agents.json",
    "/.well-known/agent-skills/index.json",
    "/.well-known/skills/index.json",
    "/auth.md",
    "/openapi.json",
  ];

  it.effect("have no trace in the MCP answers and in the public documents", () =>
    run(() =>
      Effect.gen(function* () {
        const answers = [
          jsonOf(yield* resultOf(false, "initialize", INITIALIZE)),
          jsonOf(yield* resultOf(false, "tools/list")),
          ...(yield* Effect.forEach(documents, (path) => read(path, false))),
        ];
        for (const text of answers) {
          expect(text.length).toBeGreaterThan(20);
          expect(text).not.toMatch(TRACES);
        }
        const skill = "/.well-known/agent-skills/scan-page/SKILL.md";
        expect(yield* read(skill, false)).toBe("Skill not found");
        expect(yield* read(skill, true)).toContain("get_page_results");
      }),
    ),
  );

  it.effect("answer as an unknown tool, and store nothing", () =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        for (const name of PAGE_TOOLS) {
          const refused = yield* resultOf(false, "tools/call", { name, arguments: { url: DOCS } });
          const unknown = yield* resultOf(false, "tools/call", { name: "no_tool", arguments: {} });
          expect(refused["isError"]).toBe(true);
          expect(Str.replace(name, "no_tool")(jsonOf(refused))).toBe(jsonOf(unknown));
        }
        expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
      }),
    ),
  );

  it.effect("the switch adds the two tools and the skill, and changes no other entry", () =>
    run(() =>
      Effect.gen(function* () {
        const isNew = (entry: unknown): boolean =>
          Arr.contains([...PAGE_TOOLS, "scan-page"], nameOf(entry));
        const kept = (entries: unknown) => Arr.filter(listOf(entries), (entry) => !isNew(entry));
        const listed = listOf((yield* resultOf(true, "tools/list"))["tools"]);
        expect(Arr.map(Arr.filter(listed, isNew), nameOf)).toEqual(PAGE_TOOLS);
        expect(kept(listed)).toEqual((yield* resultOf(false, "tools/list"))["tools"]);
        for (const [path, key] of [
          ["/.well-known/mcp.json", "tools"],
          ["/.well-known/agent-skills/index.json", "skills"],
        ] as const) {
          const on = fieldsOf(parseJson(yield* read(path, true)));
          const off = fieldsOf(parseJson(yield* read(path, false)));
          expect(listOf(on[key]).length).toBeGreaterThan(listOf(off[key]).length);
          expect({ ...on, [key]: kept(on[key]) }).toEqual(off);
        }
        const guide = Str.split(yield* read("/AGENTS.md", true), "\n");
        for (const tool of listed) {
          expect(guide).toContainEqual(expect.stringContaining(`- \`${nameOf(tool)}\`: `));
        }
        const rest = Arr.filter(guide, (line) => !TRACES.test(line));
        expect(Arr.join(rest, "\n")).toBe(yield* read("/AGENTS.md", false));
      }),
    ),
  );
});

describe("the texts of the page scan tools", () => {
  it.effect("the skill asks for no contract_version, which the tools refuse", () =>
    run(() =>
      Effect.gen(function* () {
        const pageSkill = yield* read("/.well-known/agent-skills/scan-page/SKILL.md", true);
        expect(pageSkill).toContain("## Contract");
        expect(pageSkill).toContain('schema_version: "page-1"');
        expect(pageSkill).not.toContain('contract_version: "');
        expect(pageSkill).toContain("A checkpoint of a panel that failed is not in the issues.");
        const siteSkill = yield* read("/.well-known/agent-skills/scan-website/SKILL.md", true);
        expect(siteSkill).toContain('contract_version: "4.0"');
      }),
    ),
  );

  it.effect("a client that can only read gets no advice to start a page scan", () =>
    run(() =>
      Effect.gen(function* () {
        const params = { name: "get_page_results", arguments: { url: DOCS } };
        const message = (query: string) =>
          Effect.map(resultOf(true, "tools/call", params, query), (answer) =>
            textOf(contentOf(answer)["message"]),
          );
        expect(yield* message("")).toContain("scan_page");
        const readOnly = yield* message("?read_only=1");
        expect(readOnly).toContain("No completed page scan found");
        expect(readOnly).not.toContain("scan_page");
        const instructions = (query: string) =>
          Effect.map(resultOf(true, "initialize", INITIALIZE, query), (answer) =>
            textOf(answer["instructions"]),
          );
        const all = yield* instructions("");
        expect(all).toContain("scan_page");
        expect(all).toContain("get_page_results");
        const readOnlyInstructions = yield* instructions("?read_only=1");
        expect(readOnlyInstructions).toContain("get_page_results");
        expect(readOnlyInstructions).not.toContain("scan_page");
      }),
    ),
  );
});

describe("the index of the agent skills", () => {
  it.effect("gives for each skill the URL and the digest of the file that the site serves", () =>
    run(() =>
      Effect.gen(function* () {
        const index = parseJson(yield* read("/.well-known/agent-skills/index.json", true));
        const skills = Arr.map(listOf(fieldsOf(index)["skills"]), fieldsOf);
        expect(skills.length).toBeGreaterThan(1);
        for (const skill of skills) {
          const url = textOf(skill["url"]);
          expect(Str.startsWith(`${SITE}/`)(url)).toBe(true);
          const file = new TextEncoder().encode(yield* read(Str.slice(SITE.length)(url), true));
          const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", file));
          expect(skill).toMatchObject({
            type: "skill-md",
            digest: `sha256:${Hex.encode(new Uint8Array(digest))}`,
          });
        }
      }),
    ),
  );
});

describe("the definitions of the page scan tools", () => {
  it.effect("have the annotations of the site tools, and follow the scope of the caller", () =>
    run(() =>
      Effect.gen(function* () {
        const listed = Arr.map(listOf((yield* resultOf(true, "tools/list"))["tools"]), fieldsOf);
        const definition = (name: string): Fields =>
          fieldsOf(Arr.filter(listed, (tool) => tool["name"] === name)[0]);
        for (const [page, site] of [
          ["scan_page", "scan_website"],
          ["get_page_results", "get_scan_results"],
        ] as const) {
          expect(definition(page)["annotations"]).toEqual(definition(site)["annotations"]);
          expect(definition(page)["outputSchema"]).toMatchObject({ type: "object" });
        }
        const readOnly = yield* resultOf(true, "tools/list", {}, "?read_only=1");
        const names = Arr.map(listOf(readOnly["tools"]), nameOf);
        expect(names).toContain("get_page_results");
        expect(names).not.toContain("scan_page");
        const checkpoints = yield* resultOf(true, "tools/list", {}, "?toolsets=checkpoints");
        expect(jsonOf(checkpoints)).not.toMatch(TRACES);
      }),
    ),
  );

  it.effect("have output schemas that refuse an incomplete answer", () =>
    run(() =>
      Effect.gen(function* () {
        const listed = listOf((yield* resultOf(true, "tools/list"))["tools"]);
        const validator = new AjvJsonSchemaValidator();
        for (const name of PAGE_TOOLS) {
          const tool = fieldsOf(Arr.filter(listed, (entry) => nameOf(entry) === name)[0]);
          const validate = validator.getValidator({ ...fieldsOf(tool["outputSchema"]) });
          for (const answer of [
            {},
            { state: "started" },
            { state: "not_found" },
            { schema_version: "page-1" },
          ]) {
            expect(validate(answer).valid, jsonOf(answer)).toBe(false);
          }
        }
      }),
    ),
  );
});

/** The report withholds the page score and each number that shows it. */
const expectNoScore = (report: Fields) => {
  expect(report).toMatchObject({ page_score: null, score_bands: null });
  const categories = Arr.map(listOf(report["categories"]), fieldsOf);
  const issues = Arr.map(listOf(report["issues"]), fieldsOf);
  expect(categories.length).toBeGreaterThan(0);
  expect(issues.length).toBeGreaterThan(0);
  expect(Arr.filter(categories, ({ percentage }) => percentage !== null)).toEqual([]);
  expect(Arr.filter(issues, ({ score_impact }) => score_impact !== null)).toEqual([]);
};

/** The log of an effect. A client that connects in it also sends its requests in it. */
const logOf = <E, R>(effect: Effect.Effect<void, E, R>) =>
  Effect.suspend(() => {
    const lines: Array<unknown> = [];
    const logger = Logger.layer([Logger.map(Logger.formatJson, (line) => void lines.push(line))]);
    return Effect.map(Effect.provide(effect, logger), () => Arr.join(Arr.map(lines, String), "\n"));
  });

const expectError = <E, R>(call: Effect.Effect<Fields, E, R>, text: string) =>
  Effect.map(call, (answer) => {
    expect(answer["isError"]).toBe(true);
    expect(answerText(answer)).toContain(text);
  });

describe("scan_page and get_page_results with the SDK client", () => {
  it.live("go from the start to the report", () =>
    run(({ recorder }) =>
      Effect.gen(function* () {
        const call = yield* connect;
        const missing = contentOf(yield* call("get_page_results", { url: DOCS }));
        expect(missing).toMatchObject({ state: "not_found", target: TARGET, report_url: null });

        const started = contentOf(yield* call("scan_page", { url: `${DOCS}?a=1#b`, locale: "nl" }));
        const id = textOf(started["id"]);
        expect(started).toMatchObject({
          state: "started",
          target: TARGET,
          report_url: expect.stringMatching(new RegExp(`/nl/scan/example\\.com/pages/${id}$`, "u")),
        });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([id]);
        // An active page scan is a started state too, and takes no second unit.
        expect(contentOf(yield* call("scan_page", { url: DOCS }))["id"]).toBe(id);

        for (const state of ["pending", "running"]) {
          const active = contentOf(yield* call("get_page_results", { url: DOCS }));
          expect(active).toMatchObject({ state, id, target: TARGET, report_url: null });
          yield* (yield* PageScanning).markRunning(id);
        }

        yield* completePageScan(id);
        const report = contentOf(yield* call("get_page_results", { url: DOCS }));
        expect(report).toMatchObject({ schema_version: "page-1", id });
        expectNoScore(report);
        // The text is shorter than the report. It names the source of the steps for this page.
        const text = answerText(yield* call("get_page_results", { url: DOCS }));
        expect(text).toContain("Read structuredContent");
        // The issues leave out the panels, so each failed checkpoint has its own steps.
        const failed = Arr.filter(checkpointsOf(report), ({ status }) =>
          /^(?:fail|partial)$/u.test(textOf(status)),
        );
        expect(failed.length).toBeGreaterThan(listOf(report["issues"]).length);
        for (const checkpoint of failed) {
          expect(checkpoint["fix"], textOf(checkpoint["checkpoint_id"])).toBeTruthy();
          expect(checkpoint["verify"], textOf(checkpoint["checkpoint_id"])).toBeTruthy();
        }
        expect(text).not.toContain("get_checkpoint");
        expect(contentOf(yield* call("scan_page", { url: DOCS }))).toEqual(report);
        const dutch = contentOf(yield* call("scan_page", { url: DOCS, locale: "nl" }));
        expect(dutch["report_url"]).toContain("/nl/");
        expectNoScore(dutch);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([id]);

        const failing = contentOf(
          yield* call("get_page_results", { url: DOCS, only_failing: true }),
        );
        expect(new Set(Arr.map(failed, ({ status }) => status))).toEqual(
          new Set(["fail", "partial"]),
        );
        expect(failed.length).toBeLessThan(checkpointsOf(report).length);
        expect(checkpointsOf(failing)).toEqual(failed);
        expect(failing["issues"]).toEqual(report["issues"]);
        expectNoScore(failing);
      }),
    ),
  );

  it.live("answer for a blocked page, and for a page scan that failed", () =>
    run(() =>
      Effect.gen(function* () {
        const call = yield* connect;
        const blocked = contentOf(yield* call("scan_page", { url: DOCS }));
        yield* completePageScan(textOf(blocked["id"]), 403);
        const report = contentOf(yield* call("get_page_results", { url: DOCS }));
        expect(report).toMatchObject({ outcome: { status: "not_measurable" } });
        expect(report["access_gate"]).not.toBeNull();

        const url = "https://example.com/failed";
        const failed = contentOf(yield* call("scan_page", { url }));
        yield* (yield* PageScanning).failScan(textOf(failed["id"]), "Domain not found.");
        const answer = contentOf(yield* call("get_page_results", { url }));
        expect(answer).toMatchObject({ state: "not_found" });
      }),
    ),
  );

  it.effect("shows the active page scan and not the older report of the page", () =>
    run(() =>
      Effect.gen(function* () {
        const call = yield* connect;
        const first = textOf(contentOf(yield* call("scan_page", { url: DOCS }))["id"]);
        yield* completePageScan(first);
        yield* TestClock.adjust("2 hours");
        // After the cooldown, the old report stays the answer until a new page scan starts.
        const old = contentOf(yield* call("get_page_results", { url: DOCS }));
        expect(old["id"]).toBe(first);
        const second = contentOf(yield* call("scan_page", { url: DOCS }));
        expect(second["id"]).not.toBe(first);
        const active = contentOf(yield* call("get_page_results", { url: DOCS }));
        expect(active).toMatchObject({ state: "pending", id: second["id"] });
      }),
    ),
  );

  it.live("give a tool error with a code for a refused URL and for each limit", () =>
    run(({ open, recorder }) =>
      Effect.gen(function* () {
        const call = yield* connect;
        for (const name of PAGE_TOOLS) {
          const refused = yield* call(name, { url: "http://127.0.0.1/docs" });
          expect(refused).toMatchObject({
            isError: true,
            _meta: { "io.isagentready/error": { code: "invalid_url" } },
          });
          const wrong = yield* call(name, { url: DOCS, contract_version: "4.0" });
          expect(answerText(wrong)).toContain("additional_property");
        }
        for (const page of Arr.range(1, 5)) {
          const result = yield* call("scan_page", { url: `https://example.com/${page}` });
          expect(contentOf(result)).toMatchObject({ state: "started" });
        }
        const budget = yield* call("scan_page", { url: DOCS });
        expect(budget).toMatchObject({
          isError: true,
          _meta: { "io.isagentready/error": { code: "rate_limited" } },
        });
        yield* Ref.set(open, false);
        expect(yield* call("scan_page", { url: "https://other.example/" })).toMatchObject({
          isError: true,
          _meta: { "io.isagentready/error": { code: "rate_limited", retry_after_seconds: 60 } },
        });
        // A read takes no burst token.
        const stored = yield* call("get_page_results", { url: "https://example.com/1" });
        expect(contentOf(stored)).toMatchObject({ state: "pending" });
        expect(yield* Ref.get(recorder.startedPages)).toHaveLength(5);
      }),
    ),
  );

  it.live("give a text, and log no path, when a result is not readable", () =>
    run(() =>
      Effect.gen(function* () {
        const log = yield* logOf(
          Effect.gen(function* () {
            const call = yield* connect;
            const id = textOf(contentOf(yield* call("scan_page", { url: DOCS }))["id"]);
            yield* completeWithoutDocument(id);
            for (const name of PAGE_TOOLS) {
              yield* expectError(call(name, { url: DOCS }), "not readable");
            }
          }),
        );
        expect(log).toContain("Completed page scan without a readable document");
        expect(log).not.toContain(SECRET);
      }),
    ),
  );

  it.live("give a text, and log no path, when the quota or the database does not answer", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        const log = yield* logOf(
          Effect.gen(function* () {
            const withoutQuota = yield* connect.pipe(
              Effect.provideService(ScanQuota, {
                ...quota,
                consume: () => Effect.die("no answer"),
              }),
            );
            yield* expectError(withoutQuota("scan_page", { url: DOCS }), "could not be started");
            const call = yield* connect;
            const id = textOf(contentOf(yield* call("scan_page", { url: DOCS }))["id"]);
            yield* completePageScan(id);
            yield* (yield* SqlClient.SqlClient)`DROP TABLE benchmark_reports`;
            for (const name of PAGE_TOOLS) {
              yield* expectError(call(name, { url: DOCS }), "temporarily unavailable");
            }
          }),
        );
        expect(log).toContain("@isagentready/db/DatabaseError");
        expect(log).toMatch(/"failure":"[^"]+"/u);
        expect(log).not.toContain(SECRET);
      }),
    ),
  );
});
