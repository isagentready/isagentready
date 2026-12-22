/**
 * The client of the MCP Apps bridge (JSON-RPC over `postMessage`, protocol
 * `2026-01-26`) for a view in the iframe of a host. It imports no Effect and
 * no SDK, so a view stays small.
 *
 * - It sends `ui/initialize`, and `ui/notifications/initialized` as the first
 *   message after the answer. It has no timeout for this answer: a slow host
 *   can still connect.
 * - Each request gives a `BridgeReply`. A request never rejects. The client
 *   ignores an answer that arrives after the timeout or after the teardown.
 * - `ui/resource-teardown` ends the connection: each open request gives the
 *   failure `closed`, and later notifications do nothing.
 *
 * docs/architecture/mcp-app-views.md describes the package.
 */
import { type Fields, fieldsOf, isFields, listOf, numberOf, stringOf } from "./values.ts";

const PROTOCOL_VERSION = "2026-01-26";
const TOOL_TIMEOUT_MS = 30_000;
const CONTEXT_TIMEOUT_MS = 10_000;

/** Why a request gave no value. */
export type BridgeFailure =
  | { readonly kind: "not_connected" }
  | { readonly kind: "closed" }
  | { readonly kind: "timeout" }
  /** The host does not announce the capability, so the client sent nothing. */
  | { readonly kind: "unsupported" }
  /** `postMessage` cannot copy the arguments, for example a `Proxy`. */
  | { readonly kind: "not_sent" }
  /** The answer does not have the shape of the protocol. */
  | { readonly kind: "malformed" }
  /** The host answered with an error. `code` is `null` for a result with `isError`. */
  | { readonly kind: "refused"; readonly code: number | null; readonly message: string };

type BridgeReply<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly failure: BridgeFailure };

/** The result of a tool. A tool error is a result with `isError`, not a `BridgeFailure`. */
export interface ToolResult {
  readonly isError: boolean;
  /** The text blocks of the result, with a space between two blocks. */
  readonly text: string;
  readonly structuredContent: Fields | null;
  /** The metadata of the result. The assistant does not get it. */
  readonly meta: Fields;
}

/** The part of the host context that a view uses. `null`: the host gives no usable value. */
export interface HostContext {
  readonly theme: "light" | "dark" | null;
  readonly locale: string | null;
  readonly fontSans: string | null;
  readonly maxWidth: number | null;
  readonly maxHeight: number | null;
  /** The edges in pixels that the host covers. */
  readonly safeArea: Readonly<Record<"top" | "right" | "bottom" | "left", number>>;
}

/** The context before the host gives one. */
export const emptyContext: HostContext = {
  theme: null,
  locale: null,
  fontSans: null,
  maxWidth: null,
  maxHeight: null,
  safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
};

/** One text block of the model context. */
interface ContextBlock {
  readonly text: string;
  /** The title that ChatGPT shows for the block. */
  readonly title?: string;
}

/** A value that `postMessage` can copy. */
type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

/** The two directions of the message channel to the host. */
export interface HostPort {
  readonly send: (message: Fields) => void;
  readonly listen: (receive: (message: unknown) => void) => void;
}

/** The part of the browser `Window` that `parentPort` uses. */
interface ViewWindow {
  readonly parent: { readonly postMessage: (message: unknown, targetOrigin: string) => void };
  readonly addEventListener: (
    type: "message",
    listener: (event: { readonly source: unknown; readonly data: unknown }) => void,
  ) => void;
}

/**
 * The channel to the parent window. It accepts a message only when its source
 * is the parent window: each other window can also post to the view. The
 * origin of a host is not known, so `send` cannot name it.
 */
export const parentPort = (view: ViewWindow): HostPort => ({
  send: (message) => view.parent.postMessage(message, "*"),
  listen: (receive) =>
    view.addEventListener("message", (event) => {
      if (event.source === view.parent) {
        receive(event.data);
      }
    }),
});

