/**
 * The texts of 4.20 under `evidenceTexts: "plain"`: the details name the
 * cause without the internal term of the failure, and the advice fits the
 * cause. The status, the score and the reason code stay the same.
 */
import type { Checkpoint } from "../../checkpoint.ts";
import { reasonTermCause } from "../../reason-codes.ts";

/** A judged live check failed for a cause that the binding `skip_reason` names. */
const failureDetails =
  "The read-only MCP check of %{url} failed: %{skip_reason}. No tools were called.";

const protocolAdvice =
  "Support current stateless discovery or the legacy handshake, capability listing, valid schemas, and standard JSON-RPC errors without invoking tools.";
const connectionAdvice =
  "Make sure that the MCP endpoint answers POST requests from the public internet over HTTPS. Check the DNS name, the TLS certificate, and whether a firewall or CDN closes connections from automated clients.";
const redirectAdvice =
  "Answer POST requests at the published MCP endpoint without a redirect. When the endpoint moved, publish its new URL in the server card.";
const statusAdvice =
  "Answer each valid JSON-RPC request with HTTP 200 and a JSON-RPC response in the body.";
const toolsAdvice =
  "Return at most 100 tools. Give each tool a name, a description and an inputSchema of type object, and use true or false for readOnlyHint. In the stateless protocol, also return resultType, ttlMs and cacheScope.";
const resourcesAdvice =
  "Return at most 100 resources. Give each resource a uri, a name and a description. In the stateless protocol, also return resultType, ttlMs and cacheScope.";
const errorAdvice =
  "Answer an unknown method with the JSON-RPC error code -32601 and without a result. The stateless protocol uses HTTP 404 for this answer, and the legacy handshake uses HTTP 200.";

/** The advice of each cause. Any other cause is a protocol error of the server. */
const adviceByCause: ReadonlyMap<string, string> = new Map([
  ["closed", connectionAdvice],
  ["econnaborted", connectionAdvice],
  ["econnrefused", connectionAdvice],
  ["econnreset", connectionAdvice],
  ["ehostunreach", connectionAdvice],
  ["enetunreach", connectionAdvice],
  ["etimedout", connectionAdvice],
  ["nxdomain", connectionAdvice],
  ["timeout", connectionAdvice],
  ["tls_error", connectionAdvice],
  ["transport_error", connectionAdvice],
  ["cross_origin_redirect", redirectAdvice],
  ["post_redirect_not_allowed", redirectAdvice],
  ["redirect_downgrade", redirectAdvice],
  ["unexpected_http_status", statusAdvice],
  ["invalid_tool_schema", toolsAdvice],
  ["invalid_tools_list", toolsAdvice],
  ["invalid_resources_list", resourcesAdvice],
  ["invalid_error_behavior", errorAdvice],
]);

const failureTexts = (checkpoint: Checkpoint, term: string): Checkpoint => {
  const cause = reasonTermCause(term) ?? "unknown";
  switch (cause) {
    case "authentication_required":
      return {
        ...checkpoint,
        details:
          "The MCP server at %{url} refused the request without credentials (HTTP %{http_status}), so the scanner could not verify it. No tools were called.",
        details_bindings: {
          ...checkpoint.details_bindings,
          http_status: checkpoint.evidence?.["response_status"] ?? null,
        },
        recommendation:
          "Let agents complete the handshake and list the tools without credentials, and check that a firewall does not block automated clients. If the server must stay private, answer with HTTP 401 and a WWW-Authenticate header that links to the protected resource metadata (RFC 9728).",
      };
    case "unverified_non_json_response":
      return {
        ...checkpoint,
        details:
          "The MCP server at %{url} answered with a response that is not valid JSON, so the scanner could not verify it. No tools were called.",
        recommendation:
          "Answer JSON-RPC requests at the MCP endpoint with a JSON-RPC response and the content type application/json. Check that the published URL is the MCP endpoint and not a web page.",
      };
    default:
      return {
        ...checkpoint,
        details: failureDetails,
        details_bindings: { ...checkpoint.details_bindings, skip_reason: cause },
        recommendation: adviceByCause.get(cause) ?? protocolAdvice,
      };
  }
};

/** 4.20 with plain texts. A skipped check and a card without an endpoint have their own text. */
export const plainMcpLive = (checkpoint: Checkpoint): Checkpoint => {
  if (checkpoint.status === "pass") {
    return {
      ...checkpoint,
      details:
        "The read-only MCP check of %{url} passed with protocol version %{protocol_version}. No tools were called.",
    };
  }
  const term = checkpoint.evidence?.["skip_reason"];
  return checkpoint.status === "skip" ||
    checkpoint.reason_code === "mcp_live_endpoint_missing" ||
    typeof term !== "string"
    ? checkpoint
    : failureTexts(checkpoint, term);
};
