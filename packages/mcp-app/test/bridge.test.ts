import { describe, expect, it } from "@effect/vitest";
import {
  type BridgeHandlers,
  connectBridge,
  type HostContext,
  parentPort,
  type ToolResult,
} from "../src/bridge.ts";
import { type Fields, stringOf } from "../src/values.ts";

const APP = { name: "test view", version: "1.0.0" };

/** A host that the test plays by hand: it records each message and sends what the test says. */
const scriptedHost = (handlers: Partial<BridgeHandlers> = {}) => {
  const sent: Array<Fields> = [];
  const events: Array<string> = [];
  const contexts: Array<HostContext> = [];
  const results: Array<ToolResult> = [];
  const timers = new Map<number, { readonly run: () => void; readonly delayMs: number }>();
  let receive: (message: unknown) => void = () => undefined;
  let nextTimer = 1;
  const bridge = connectBridge({
    port: {
      send: (message) => {
        sent.push(message);
        events.push(`sent ${stringOf(message["method"]) ?? "answer"}`);
      },
      listen: (listener) => {
        receive = listener;
      },
    },
    appInfo: APP,
    displayModes: ["inline"],
    handlers: {
      onHostContext: (context) => {
        contexts.push(context);
        events.push("context");
      },
      onToolResult: (result) => results.push(result),
      ...handlers,
    },
    schedule: (run, delayMs) => {
      const id = nextTimer;
      nextTimer += 1;
      timers.set(id, { run, delayMs });
      return () => timers.delete(id);
    },
  });
  const say = (message: unknown): void => receive(message);
  const connect = (result: Fields = {}): void =>
    say({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2026-01-26", hostCapabilities: { openLinks: {} }, ...result },
    });
  const elapse = (): void => {
    for (const [id, timer] of timers) {
      timers.delete(id);
      timer.run();
    }
  };
  /** The last message to the host, with its id. */
  const last = (): Fields => sent.at(-1) ?? {};
  return { bridge, sent, events, contexts, results, timers, say, connect, elapse, last };
};

const TOOL_RESULT = { content: [{ type: "text", text: "Done." }], structuredContent: { a: 1 } };

describe("the handshake", () => {
  it("sends ui/initialize first, and initialized before the view reacts to the context", () => {
    const host = scriptedHost();
    expect(host.sent).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "ui/initialize",
        params: {
          protocolVersion: "2026-01-26",
          appInfo: APP,
          appCapabilities: { availableDisplayModes: ["inline"] },
        },
      },
    ]);
    expect(host.bridge.status()).toBe("connecting");
    host.connect({ hostContext: { theme: "dark" } });
    expect(host.bridge.status()).toBe("connected");
    expect(host.events).toEqual([
      "sent ui/initialize",
      "sent ui/notifications/initialized",
      "context",
    ]);
  });

  it("has no timeout, so a slow host still connects", () => {
    const host = scriptedHost();
    expect(host.timers.size).toBe(0);
    host.elapse();
    host.connect();
    expect(host.bridge.status()).toBe("connected");
  });

  it("stays unconnected after an error answer, and sends no request to the host", async () => {
    const seen: Array<string> = [];
    const host = scriptedHost({ onRefused: () => seen.push("refused") });
    host.say({ jsonrpc: "2.0", id: 1, error: { code: -32_601, message: "Method not found" } });
    expect(host.bridge.status()).toBe("refused");
    expect(seen).toEqual(["refused"]);
    host.bridge.notifySize({ width: 1, height: 1 });
    const failure = { ok: false, failure: { kind: "not_connected" } };
    expect(await host.bridge.callTool("scan_website", {})).toEqual(failure);
    expect(await host.bridge.openLink("https://isagentready.com/")).toEqual(failure);
    expect(await host.bridge.updateModelContext([])).toEqual(failure);
    expect(host.sent).toHaveLength(1);
  });

  it("asks for a connection again only after a refusal", () => {
    const host = scriptedHost();
    host.bridge.reconnect();
    expect(host.sent).toHaveLength(1);
    host.say({ jsonrpc: "2.0", id: 1, error: { code: -32_000, message: "Not ready" } });
    host.bridge.reconnect();
    host.bridge.reconnect();
    expect(host.sent.map((message) => message["method"])).toEqual([
      "ui/initialize",
      "ui/initialize",
    ]);
    host.say({ jsonrpc: "2.0", id: 2, result: { hostCapabilities: {}, hostContext: {} } });
    expect(host.bridge.status()).toBe("connected");
    host.bridge.reconnect();
    expect(host.sent).toHaveLength(3);
  });
});

