/**
 * Port of `AgentProtocols.MCPApps`: 4.25 MCP Apps UI resources.
 *
 * A tool links its view with `_meta.ui.resourceUri`, or the server lists
 * `ui://` resources. The check reuses the session of the live MCP check
 * (4.20). It sends at most one `resources/read` request and never calls a
 * tool. Without a verified session the check skips.
 *
 * Deliberate correction: the Elixir code raises when `_meta.ui` or the
 * `error` member of a `resources/read` reply is not an object. The raise
 * kills the 4.25 task, so Elixir reports the 4.25 timeout checkpoint. The
 * port reads the value as absent.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { downcase } from "../../elixir.ts";
import { reasonSlug } from "../../helpers.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { asciiSpace } from "../../regex.ts";
import type { ReasonTerm } from "./inspect.ts";
import { readResource } from "./live-verification.ts";
import type { JsonObject, McpSession, Probe } from "./module.ts";
import { elixirOr, isNonEmptyString, jsonField, skipCheckpoint } from "./support.ts";
import { limitText, limitList } from "../../site-values.ts";

const id = "4.25";
const name = "MCP Apps UI resources";
const maxScore = 10;
const mcpAppMime = "text/html;profile=mcp-app";
const uiScheme = "ui://";

const why =
  "MCP Apps let an agent host show an interactive view of a tool result. A host can only render the view when the server links a ui:// resource and serves it as text/html;profile=mcp-app.";

const references: ReadonlyArray<CheckpointReference> = [
  {
    title: "MCP Apps extension (SEP-1865)",
    url: "https://github.com/modelcontextprotocol/ext-apps",
  },
  { title: "MCP specification: resources", url: "https://modelcontextprotocol.io/specification" },
];

const codeExample =
  '{"name": "show_chart", "_meta": {"ui": {"resourceUri": "ui://charts/view"}}}\n// resources/read ui://charts/view returns\n{"contents": [{"uri": "ui://charts/view", "mimeType": "text/html;profile=mcp-app", "text": "<!doctype html>..."}]}';

type Status = "pass" | "partial" | "fail";

const details: Readonly<Record<Status, string>> = {
  pass: "The MCP server serves an MCP App view at %{uri}.",
  partial: "The MCP server links the UI resource %{uri}, but it does not read as an MCP App view.",
  fail: "The verified MCP server lists %{tools} tools and %{resources} resources, but no ui:// view.",
};

/** `to_string_value/1`: a list joined with `, `, another value as text. */
type ObservedValue = string | number | ReadonlyArray<string>;

const bindingText = (value: ObservedValue): string =>
  typeof value === "object" ? Arr.join(value, ", ") : String(value);

const checkpoint = (
  status: Status,
  score: number,
  reasonCode: string | null,
  observed: Readonly<Record<string, ObservedValue>>,
): Checkpoint => {
  const bindings: Record<string, JsonValue> = {};
  for (const [key, value] of Rec.toEntries(observed)) {
    bindings[key] = bindingText(value);
  }
  return {
    id,
    name,
    status,
    score,
    max_score: maxScore,
    reason_code: reasonCode,
    observed: { ...observed },
    details: details[status],
    details_bindings: bindings,
    recommendation:
      status === "pass"
        ? null
        : "Link each tool view with _meta.ui.resourceUri to a ui:// resource and serve that resource with the media type text/html;profile=mcp-app.",
    why,
    code_example: status === "pass" ? null : codeExample,
    references,
  };
};

const skip = (reason: string): Checkpoint => ({
  ...skipCheckpoint(id, name, 0),
  details: "Skipped because the live MCP check did not verify an endpoint.",
  details_bindings: { skip_reason: reason },
  evidence: { skip_reason: reason },
});

const isUiUri = (uri: JsonValue | undefined): uri is string =>
  typeof uri === "string" && Str.startsWith(uri, uiScheme);

const orElse = elixirOr;

const toolUiUri = (tool: JsonObject): ReadonlyArray<string> => {
  const meta = jsonField(tool, "_meta");
  if (!isJsonObject(meta)) {
    return [];
  }
  const ui = jsonField(meta, "ui");
  const nested = isJsonObject(ui) ? jsonField(ui, "resourceUri") : undefined;
  const uri = orElse(nested, jsonField(meta, "ui/resourceUri"));
  return isUiUri(uri) ? [uri] : [];
};

const uiResourceUris = (
  tools: ReadonlyArray<JsonObject>,
  resources: ReadonlyArray<JsonObject>,
): ReadonlyArray<string> =>
  Arr.dedupe([
    ...Arr.flatMap(tools, toolUiUri),
    ...Arr.flatMap(resources, (resource) => {
      const uri = jsonField(resource, "uri");
      return isUiUri(uri) ? [uri] : [];
    }),
  ]);

// One ASCII whitespace class, global: linear.
const whitespace = new RegExp(`${asciiSpace}+`, "g");

const mimeType = (content: JsonValue): string | undefined => {
  const mime = isJsonObject(content) ? jsonField(content, "mimeType") : undefined;
  return typeof mime === "string" ? Str.replace(downcase(mime), whitespace, "") : undefined;
};

const isMcpAppContent = (content: JsonValue): boolean =>
  isJsonObject(content) &&
  mimeType(content) === mcpAppMime &&
  (isNonEmptyString(jsonField(content, "text")) || isNonEmptyString(jsonField(content, "blob")));

/** The word of a reason term for `reason_slug/2`: the atom or the tag of the tuple. */
const reasonWord = (reason: ReasonTerm): string => {
  switch (reason._tag) {
    case "Atom":
      return reason.name;
    case "RequestFailed":
      return "request_failed";
    case "Coded":
      return reason.name;
    case "AuthenticationRequired":
      return "authentication_required";
  }
};

const read = (session: McpSession, requested: string, count: number): Probe<Checkpoint> =>
  Effect.map(readResource(session, requested), (result) => {
    const uri = limitText(requested, "url");
    if (!result.ok) {
      return checkpoint("partial", 5, "mcp_apps_resource_read_failed", {
        uri,
        ui_resources: count,
        error: reasonSlug("resource_read", reasonWord(result.reason)),
      });
    }
    const contents = jsonField(result.result, "contents");
    const list = isJsonArray(contents) ? contents : [];
    if (Arr.some(list, isMcpAppContent)) {
      return checkpoint("pass", maxScore, null, { uri, ui_resources: count });
    }
    const mimeTypes = Arr.dedupe(
      Arr.flatMap(list, (content) => {
        const mime = mimeType(content);
        return mime === undefined ? [] : [mime];
      }),
    );
    return checkpoint("partial", 5, "mcp_apps_resource_mime_invalid", {
      uri,
      ui_resources: count,
      mime_types: limitList(mimeTypes, "name"),
    });
  });

/** `check/2`: 4.25 from the 4.20 session, or a skip without one. */
export const mcpApps = (session: McpSession | null): Probe<Checkpoint> => {
  if (session === null) {
    return Effect.succeed(skip("mcp_live_not_verified"));
  }
  const uris = uiResourceUris(session.tools, session.resources);
  const [first] = uris;
  return first === undefined
    ? Effect.succeed(
        checkpoint("fail", 0, "mcp_apps_ui_resources_missing", {
          tools: session.tools.length,
          resources: session.resources.length,
        }),
      )
    : read(session, first, uris.length);
};
