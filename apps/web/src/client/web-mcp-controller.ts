/**
 * Registers the imperative WebMCP tools of a page. A port of `assets/js/hooks/web-mcp-controller.mjs`.
 * The browser calls `execute`, and the controller forwards the call to the server.
 */
import { attempt } from "./attempt.ts";

/** The browser-safe definition of one tool. */
export type WebMcpTool = {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
  readonly outputSchema?: unknown;
  readonly annotations?: unknown;
};

/** A JSON value. */
type JsonValue =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };

/** The reply of one tool call, as `IsagentreadyWeb.WebMCP.execute/3` returns it. */
export type WebMcpReply =
  | { readonly ok: true; readonly result: JsonValue }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: string;
        readonly message: string;
        readonly details?: JsonValue;
      };
    };

type RegisteredTool = {
  readonly name: string;
  readonly description: string | undefined;
  readonly inputSchema: unknown;
  readonly outputSchema: unknown;
  readonly annotations: unknown;
  readonly execute: (input: unknown) => Promise<WebMcpReply>;
};

/** The part of `navigator.modelContext` that the controller uses. */
export type ModelContext = {
  readonly registerTool?: (
    tool: RegisteredTool,
    options: { readonly signal: AbortSignal },
  ) => unknown;
};

type WebMcpController = {
  readonly mount: () => Promise<void>;
  readonly destroy: () => void;
};

type ControllerOptions = {
  readonly modelContext: ModelContext | null | undefined;
  readonly tools: ReadonlyArray<WebMcpTool>;
  readonly excludedNames?: ReadonlySet<string> | undefined;
  readonly execute: (name: string, input: unknown) => Promise<WebMcpReply>;
};

export const createWebMcpController = ({
  modelContext,
  tools,
  excludedNames = new Set(),
  execute,
}: ControllerOptions): WebMcpController => {
  const abortController = new AbortController();
  return {
    mount: async () => {
      const register = modelContext?.registerTool;
      if (typeof register !== "function" || abortController.signal.aborted) {
        return;
      }
      await Promise.allSettled(
        tools
          .filter((tool) => !excludedNames.has(tool.name))
          .map((tool) =>
            attempt(() =>
              register.call(
                modelContext,
                {
                  name: tool.name,
                  description: tool.description,
                  inputSchema: tool.inputSchema,
                  outputSchema: tool.outputSchema,
                  annotations: tool.annotations,
                  execute: (input) => execute(tool.name, input ?? {}),
                },
                { signal: abortController.signal },
              ),
            ),
          ),
      );
    },
    destroy: () => {
      abortController.abort();
    },
  };
};

type ModelContextHost = { readonly modelContext?: ModelContext | undefined };

const hasModelContext = (value: unknown): value is ModelContextHost =>
  typeof value === "object" && value !== null && "modelContext" in value;

/** The WebMCP implementation of the browser: `document.modelContext` or `navigator.modelContext`. */
export const browserModelContext = (documentObject: Document): ModelContext | undefined => {
  if (hasModelContext(documentObject) && documentObject.modelContext !== undefined) {
    return documentObject.modelContext;
  }
  const navigatorObject = documentObject.defaultView?.navigator;
  return hasModelContext(navigatorObject) ? navigatorObject.modelContext : undefined;
};

/** The tool names that a declarative form (`<form toolname>`) already exposes. */
export const declarativeToolNames = (documentObject: Document): ReadonlySet<string> =>
  new Set(
    Array.from(documentObject.querySelectorAll("form[toolname]"), (form) =>
      form.getAttribute("toolname"),
    ).filter((name): name is string => name !== null),
  );