describe("the host context", () => {
  it("merges each change into the context, and gives null for a value it cannot use", () => {
    const host = scriptedHost();
    host.connect({
      hostContext: {
        theme: "dark",
        locale: "nl-NL",
        styles: { variables: { "--font-sans": "Inter" } },
        containerDimensions: { maxWidth: 400, maxHeight: "600" },
        safeAreaInsets: { top: 12, bottom: "8", left: -4 },
      },
    });
    host.say({
      method: "ui/notifications/host-context-changed",
      params: { theme: "sepia", containerDimensions: { width: 300 } },
    });
    const safeArea = { top: 12, right: 0, bottom: 0, left: 0 };
    expect(host.contexts).toEqual([
      {
        theme: "dark",
        locale: "nl-NL",
        fontSans: "Inter",
        maxWidth: 400,
        maxHeight: null,
        safeArea,
      },
      {
        theme: null,
        locale: "nl-NL",
        fontSans: "Inter",
        maxWidth: null,
        maxHeight: null,
        safeArea,
      },
    ]);
  });
});

describe("tools/call", () => {
  it("gives the typed result, and stops the timer", async () => {
    const host = scriptedHost();
    host.connect();
    const call = host.bridge.callTool("get_scan_results", { domain: "isagentready.com" });
    expect(host.last()).toEqual({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_scan_results", arguments: { domain: "isagentready.com" } },
    });
    expect([...host.timers.values()].map((timer) => timer.delayMs)).toEqual([30_000]);
    host.say({ jsonrpc: "2.0", id: 2, result: TOOL_RESULT });
    expect(await call).toEqual({
      ok: true,
      value: { isError: false, text: "Done.", structuredContent: { a: 1 }, meta: {} },
    });
    expect(host.timers.size).toBe(0);
  });

  it("gives a tool error as a result, and a host error as a refusal", async () => {
    const host = scriptedHost();
    host.connect();
    const first = host.bridge.callTool("scan_website", {});
    const second = host.bridge.callTool("scan_website", {});
    // The answers arrive in another order than the calls.
    host.say({ id: 3, error: { code: -32_000, message: "Denied by the user" } });
    host.say({
      id: 2,
      result: {
        isError: true,
        content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }],
      },
    });
    expect(await first).toEqual({
      ok: true,
      value: { isError: true, text: "a b", structuredContent: null, meta: {} },
    });
    expect(await second).toEqual({
      ok: false,
      failure: { kind: "refused", code: -32_000, message: "Denied by the user" },
    });
  });

  it("gives a failure for an answer that is no tool result", async () => {
    const host = scriptedHost();
    host.connect();
    const malformed = [
      "started",
      null,
      { isError: "true", content: "failed" },
      { content: [], structuredContent: "text" },
      { content: [{ type: "text", text: 42 }] },
      { content: [null] },
    ];
    for (const [index, result] of malformed.entries()) {
      const call = host.bridge.callTool("scan_website", {});
      host.say({ id: index + 2, result });
      expect(await call).toEqual({ ok: false, failure: { kind: "malformed" } });
    }
  });

  it("ends at the timeout, and ignores the late answer", async () => {
    const unknown: Array<Fields> = [];
    const host = scriptedHost({ onUnknownMessage: (message) => unknown.push(message) });
    host.connect();
    const slow = host.bridge.callTool("scan_website", {}, 500);
    expect([...host.timers.values()].map((timer) => timer.delayMs)).toEqual([500]);
    host.elapse();
    expect(await slow).toEqual({ ok: false, failure: { kind: "timeout" } });
    const next = host.bridge.callTool("scan_website", {});
    host.say({ id: 2, result: { structuredContent: { late: true } } });
    host.say({ id: 3, result: TOOL_RESULT });
    expect(await next).toMatchObject({ ok: true, value: { structuredContent: { a: 1 } } });
    expect(unknown).toEqual([]);
    expect(host.results).toEqual([]);
  });
});