export interface BridgeHandlers {
  /** Runs after the connection and after each change, with the complete context. */
  readonly onHostContext: (context: HostContext) => void;
  /** The host refuses the connection. Each request gives `not_connected` until a new connection. */
  readonly onRefused?: () => void;
  /** The arguments of the tool call that opened the view. */
  readonly onToolInput?: (args: Fields) => void;
  readonly onToolResult: (result: ToolResult) => void;
  readonly onToolCancelled?: () => void;
  /** Runs before the answer to `ui/resource-teardown`. Stop each timer here. */
  readonly onTeardown?: () => void;
  /** A message outside the protocol, for a host that does not use the bridge. */
  readonly onUnknownMessage?: (message: Fields) => void;
}

interface BridgeOptions {
  readonly port: HostPort;
  readonly appInfo: { readonly name: string; readonly version: string };
  readonly displayModes: ReadonlyArray<"inline" | "fullscreen">;
  readonly handlers: BridgeHandlers;
  /** Runs a callback after a delay and returns a cancel function. The default uses `setTimeout`. */
  readonly schedule?: (callback: () => void, delayMs: number) => () => void;
}

export interface Bridge {
  readonly status: () => State["kind"];
  /** Asks the host for a connection again. Does something only after a refusal. */
  readonly reconnect: () => void;
  /** Whether the host announces `openLinks`. Synchronous, for use in a click handler. */
  readonly canOpenLinks: () => boolean;
  /** Calls a tool of the MCP server through the host. The default timeout is 30 s. */
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, Json>>,
    timeoutMs?: number,
  ) => Promise<BridgeReply<ToolResult>>;
  /** Asks the host to open a URL. No timeout: the host can ask the user first. */
  readonly openLink: (url: string) => Promise<BridgeReply<null>>;
  /** Replaces the model context of this view. An empty list clears it. */
  readonly updateModelContext: (blocks: ReadonlyArray<ContextBlock>) => Promise<BridgeReply<null>>;
  /** Tells the host the size of the content. Does nothing without a connection. */
  readonly notifySize: (size: { readonly width: number; readonly height: number }) => void;
}

type State =
  | { readonly kind: "connecting" }
  | { readonly kind: "refused" }
  | { readonly kind: "connected"; readonly capabilities: Fields }
  | { readonly kind: "closed" };

const failed = (failure: BridgeFailure): BridgeReply<never> => ({ ok: false, failure });

const defaultSchedule = (callback: () => void, delayMs: number): (() => void) => {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
};

const contentText = (content: unknown): string =>
  listOf(content)
    .map(fieldsOf)
    .flatMap((block) =>
      block["type"] === "text" && typeof block["text"] === "string" ? [block["text"]] : [],
    )
    .join(" ");

const isOptionalFlag = (value: unknown): boolean =>
  value === undefined || typeof value === "boolean";

const isContentBlock = (value: unknown): boolean =>
  isFields(value) &&
  typeof value["type"] === "string" &&
  (value["type"] !== "text" || typeof value["text"] === "string");

/**
 * Whether an answer to `tools/call` has the shape of a tool result. A field of
 * another type is no success: the view could show it as an empty result.
 */
const isToolAnswer = (value: unknown): value is Fields =>
  isFields(value) &&
  isOptionalFlag(value["isError"]) &&
  (value["content"] === undefined ||
    (Array.isArray(value["content"]) && value["content"].every(isContentBlock))) &&
  (value["structuredContent"] === undefined || isFields(value["structuredContent"]));

/**
 * Reads a tool result. `null`: the value is no object. It accepts a field of
 * another type as absent, because a host without the bridge sends only a part.
 */
export const parseToolResult = (value: unknown): ToolResult | null => {
  if (!isFields(value)) {
    return null;
  }
  const structured = value["structuredContent"];
  return {
    isError: value["isError"] === true,
    text: contentText(value["content"]),
    structuredContent: isFields(structured) ? structured : null,
    meta: fieldsOf(value["_meta"]),
  };
};

