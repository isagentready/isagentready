/**
 * The browser-session WebMCP tools of a page. A port of `IsagentreadyWeb.WebMCP` (the tool sets)
 * and of the `WebMCP` hook. The page renders the tool definitions in `#webmcp-tools`, and the
 * browser registers them with `navigator.modelContext` after hydration.
 */
import { createServerFn } from "@tanstack/react-start";
import { useEffect, type ReactElement } from "react";
import {
  browserModelContext,
  createWebMcpController,
  declarativeToolNames,
  type WebMcpReply,
  type WebMcpTool,
} from "../client/web-mcp-controller.ts";
import toolSets from "./web-mcp-tools.json";

/** The tool set of a page. The scan page adds the report tool, monitoring adds its own tools. */
export type WebMcpToolSet = "default" | "scan" | "monitoring";

const webMcpTools = (set: WebMcpToolSet): ReadonlyArray<WebMcpTool> => toolSets[set];

const failure = (code: string, message: string): WebMcpReply => ({
  ok: false,
  error: { code, message },
});

type ToolCall = { readonly name: string; readonly arguments: unknown };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isToolCall = (value: unknown): value is ToolCall =>
  isRecord(value) && typeof value["name"] === "string" && "arguments" in value;

/**
 * Runs one tool on the server. The API unit connects the tool execution of the API Worker here.
 * Until then each known tool answers `unavailable`, and an unknown tool answers `unknown_tool`,
 * as `IsagentreadyWeb.WebMCP.execute/3` does.
 */
const executeWebMcpTool = createServerFn({ method: "POST" })
  .validator((input: unknown): ToolCall =>
    isToolCall(input) ? input : { name: "", arguments: null },
  )
  .handler(async ({ data }): Promise<WebMcpReply> => {
    if (data.name === "" || data.arguments === null) {
      return failure("invalid_arguments", "Tool name and arguments are required.");
    }
    const known = Object.values(toolSets).some((set) =>
      set.some((tool) => tool.name === data.name),
    );
    return known
      ? failure("unavailable", "This tool is not available yet.")
      : failure("unknown_tool", "Unknown WebMCP tool.");
  });

export const WebMcpTools = ({ set }: { readonly set: WebMcpToolSet }): ReactElement => {
  const tools = webMcpTools(set);
  useEffect(() => {
    const controller = createWebMcpController({
      modelContext: browserModelContext(document),
      tools,
      excludedNames: declarativeToolNames(document),
      execute: (name, input) => executeWebMcpTool({ data: { name, arguments: input } }),
    });
    void controller.mount().catch(() => undefined);
    return controller.destroy;
  }, [tools]);
  return (
    <div
      id="webmcp-tools"
      className="hidden"
      data-tools={JSON.stringify(tools)}
      aria-hidden="true"
    />
  );
};