describe("ui/open-link", () => {
  it("sends nothing when the host does not announce the capability", async () => {
    const host = scriptedHost();
    host.connect({ hostCapabilities: {} });
    expect(host.bridge.canOpenLinks()).toBe(false);
    expect(await host.bridge.openLink("https://isagentready.com/")).toEqual({
      ok: false,
      failure: { kind: "unsupported" },
    });
    expect(host.last()["method"]).toBe("ui/notifications/initialized");
  });

  it("waits for the user without a timeout, and reads isError as a refusal", async () => {
    const host = scriptedHost();
    host.connect();
    const opened = host.bridge.openLink("https://isagentready.com/");
    expect(host.last()).toMatchObject({
      method: "ui/open-link",
      params: { url: "https://isagentready.com/" },
    });
    expect(host.timers.size).toBe(0);
    host.say({ id: 2, result: {} });
    expect(await opened).toEqual({ ok: true, value: null });
    const refused = host.bridge.openLink("https://isagentready.com/");
    host.say({ id: 3, result: { isError: true } });
    expect(await refused).toEqual({
      ok: false,
      failure: { kind: "refused", code: null, message: "" },
    });
  });
});

describe("a request with an empty result", () => {
  it("gives a failure for an answer that is no result", async () => {
    const host = scriptedHost();
    host.connect();
    const malformed = { ok: false, failure: { kind: "malformed" } };
    const opened = host.bridge.openLink("https://isagentready.com/");
    host.say({ id: 2, result: null });
    expect(await opened).toEqual(malformed);
    const update = host.bridge.updateModelContext([]);
    host.say({ id: 3, result: "failure" });
    expect(await update).toEqual(malformed);
  });
});

describe("ui/update-model-context", () => {
  it("sends text blocks with a title, and an empty list to clear the context", async () => {
    const host = scriptedHost();
    host.connect();
    const update = host.bridge.updateModelContext([
      { text: "Grade B", title: "isagentready.com" },
      { text: "Score 82" },
    ]);
    expect(host.last()).toMatchObject({
      method: "ui/update-model-context",
      params: {
        content: [
          { type: "text", text: "Grade B", _meta: { "openai/title": "isagentready.com" } },
          { type: "text", text: "Score 82" },
        ],
      },
    });
    host.say({ id: 2, result: {} });
    expect(await update).toEqual({ ok: true, value: null });
    const clear = host.bridge.updateModelContext([]);
    expect(host.last()).toMatchObject({ params: { content: [] } });
    host.elapse();
    expect(await clear).toEqual({ ok: false, failure: { kind: "timeout" } });
  });
});

