/**
 * The MCP endpoint with the official TypeScript SDK as the client
 * (`@modelcontextprotocol/sdk`). The SDK negotiates the legacy protocol,
 * validates each result with its schemas, and checks the structured content
 * of a tool call against the output schema of the tool.
 */
import { describe, expect, it } from "@effect/vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

type Services = Layer.Success<ReturnType<typeof services>>;

/** A connected SDK client whose `fetch` sends each request to the Worker in memory. */
const connect = Effect.gen(function* () {
  const context = yield* Effect.context<Services>();
  const run = Effect.runPromiseWith(context);
  const transport = new StreamableHTTPClientTransport(new URL("https://api.example/mcp"), {
    fetch: (input, init) => run(serve(new Request(input, init))),
  });
  const client = new Client({ name: "sdk-test", version: "1.0.0" });
  yield* Effect.promise(() => client.connect(transport));
  return client;
});

const run = <A, E>(body: (client: Client) => Effect.Effect<A, E, Services>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* Effect.gen(function* () {
      const client = yield* connect;
      const result = yield* body(client);
      yield* Effect.promise(() => client.close());
      return result;
    }).pipe(Effect.provide(services(recorder, open)));
  });

describe("the MCP endpoint with the official SDK client", () => {
  it.live("initializes, lists the tools, resources and templates", () =>
    run((client) =>
      Effect.gen(function* () {
        expect(client.getServerVersion()).toEqual({
          name: "com.isagentready/scanner",
          version: "1.0.0",
        });
        const tools = yield* Effect.promise(() => client.listTools());
        expect(Arr.map(tools.tools, (tool) => tool.name)).toContain("get_scan_results");
        expect(Arr.map(tools.tools, (tool) => tool.name)).not.toContain("setup_monitoring");
        const resources = yield* Effect.promise(() => client.listResources());
        expect(resources.resources[0]?.uri).toBe("ui://isagentready/score-report.html");
        const templates = yield* Effect.promise(() => client.listResourceTemplates());
        expect(templates.resourceTemplates).toHaveLength(2);
      }),
    ),
  );

  it.live("reads the scorecard and a checkpoint resource", () =>
    run((client) =>
      Effect.gen(function* () {
        const scorecard = yield* Effect.promise(() =>
          client.readResource({ uri: "ui://isagentready/score-report.html" }),
        );
        expect(scorecard.contents[0]?.mimeType).toBe("text/html;profile=mcp-app");
        const checkpoint = yield* Effect.promise(() =>
          client.readResource({ uri: "isagentready://checkpoints/ia.robots-txt" }),
        );
        expect(checkpoint.contents[0]?.mimeType).toBe("application/json");
      }),
    ),
  );

  it.live("calls tools, and the SDK accepts each structured result for its output schema", () =>
    run((client) =>
      Effect.gen(function* () {
        yield* completedScan("site.example.com", completeResult());
        // The SDK validates structured content only for the tools it has listed.
        yield* Effect.promise(() => client.listTools());
        const report = yield* Effect.promise(() =>
          client.callTool({ name: "get_scan_results", arguments: { domain: "site.example.com" } }),
        );
        expect(report.isError).toBeUndefined();
        expect(report.structuredContent).toMatchObject({ schema_version: "3" });
        const reportV4 = yield* Effect.promise(() =>
          client.callTool({
            name: "get_scan_results",
            arguments: { domain: "site.example.com", contract_version: "4.0", locale: "nl" },
          }),
        );
        expect(reportV4.isError).toBeUndefined();
        expect(reportV4.structuredContent).toMatchObject({
          schema_version: "4",
          contract_version: "4.0",
        });
        yield* completedScan("blocked.example.com", completeResult(["1.8"]));
        const blockedV4 = yield* Effect.promise(() =>
          client.callTool({
            name: "get_scan_results",
            arguments: { domain: "blocked.example.com", contract_version: "4.0" },
          }),
        );
        expect(blockedV4.isError).toBeUndefined();
        expect(blockedV4.structuredContent).toMatchObject({
          schema_version: "4",
          outcome: { status: "not_measurable" },
          overall_score: null,
          letter_grade: null,
        });
        const missing = yield* Effect.promise(() =>
          client.callTool({ name: "get_scan_results", arguments: { domain: "nope.example" } }),
        );
        expect(missing.structuredContent).toMatchObject({ state: "not_found" });
        const rankings = yield* Effect.promise(() =>
          client.callTool({ name: "get_rankings", arguments: { limit: 5 } }),
        );
        expect(rankings.structuredContent).toMatchObject({ total: 1 });
        const definition = yield* Effect.promise(() =>
          client.callTool({ name: "get_checkpoint", arguments: { id: "1.1" } }),
        );
        expect(definition.structuredContent).toMatchObject({ id: "ia.robots-txt" });
        const methodology = yield* Effect.promise(() =>
          client.callTool({ name: "get_methodology", arguments: { document: "scoring" } }),
        );
        expect(methodology.isError).toBeUndefined();
      }),
    ),
  );

  it.live("answers a tool error for invalid arguments and for missing owner credentials", () =>
    run((client) =>
      Effect.gen(function* () {
        const invalid = yield* Effect.promise(() =>
          client.callTool({ name: "get_rankings", arguments: { limit: 500 } }),
        );
        expect(invalid.isError).toBe(true);
        const owner = yield* Effect.promise(() =>
          client.callTool({
            name: "get_monitoring_status",
            arguments: { site_id: "6f1d1c3e-0000-4000-8000-000000000301" },
          }),
        );
        expect(owner).toMatchObject({
          isError: true,
          content: [{ type: "text", text: "Monitoring credentials are invalid." }],
        });
      }),
    ),
  );
});