const readContext = (context: Fields): HostContext => {
  const theme = context["theme"];
  const variables = fieldsOf(fieldsOf(context["styles"])["variables"]);
  const limits = fieldsOf(context["containerDimensions"]);
  const insets = fieldsOf(context["safeAreaInsets"]);
  const inset = (side: string): number => Math.max(0, numberOf(insets[side]) ?? 0);
  return {
    theme: theme === "light" || theme === "dark" ? theme : null,
    locale: stringOf(context["locale"]),
    fontSans: stringOf(variables["--font-sans"]) || null,
    maxWidth: numberOf(limits["maxWidth"]),
    maxHeight: numberOf(limits["maxHeight"]),
    safeArea: {
      top: inset("top"),
      right: inset("right"),
      bottom: inset("bottom"),
      left: inset("left"),
    },
  };
};

const replyOf = (message: Fields): BridgeReply<unknown> => {
  const error = message["error"];
  return error === undefined
    ? { ok: true, value: message["result"] }
    : failed({
        kind: "refused",
        code: numberOf(fieldsOf(error)["code"]),
        message: stringOf(fieldsOf(error)["message"]) ?? "",
      });
};

/** The reply of a request with an empty result. `isError` in the result is a refusal. */
const emptyReply = (reply: BridgeReply<unknown>): BridgeReply<null> => {
  if (!reply.ok) {
    return reply;
  }
  if (!isFields(reply.value) || !isOptionalFlag(reply.value["isError"])) {
    return failed({ kind: "malformed" });
  }
  return reply.value["isError"] === true
    ? failed({ kind: "refused", code: null, message: "" })
    : { ok: true, value: null };
};