describe("ui/resource-teardown", () => {
  it("ends each open request, then answers, and does nothing after that", async () => {
    let teardowns = 0;
    const host = scriptedHost({
      onTeardown: () => {
        teardowns += 1;
      },
    });
    host.connect();
    const call = host.bridge.callTool("get_scan_results", {});
    const link = host.bridge.openLink("https://isagentready.com/");
    host.say({ jsonrpc: "2.0", id: "host-7", method: "ui/resource-teardown", params: {} });
    expect(host.last()).toEqual({ jsonrpc: "2.0", id: "host-7", result: {} });
    const closed = { ok: false, failure: { kind: "closed" } };
    expect(await call).toEqual(closed);
    expect(await link).toEqual(closed);
    expect(host.timers.size).toBe(0);

    const count = host.sent.length;
    host.say({ id: 2, result: TOOL_RESULT });
    host.say({ method: "ui/notifications/tool-result", params: TOOL_RESULT });
    host.bridge.notifySize({ width: 1, height: 1 });
    expect(await host.bridge.callTool("get_scan_results", {})).toEqual(closed);
    expect(host.results).toEqual([]);
    expect(host.sent).toHaveLength(count);

    host.say({ id: "host-8", method: "ui/resource-teardown" });
    expect(host.last()).toEqual({ jsonrpc: "2.0", id: "host-8", result: {} });
    expect(teardowns).toBe(1);
  });

  it("does not connect when the answer to ui/initialize arrives after the teardown", () => {
    const host = scriptedHost();
    host.say({ id: "host-1", method: "ui/resource-teardown" });
    host.connect();
    expect(host.bridge.status()).toBe("closed");
    expect(host.events).toEqual(["sent ui/initialize", "sent answer"]);
  });
});

describe("messages of the host", () => {
  it("gives the tool input, the result and the cancellation to the view", () => {
    const seen: Array<unknown> = [];
    const host = scriptedHost({
      onToolInput: (args) => seen.push(args),
      onToolCancelled: () => seen.push("canceled"),
    });
    host.connect();
    host.say({ method: "ui/notifications/tool-input", params: { arguments: { locale: "nl" } } });
    host.say({ method: "ui/notifications/tool-result", params: TOOL_RESULT });
    host.say({ method: "ui/notifications/tool-result", params: null });
    host.say({ method: "ui/notifications/tool-cancelled", params: { reason: "user action" } });
    expect(seen).toEqual([{ locale: "nl" }, "canceled"]);
    expect(host.results).toEqual([
      { isError: false, text: "Done.", structuredContent: { a: 1 }, meta: {} },
    ]);
  });

  it("answers a ping, and refuses an unknown request", () => {
    const host = scriptedHost();
    host.connect();
    host.say({ id: 40, method: "ping" });
    expect(host.last()).toEqual({ jsonrpc: "2.0", id: 40, result: {} });
    host.say({ id: 41, method: "sampling/createMessage" });
    expect(host.last()).toEqual({
      jsonrpc: "2.0",
      id: 41,
      error: { code: -32_601, message: "Method not found" },
    });
  });

  it("gives a message outside the protocol to the view, and drops a value that is no object", () => {
    const unknown: Array<Fields> = [];
    const host = scriptedHost({ onUnknownMessage: (message) => unknown.push(message) });
    for (const value of [null, "text", 3, ["a"]]) {
      host.say(value);
    }
    // Version 1 took each result that answers no request of the view.
    const messages = [
      { structuredContent: { a: 1 } },
      { error: null, structuredContent: {} },
      { id: "r-7", error: null, structuredContent: {} },
      { id: null, result: "ok", structuredContent: {} },
    ];
    for (const message of messages) {
      host.say(message);
    }
    expect(unknown).toEqual(messages);
  });
});

describe("parentPort", () => {
  it("accepts a message only when its source is the parent window", () => {
    const posted: Array<readonly [unknown, string]> = [];
    const parent = {
      postMessage: (message: unknown, target: string) => posted.push([message, target]),
    };
    let listener: (event: { readonly source: unknown; readonly data: unknown }) => void = () =>
      undefined;
    const port = parentPort({
      parent,
      addEventListener: (_type, added) => {
        listener = added;
      },
    });
    const received: Array<unknown> = [];
    port.listen((message) => received.push(message));
    port.send({ id: 1 });
    expect(posted).toEqual([[{ id: 1 }, "*"]]);
    const other = { postMessage: () => undefined };
    for (const source of [other, null, undefined, {}]) {
      listener({ source, data: "forged" });
    }
    listener({ source: parent, data: "real" });
    expect(received).toEqual(["real"]);
  });
});
