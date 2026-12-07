/**
 * Port of `AgentProtocols.NLWeb`: checkpoint 4.26, NLWeb ask endpoint
 * (experimental, informational).
 *
 * NLWeb sites answer a natural-language question at `/ask` with schema.org
 * results. The probe sends one GET with a fixed, harmless query and asks for
 * a JSON answer (`streaming=false`). A streamed answer still counts, and the
 * check notes it in `observed.streaming`. The check also looks for an NLWeb
 * `ask` tool in the tool list of the live MCP session (4.20). It never calls
 * the tool. The checkpoint gives no points.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import { Fetcher, type JsonResponse } from "../../fetcher.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { sameOrigin } from "../../origin.ts";
import { field, isStatusIn } from "./extended-support.ts";
import type { McpSession, NlwebModule, Probe } from "./module.ts";

const id = "4.26";
const name = "NLWeb ask endpoint";

/** The fixed query that the probe sends. */
export const nlwebQuery = "what does this site offer";

// `URI.encode_query(%{"query" => query, "streaming" => "false"})`: keys in map order, spaces as `+`.
const askQuery = "query=what+does+this+site+offer&streaming=false";
const askToolNames: ReadonlyArray<string> = ["ask", "ask_nlweb"];
const sampleSize = 5;

const why =
  "NLWeb lets an agent ask a site a question and get schema.org results back. A working /ask endpoint gives agents a direct answer path instead of a crawl.";

const references = [
  { title: "NLWeb", url: "https://github.com/nlweb-ai/NLWeb" },
  { title: "agentready.org AR-ACT-09", url: "https://www.agentready.org/#act" },
];

/** The raw outcome of `probe/2`: the response, or the failure, with the requested URL. */
type AskProbe =
  | { readonly ok: true; readonly url: string; readonly response: JsonResponse }
  | { readonly ok: false; readonly url: string };

interface Answer {
  readonly url: string;
  readonly status: number | null;
  readonly streaming: boolean;
  readonly json: boolean;
  readonly resultCount: number;
  readonly schemaResults: boolean;
}

const emptyAnswer = (url: string, status: number | null): Answer => ({
  url,
  status,
  streaming: false,
  json: false,
  resultCount: 0,
  schemaResults: false,
});

/** The `results` of each `data:` line of a streamed answer, or `null` when none has any. */
const streamedResults = (body: string): ReadonlyArray<JsonValue> | null => {
  const results = Arr.flatMap(Str.split(body, "\n"), (line) => {
    const trimmed = trim(line);
    if (!Str.startsWith(trimmed, "data:")) {
      return [];
    }
    const decoded = decodeJson(Str.slice(trimmed, 5));
    const found = Result.isSuccess(decoded) ? field(decoded.success, "results") : undefined;
    return isJsonArray(found) ? found : [];
  });
  return results.length === 0 ? null : results;
};

const resultsOf = (body: JsonValue, streaming: boolean): ReadonlyArray<JsonValue> | null => {
  if (!streaming) {
    const results = field(body, "results");
    return isJsonArray(results) ? results : null;
  }
  return typeof body === "string" ? streamedResults(body) : null;
};

const isSchemaItem = (item: JsonValue): boolean => {
  const object = field(item, "schema_object");
  if (isJsonObject(object) || isJsonArray(object)) {
    return true;
  }
  const type = field(item, "@type");
  return typeof type === "string" || isJsonArray(type);
};

const answerOf = (probe: AskProbe): Answer => {
  if (!probe.ok) {
    return emptyAnswer(probe.url, null);
  }
  const { status, headers, body, final_url: finalUrl } = probe.response;
  if (!isStatusIn(status, 200, 299)) {
    return emptyAnswer(probe.url, status);
  }
  const streaming = Str.includes(downcase(headers["content-type"] ?? ""), "text/event-stream");
  const results = sameOrigin(probe.url, finalUrl) ? resultsOf(body, streaming) : null;
  return {
    url: probe.url,
    status,
    streaming,
    json: results !== null,
    resultCount: results === null ? 0 : results.length,
    schemaResults:
      results !== null &&
      results.length > 0 &&
      Arr.every(results.slice(0, sampleSize), isSchemaItem),
  };
};

