import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { open, OpenObject } from "../contract/jsonSchema.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

export class McpGroup extends HttpApiGroup.make("mcp")
  .annotateMerge(tag("MCP"))
  .add(
    HttpApiEndpoint.post("mcpRequest", "/mcp", {
      success: open(
        Schema.Struct({
          jsonrpc: Schema.optionalKey(Schema.Literal("2.0")),
          result: Schema.optionalKey(OpenObject),
          id: Schema.optionalKey(Schema.Unknown),
        }),
      ),
      error: [problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "mcpRequest",
        summary: "MCP Streamable HTTP endpoint",
        description:
          "Model Context Protocol server endpoint. Send JSON-RPC 2.0 requests to interact with the IsAgentReady scanner tools. Supports initialize, tools/list, and tools/call methods.",
        requestBody: {
          content: {
            "application/json": open(
              Schema.Struct({
                jsonrpc: Schema.Literal("2.0"),
                method: Schema.Literals(["initialize", "tools/list", "tools/call"]).annotate({
                  description: "The JSON-RPC method to call",
                }),
                id: Schema.optionalKey(
                  Schema.Union([Schema.String, Schema.Int]).annotate({
                    description: "Request ID (omit for notifications)",
                    "x-one-of": true,
                  }),
                ),
                params: Schema.optionalKey(
                  OpenObject.annotate({ description: "Method-specific parameters" }),
                ),
              }),
            ),
          },
          required: true,
        },
        responses: {
          200: { description: "JSON-RPC response" },
          429: { description: "Rate limit exceeded" },
        },
      }),
    ),
  ) {}