/** Connects the view to its host. See the module comment. */
export const connectBridge = (options: BridgeOptions): Bridge => {
  const { port, handlers } = options;
  const schedule = options.schedule ?? defaultSchedule;
  const pending = new Map<unknown, (reply: BridgeReply<unknown>) => void>();
  let state: State = { kind: "connecting" };
  let context: Fields = {};
  let nextId = 1;

  const send = (message: Fields): void => port.send({ jsonrpc: "2.0", ...message });

  /** Ends one open request. An unknown id does nothing, so a late answer has no effect. */
  const settle = (id: unknown, reply: BridgeReply<unknown>): void => {
    const done = pending.get(id);
    pending.delete(id);
    done?.(reply);
  };

  const request = (
    method: string,
    params: Fields,
    timeoutMs: number | null,
    done: (reply: BridgeReply<unknown>) => void,
  ): void => {
    const id = nextId;
    nextId += 1;
    const cancelTimer =
      timeoutMs === null
        ? undefined
        : schedule(() => settle(id, failed({ kind: "timeout" })), timeoutMs);
    pending.set(id, (reply) => {
      cancelTimer?.();
      done(reply);
    });
    send({ id, method, params });
  };

  /** A request of a connected view, or a failure without a message to the host. */
  const ask = (
    method: string,
    params: Fields,
    timeoutMs: number | null,
  ): Promise<BridgeReply<unknown>> => {
    switch (state.kind) {
      case "connecting":
      case "refused":
        return Promise.resolve(failed({ kind: "not_connected" }));
      case "closed":
        return Promise.resolve(failed({ kind: "closed" }));
      case "connected":
        // The promise rejects only when `postMessage` throws.
        return new Promise<BridgeReply<unknown>>((resolve) =>
          request(method, params, timeoutMs, resolve),
        ).catch(() => failed({ kind: "not_sent" }));
    }
  };

  const applyContext = (change: unknown): void => {
    context = { ...context, ...fieldsOf(change) };
    handlers.onHostContext(readContext(context));
  };

  const connect = (reply: BridgeReply<unknown>): void => {
    // A refused handshake leaves the view unconnected. `onUnknownMessage` still works.
    if (!reply.ok || !isFields(reply.value)) {
      // A teardown also ends the handshake.
      state = state.kind === "closed" ? state : { kind: "refused" };
      handlers.onRefused?.();
      return;
    }
    state = { kind: "connected", capabilities: fieldsOf(reply.value["hostCapabilities"]) };
    send({ method: "ui/notifications/initialized", params: {} });
    applyContext(reply.value["hostContext"]);
  };

  const teardown = (id: unknown): void => {
    if (state.kind !== "closed") {
      state = { kind: "closed" };
      handlers.onTeardown?.();
      for (const open of pending.keys()) {
        settle(open, failed({ kind: "closed" }));
      }
    }
    send({ id, result: {} });
  };

  const receiveRequest = (id: unknown, method: unknown): void => {
    switch (method) {
      case "ui/resource-teardown":
        teardown(id);
        return;
      case "ping":
        send({ id, result: {} });
        return;
      default:
        send({ id, error: { code: -32_601, message: "Method not found" } });
    }
  };

  const receiveNotification = (message: Fields): void => {
    const params = message["params"];
    switch (message["method"]) {
      case "ui/notifications/tool-input":
        handlers.onToolInput?.(fieldsOf(fieldsOf(params)["arguments"]));
        return;
      case "ui/notifications/tool-result": {
        const result = parseToolResult(params);
        if (result !== null) {
          handlers.onToolResult(result);
        }
        return;
      }
      case "ui/notifications/tool-cancelled":
        handlers.onToolCancelled?.();
        return;
      case "ui/notifications/host-context-changed":
        applyContext(params);
        return;
      default:
        handlers.onUnknownMessage?.(message);
    }
  };

  /**
   * An answer has the id of a request that this client sent, also when the
   * request has ended. A host without the bridge can send a result with an id
   * of its own.
   */
  const isAnswer = (message: Fields): boolean => {
    const id = message["id"];
    const isOwnId = typeof id === "number" && id >= 1 && id < nextId;
    return (
      isOwnId && message["method"] === undefined && ("result" in message || "error" in message)
    );
  };

  const receive = (message: unknown): void => {
    if (!isFields(message)) {
      return;
    }
    if (isAnswer(message)) {
      settle(message["id"], replyOf(message));
    } else if (message["method"] !== undefined && message["id"] !== undefined) {
      receiveRequest(message["id"], message["method"]);
    } else if (state.kind !== "closed") {
      receiveNotification(message);
    }
  };

  const canOpenLinks = (): boolean =>
    state.kind === "connected" && isFields(state.capabilities["openLinks"]);

  const initialize = (): void =>
    request(
      "ui/initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        appInfo: options.appInfo,
        appCapabilities: { availableDisplayModes: options.displayModes },
      },
      null,
      connect,
    );

  port.listen(receive);
  initialize();

  return {
    status: () => state.kind,
    reconnect: () => {
      if (state.kind === "refused") {
        state = { kind: "connecting" };
        initialize();
      }
    },
    canOpenLinks,
    callTool: (name, args, timeoutMs = TOOL_TIMEOUT_MS) =>
      ask("tools/call", { name, arguments: args }, timeoutMs).then((reply) => {
        if (!reply.ok) {
          return reply;
        }
        const result = isToolAnswer(reply.value) ? parseToolResult(reply.value) : null;
        return result === null ? failed({ kind: "malformed" }) : { ok: true, value: result };
      }),
    openLink: (url) =>
      state.kind === "connected" && !canOpenLinks()
        ? Promise.resolve(failed({ kind: "unsupported" }))
        : ask("ui/open-link", { url }, null).then(emptyReply),
    updateModelContext: (blocks) =>
      ask(
        "ui/update-model-context",
        {
          content: blocks.map(({ text, title }) => ({
            type: "text",
            text,
            ...(title === undefined ? {} : { _meta: { "openai/title": title } }),
          })),
        },
        CONTEXT_TIMEOUT_MS,
      ).then(emptyReply),
    notifySize: (size) => {
      if (state.kind === "connected") {
        send({ method: "ui/notifications/size-changed", params: size });
      }
    },
  };
};