const hasAskTool = (session: McpSession | null): boolean =>
  session !== null &&
  Arr.some(session.tools, (tool) => {
    const toolName = field(tool, "name");
    return typeof toolName === "string" && Arr.contains(askToolNames, toolName);
  });

interface Observed {
  readonly url: string;
  readonly http_status: number | null;
  readonly streaming: boolean;
  readonly result_count: number;
  readonly mcp_ask_tool: boolean;
}

const details = (status: CheckpointStatus, reasonCode: string | null): string => {
  if (status === "pass") {
    return "GET /ask answered with %{result_count} schema.org results (streaming: %{streaming}).";
  }
  if (status === "fail") {
    return "No NLWeb ask endpoint answered at /ask and no MCP ask tool.";
  }
  switch (reasonCode) {
    case "nlweb_mcp_ask_only":
      return "The MCP server lists an NLWeb ask tool, but GET /ask gave no JSON answer.";
    case "nlweb_http_ask_only":
      return "GET /ask returned schema.org results, but no verified MCP session lists an ask tool.";
    default:
      return "GET /ask answered with JSON, but the results are not schema.org objects.";
  }
};

const build = (
  status: CheckpointStatus,
  reasonCode: string | null,
  observed: Observed,
): Checkpoint => ({
  id,
  name,
  status,
  score: 0,
  max_score: 0,
  reason_code: reasonCode,
  observed: { ...observed },
  details: details(status, reasonCode),
  details_bindings: {
    query: nlwebQuery,
    result_count: String(observed.result_count),
    streaming: String(observed.streaming),
  },
  recommendation:
    status === "pass"
      ? null
      : "Serve NLWeb at /ask with schema.org results and expose the same ask tool over MCP. Read-only listing checks tool discovery; equivalent answers and task execution remain unverified.",
  why,
  code_example:
    status === "pass"
      ? null
      : 'GET /ask?query=running+shoes&streaming=false\n{"query_id": "q1", "results": [{"url": "https://example.com/shoe", "name": "Trail shoe", "schema_object": {"@type": "Product", "name": "Trail shoe"}}]}',
  references,
  evidence: {
    ...observed,
    query: nlwebQuery,
    mcp_tool_called: false,
    equivalent_ask_behavior: "unknown",
    task_success: "unknown",
  },
});

/** `NLWeb.checkpoint/2`: 4.26 from the probe outcome and the 4.20 session. */
const checkpointOf = (probe: AskProbe, session: McpSession | null): Checkpoint => {
  const askTool = hasAskTool(session);
  const answer = answerOf(probe);
  const observed: Observed = {
    url: answer.url,
    http_status: answer.status,
    streaming: answer.streaming,
    result_count: answer.resultCount,
    mcp_ask_tool: askTool,
  };
  if (answer.schemaResults) {
    return askTool
      ? build("pass", null, observed)
      : build("partial", "nlweb_http_ask_only", observed);
  }
  if (answer.json) {
    return build("partial", "nlweb_results_not_schema_org", observed);
  }
  return askTool
    ? build("partial", "nlweb_mcp_ask_only", observed)
    : build("fail", "nlweb_ask_missing", observed);
};

/** `NLWeb.probe/2`: the read-only GET to `/ask`. */
const probeAsk = (baseUrl: string): Probe<AskProbe> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const url = `${baseUrl}/ask?${askQuery}`;
    if (!fetcher.supports("fetchJsonResponse")) {
      return { ok: false, url };
    }
    const result = yield* Effect.result(fetcher.fetchJsonResponse(url));
    return Result.isSuccess(result)
      ? { ok: true, url, response: result.success }
      : { ok: false, url };
  });

/** The 4.26 module of the composition. */
export const nlweb: NlwebModule = {
  probe: (baseUrl) =>
    Effect.map(
      probeAsk(baseUrl),
      (probe) => (session: McpSession | null) => checkpointOf(probe, session),
    ),
};
