/** What the fake host says after a message of the view. The code uses no DOM. */
import { type Fields, fieldsOf, isFields, stringOf } from "../src/values.ts";
import type { FakeHostSetup, HostReply } from "./setup.ts";

/** One message to the view, after a delay when `afterMs` has a value. */
interface HostMessage {
  readonly message: Fields;
  readonly afterMs: number | undefined;
}

const now = (message: Fields): HostMessage => ({ message, afterMs: undefined });

const defaultReply = (setup: FakeHostSetup, method: string): HostReply => {
  const result = (value: Fields): HostReply => ({ kind: "result", result: value });
  const refusal: HostReply = { kind: "error", code: -32_601, message: "Method not found" };
  switch (method) {
    case "ui/initialize":
      return result({
        protocolVersion: "2026-01-26",
        hostInfo: { name: "fake-host", version: "1.0.0" },
        hostCapabilities: setup.hostCapabilities,
        hostContext: setup.hostContext,
      });
    case "ui/update-model-context":
      return result({});
    case "ui/open-link":
      return isFields(setup.hostCapabilities["openLinks"]) ? result({}) : refusal;
    default:
      return refusal;
  }
};

const answer = (id: unknown, reply: HostReply): ReadonlyArray<HostMessage> => {
  switch (reply.kind) {
    case "silent":
      return [];
    case "result":
      return [{ message: { id, result: reply.result }, afterMs: reply.afterMs }];
    case "error": {
      const error = { code: reply.code, message: reply.message };
      return [{ message: { id, error }, afterMs: reply.afterMs }];
    }
  }
};

const answerRequest = (setup: FakeHostSetup, message: Fields): ReadonlyArray<HostMessage> => {
  const method = stringOf(message["method"]) ?? "";
  const tool = stringOf(fieldsOf(message["params"])["name"]) ?? "";
  const key = method === "tools/call" ? `${method} ${tool}` : method;
  return answer(message["id"], setup.replies?.[key] ?? defaultReply(setup, method));
};

/** The tool input and the tool result of a strict host. */
const toolMessages = (setup: FakeHostSetup): ReadonlyArray<HostMessage> => {
  if (setup.protocol.mode === "legacy") {
    return [];
  }
  const { toolInput, toolResult } = setup.protocol;
  const input = { method: "ui/notifications/tool-input", params: { arguments: toolInput } };
  return toolResult === null
    ? [now(input)]
    : [now(input), now({ method: "ui/notifications/tool-result", params: toolResult })];
};

const sizeEcho = (setup: FakeHostSetup, message: Fields): ReadonlyArray<HostMessage> => {
  const { width } = fieldsOf(message["params"]);
  const params = { containerDimensions: { width, maxHeight: 240 } };
  return setup.echoSize === true
    ? [now({ method: "ui/notifications/host-context-changed", params })]
    : [];
};

/** The messages of the host after `message` of the view. A `legacy` host says nothing. */
export const hostMessages = (setup: FakeHostSetup, message: Fields): ReadonlyArray<HostMessage> => {
  if (setup.protocol.mode === "legacy" || message["method"] === undefined) {
    return [];
  }
  if (message["id"] !== undefined) {
    return answerRequest(setup, message);
  }
  switch (message["method"]) {
    case "ui/notifications/initialized":
      return toolMessages(setup);
    case "ui/notifications/size-changed":
      return sizeEcho(setup, message);
    default:
      return [];
  }
};
