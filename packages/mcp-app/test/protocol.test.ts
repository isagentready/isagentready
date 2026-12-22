import { describe, expect, it } from "@effect/vitest";
import { hostMessages } from "../fake-host/protocol.ts";
import type { FakeHostSetup } from "../fake-host/setup.ts";

const TOOL_RESULT = { structuredContent: { a: 1 } };

const setup = (change: Partial<FakeHostSetup> = {}): FakeHostSetup => ({
  view: "",
  protocol: { mode: "strict", toolInput: { locale: "nl" }, toolResult: TOOL_RESULT },
  hostContext: { theme: "dark" },
  hostCapabilities: {},
  ...change,
});

const messages = (host: FakeHostSetup, message: Readonly<Record<string, unknown>>) =>
  hostMessages(host, message).map((entry) => entry.message);

describe("the fake host", () => {
  it("answers ui/initialize alone, and sends the tool data only after initialized", () => {
    expect(messages(setup(), { id: 1, method: "ui/initialize" })).toMatchObject([
      { id: 1, result: { hostContext: { theme: "dark" }, hostCapabilities: {} } },
    ]);
    expect(messages(setup(), { method: "ui/notifications/initialized" })).toEqual([
      { method: "ui/notifications/tool-input", params: { arguments: { locale: "nl" } } },
      { method: "ui/notifications/tool-result", params: TOOL_RESULT },
    ]);
  });

  it("opens a link only with the capability, and refuses a request without an entry", () => {
    const open = { id: 2, method: "ui/open-link" };
    const refusal = [{ id: 2, error: { code: -32_601, message: "Method not found" } }];
    expect(messages(setup(), open)).toEqual(refusal);
    expect(messages(setup({ hostCapabilities: { openLinks: {} } }), open)).toEqual([
      { id: 2, result: {} },
    ]);
    expect(messages(setup(), { id: 2, method: "tools/call", params: { name: "x" } })).toEqual(
      refusal,
    );
  });

  it("takes the answer of a tool from the setup, with its delay", () => {
    const host = setup({
      replies: {
        "tools/call slow": { kind: "result", result: TOOL_RESULT, afterMs: 50 },
        "tools/call silent": { kind: "silent" },
      },
    });
    const call = (name: string) =>
      hostMessages(host, { id: 3, method: "tools/call", params: { name } });
    expect(call("slow")).toEqual([{ message: { id: 3, result: TOOL_RESULT }, afterMs: 50 }]);
    expect(call("silent")).toEqual([]);
  });

  it("says nothing without the bridge, or after an answer of the view", () => {
    const legacy = setup({ protocol: { mode: "legacy", message: TOOL_RESULT } });
    expect(messages(legacy, { id: 1, method: "ui/initialize" })).toEqual([]);
    expect(messages(setup(), { id: 77, result: {} })).toEqual([]);
  });
});
