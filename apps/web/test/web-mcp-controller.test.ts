/**
 * The tests of `assets/js/hooks/web-mcp-controller.test.mjs`, ported to Vitest.
 */
import { describe, expect, it } from "vite-plus/test";
import {
  browserModelContext,
  createWebMcpController,
  type ModelContext,
} from "../src/client/web-mcp-controller.ts";
import toolSets from "../src/shell/web-mcp-tools.json";

type Registered = { readonly name: string; readonly execute: (input: unknown) => Promise<unknown> };

describe("WebMCP controller", () => {
  it("registers canonical tools, forwards execution, and unregisters on destroy", async () => {
    const registrations: Array<Registered> = [];
    const signals: Array<AbortSignal> = [];
    const modelContext: ModelContext = {
      registerTool: (tool, options) => {
        registrations.push(tool);
        signals.push(options.signal);
      },
    };
    const executed: Array<{ readonly name: string; readonly input: unknown }> = [];
    const controller = createWebMcpController({
      modelContext,
      tools: [
        {
          name: "get_scan_results",
          description: "Read a scan",
          inputSchema: { type: "object" },
          outputSchema: { type: "object" },
          annotations: { readOnlyHint: true },
        },
      ],
      execute: async (name, input) => {
        executed.push({ name, input });
        return { ok: true, result: { state: "ready" } };
      },
    });
    await controller.mount();
    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.name).toBe("get_scan_results");
    expect(await registrations[0]?.execute({ domain: "example.com" })).toEqual({
      ok: true,
      result: { state: "ready" },
    });
    expect(executed).toEqual([{ name: "get_scan_results", input: { domain: "example.com" } }]);
    controller.destroy();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("is a safe no-op when the browser has no imperative WebMCP API", async () => {
    const executed: Array<string> = [];
    const controller = createWebMcpController({
      modelContext: null,
      tools: [{ name: "scan_website" }],
      execute: async (name) => {
        executed.push(name);
        return { ok: true, result: null };
      },
    });
    await controller.mount();
    controller.destroy();
    expect(executed).toEqual([]);
  });

  it("does not register a name already exposed by a declarative form", async () => {
    const registered: Array<string> = [];
    const controller = createWebMcpController({
      modelContext: {
        registerTool: (tool) => {
          registered.push(tool.name);
        },
      },
      tools: [{ name: "scan_website" }, { name: "get_scan_results" }],
      excludedNames: new Set(["scan_website"]),
      execute: async () => ({ ok: true, result: null }),
    });
    await controller.mount();
    expect(registered).toEqual(["get_scan_results"]);
  });

  it("finds the navigator WebMCP implementation", () => {
    const modelContext: ModelContext = { registerTool: () => undefined };
    const document = { defaultView: { navigator: { modelContext } } };
    expect(browserModelContext(Object.assign(Object.create(null), document))).toBe(modelContext);
  });

  it("resolves cleanly when destroy aborts an in-flight registration", async () => {
    const controller = createWebMcpController({
      modelContext: {
        registerTool: (_tool, { signal }) =>
          new Promise<void>((_resolve, reject) => {
            signal.addEventListener("abort", () => {
              reject(new DOMException("signal is aborted without reason", "AbortError"));
            });
          }),
      },
      tools: [{ name: "scan_website" }, { name: "get_scan_results" }],
      execute: async () => ({ ok: true, result: null }),
    });
    const mounting = controller.mount();
    controller.destroy();
    await expect(mounting).resolves.toBeUndefined();
  });

  it("does not register tools when mount runs after destroy", async () => {
    const registered: Array<string> = [];
    const controller = createWebMcpController({
      modelContext: {
        registerTool: (tool) => {
          registered.push(tool.name);
        },
      },
      tools: [{ name: "scan_website" }],
      execute: async () => ({ ok: true, result: null }),
    });
    controller.destroy();
    await expect(controller.mount()).resolves.toBeUndefined();
    expect(registered).toEqual([]);
  });

  it("resolves cleanly when registerTool rejects", async () => {
    const controller = createWebMcpController({
      modelContext: {
        registerTool: () =>
          Promise.reject(new DOMException("registration failed", "InvalidStateError")),
      },
      tools: [{ name: "scan_website" }],
      execute: async () => ({ ok: true, result: null }),
    });
    await expect(controller.mount()).resolves.toBeUndefined();
  });
});

describe("WebMCP tool sets", () => {
  it("register the tools of the Phoenix pages", () => {
    expect(toolSets.default.map((tool) => tool.name)).toEqual([
      "scan_website",
      "get_scan_results",
      "get_rankings",
      "compare_websites",
    ]);
    expect(toolSets.scan.map((tool) => tool.name)).toContain("request_pdf_report");
    expect(toolSets.monitoring.map((tool) => tool.name)).toContain("setup_monitoring");
  });
});
