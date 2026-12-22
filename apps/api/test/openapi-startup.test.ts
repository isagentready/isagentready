/**
 * The OpenAPI text and its raw report schemas build on the first request to `/openapi.json`,
 * not at the start of the Worker: the start of a Worker has a CPU limit of 1 s (cutover
 * runbook, gap 11). The output schemas of the page scan tools build on the first request that
 * lists them, for the same reason.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { vi } from "vite-plus/test";

type DocumentModule = typeof import("../src/http/contract/document.ts");
type PageToolSchemasModule = typeof import("../src/mcp/pageToolSchemas.ts");
type ReportOpenApiModule = typeof import("@isagentready/report/openapi");
type ReportJsonSchemaModule = typeof import("@isagentready/report/json-schema");

const calls = vi.hoisted(() => ({
  contractDocument: 0,
  scanResultOpenApi: 0,
  reportV4OpenApi: 0,
  contractComponents: 0,
  toOpenApi: 0,
  pageOutputSchemas: 0,
}));

vi.mock("../src/http/contract/document.ts", (importOriginal) =>
  importOriginal<DocumentModule>().then((original) => ({
    ...original,
    contractDocument: (pageScans: boolean): Record<string, unknown> => {
      calls.contractDocument += 1;
      return original.contractDocument(pageScans);
    },
  })),
);

vi.mock("../src/mcp/pageToolSchemas.ts", (importOriginal) =>
  importOriginal<PageToolSchemasModule>().then((original) => ({
    ...original,
    pageOutputSchemas: () => {
      calls.pageOutputSchemas += 1;
      return original.pageOutputSchemas();
    },
  })),
);

vi.mock("@isagentready/report/openapi", (importOriginal) =>
  importOriginal<ReportOpenApiModule>().then((original) => ({
    ...original,
    scanResultOpenApi: () => {
      calls.scanResultOpenApi += 1;
      return original.scanResultOpenApi();
    },
    reportV4OpenApi: () => {
      calls.reportV4OpenApi += 1;
      return original.reportV4OpenApi();
    },
    contractComponents: () => {
      calls.contractComponents += 1;
      return original.contractComponents();
    },
  })),
);

vi.mock("@isagentready/report/json-schema", (importOriginal) =>
  importOriginal<ReportJsonSchemaModule>().then((original) => ({
    ...original,
    toOpenApi: (value: Parameters<ReportJsonSchemaModule["toOpenApi"]>[0]) => {
      calls.toOpenApi += 1;
      return original.toOpenApi(value);
    },
  })),
);

// The views import each message of the catalog as a separate module. The test runner loads all of
// them, which takes most of the time limit. The bundle of the Worker has only the used messages.
vi.mock("@isagentready/mcp-app/views", () => ({ appHtml: () => "", scorecardHtml: () => "" }));

const off = { mcpApp: false, pageScans: false };

describe("the OpenAPI route", () => {
  it.effect("builds no contract document or OpenAPI schemas on load or non-OpenAPI requests", () =>
    Effect.gen(function* () {
      const { discoveryRoutes } = yield* Effect.promise(() => import("../src/discovery/routes.ts"));
      yield* Effect.promise(() => import("../src/http/Api.ts"));
      expect(calls).toEqual({
        contractDocument: 0,
        scanResultOpenApi: 0,
        reportV4OpenApi: 0,
        contractComponents: 0,
        toOpenApi: 0,
        pageOutputSchemas: 0,
      });

      const app = HttpRouter.toWebHandler(discoveryRoutes(off), { disableLogger: true });
      const agentResponse = yield* Effect.promise(() =>
        app.handler(
          new Request("https://isagentready.com/.well-known/agent.json", {
            headers: { accept: "application/json" },
          }),
        ),
      ).pipe(Effect.ensuring(Effect.promise(app.dispose)));
      expect(agentResponse.status).toBe(200);
      expect(calls).toEqual({
        contractDocument: 0,
        scanResultOpenApi: 0,
        reportV4OpenApi: 0,
        contractComponents: 0,
        toOpenApi: 0,
        pageOutputSchemas: 0,
      });

      const openApiApp = HttpRouter.toWebHandler(discoveryRoutes(off), { disableLogger: true });
      const openApiResponse = yield* Effect.promise(() =>
        openApiApp.handler(new Request("https://isagentready.com/openapi.json")),
      ).pipe(Effect.ensuring(Effect.promise(openApiApp.dispose)));
      expect(openApiResponse.status).toBe(200);
      expect(calls.contractDocument).toBe(1);
      expect(calls.scanResultOpenApi).toBeGreaterThanOrEqual(1);
      expect(calls.reportV4OpenApi).toBe(1);
      expect(calls.contractComponents).toBe(1);
      expect(calls.toOpenApi).toBeGreaterThan(0);
      expect(calls.pageOutputSchemas).toBe(0);

      const pagesApp = HttpRouter.toWebHandler(discoveryRoutes({ ...off, pageScans: true }), {
        disableLogger: true,
      });
      const document = new URL("https://isagentready.com/.well-known/mcp.json");
      yield* Effect.promise(() => pagesApp.handler(new Request(document))).pipe(
        Effect.andThen(Effect.promise(() => pagesApp.handler(new Request(document)))),
        Effect.ensuring(Effect.promise(pagesApp.dispose)),
      );
      expect(calls.pageOutputSchemas).toBe(1);
    }),
  );
});
