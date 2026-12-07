import { describe, expect, it } from "@effect/vitest";
import { checkAgentTaskAccess } from "../../../src/checkers/agent-protocols/agent-task-access.ts";
import { type MessageCatalog, translateCheckpoint } from "../../../src/messages.ts";
import { checkpointWith } from "./fixtures.ts";

const mcpPass = checkpointWith({
  id: "4.20",
  status: "pass",
  observed: { action_tools: 1, tools_count: 1, resources_count: 0 },
});
const mcpFail = checkpointWith({ id: "4.20", status: "fail" });
const cli = checkpointWith({ id: "4.28", status: "pass", observed: { cli: true } });
const sdkOnly = checkpointWith({ id: "4.28", status: "pass", observed: { cli: false } });

describe("AgentTaskAccess (4.29)", () => {
  it("surface absence leaves task applicability unknown", () => {
    const checkpoint = checkAgentTaskAccess(["website"], mcpPass, cli);

    expect(checkpoint.id).toBe("4.29");
    expect(checkpoint.status).toBe("partial");
    expect(checkpoint.score).toBe(0);
    expect(checkpoint.max_score).toBe(0);
    expect(checkpoint.reason_code).toBe("agent_task_scope_unknown");
    expect(checkpoint.evidence).toEqual({
      task_scope: "unknown",
      interface_scope: "unknown",
      task_success: "unknown",
      tools_called: false,
      cli_executed: false,
    });
  });

  it("passes on a task surface with a verified MCP server", () => {
    const checkpoint = checkAgentTaskAccess(["website", "api"], mcpPass, sdkOnly);

    expect(checkpoint.status).toBe("pass");
    expect(checkpoint.score).toBe(5);
    expect(checkpoint.max_score).toBe(5);
    expect(checkpoint.reason_code).toBeNull();
    expect(checkpoint.observed).toEqual({ mcp_verified: true, cli: false, surfaces: ["api"] });
    expect(checkpoint.evidence?.["task_success"]).toBe("unknown");
    expect(checkpoint.evidence?.["interface_scope"]).toBe("listed_tools");
    expect(checkpoint.details).toBe(
      "Read-only MCP listing found exposed tools. Product-task success remains unverified.",
    );
    expect(checkpoint.recommendation).toBeNull();
  });

  it("documented CLI stays unverified without execution", () => {
    const checkpoint = checkAgentTaskAccess(["website", "commerce"], mcpFail, cli);

    expect(checkpoint.status).toBe("partial");
    expect(checkpoint.score).toBe(2);
    expect(checkpoint.reason_code).toBe("agent_task_access_unverified");
    expect(checkpoint.evidence?.["interface_scope"]).toBe("unverified");
    expect(checkpoint.details_bindings).toEqual({
      mcp: "false",
      cli: "true",
      surfaces: "commerce",
    });
  });

  it("a mentioned CLI or a partial 4.20 also stays unverified", () => {
    const mentioned = checkpointWith({
      id: "4.28",
      status: "partial",
      observed: { cli: false, cli_mentioned: true },
    });
    const partialMcp = checkpointWith({ id: "4.20", status: "partial" });

    expect(checkAgentTaskAccess(["api"], null, mentioned).reason_code).toBe(
      "agent_task_access_unverified",
    );
    expect(checkAgentTaskAccess(["api"], partialMcp, null).reason_code).toBe(
      "agent_task_access_unverified",
    );
  });

  it("empty protocol-valid MCP surface cannot satisfy task access", () => {
    const empty = checkpointWith({
      id: "4.20",
      status: "pass",
      observed: { action_tools: 0, tools_count: 0, resources_count: 0 },
    });

    expect(checkAgentTaskAccess(["mcp"], empty, sdkOnly).status).toBe("fail");
    expect(checkAgentTaskAccess(["mcp"], mcpPass, sdkOnly).status).toBe("pass");
  });

  it("resource-only and explicitly read-only MCP surfaces have limited scope", () => {
    for (const [tools, resources] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const readOnly = checkpointWith({
        id: "4.20",
        status: "pass",
        observed: { action_tools: 0, tools_count: tools, resources_count: resources },
      });

      const checkpoint = checkAgentTaskAccess(["mcp"], readOnly, sdkOnly);
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(2);
      expect(checkpoint.reason_code).toBe("agent_task_access_read_only");
      expect(checkpoint.evidence?.["interface_scope"]).toBe("read_only");
    }

    expect(checkAgentTaskAccess(["mcp"], mcpPass, sdkOnly).status).toBe("pass");
  });

  it("a passed check with another id is no verified MCP server", () => {
    const other = checkpointWith({
      id: "4.19",
      status: "pass",
      observed: { action_tools: 1, tools_count: 1, resources_count: 0 },
    });

    expect(checkAgentTaskAccess(["mcp"], other, sdkOnly).status).toBe("fail");
  });

  it("fails on a task surface without MCP server or CLI", () => {
    const checkpoint = checkAgentTaskAccess(["website", "auth"], mcpFail, sdkOnly);

    expect(checkpoint.status).toBe("fail");
    expect(checkpoint.score).toBe(0);
    expect(checkpoint.max_score).toBe(5);
    expect(checkpoint.reason_code).toBe("agent_task_access_missing");
    expect(checkpoint.evidence?.["interface_scope"]).toBe("empty_or_not_observed");
    expect(checkpoint.details_bindings).toEqual({ mcp: "false", cli: "false", surfaces: "auth" });
  });

  it("lists the task surfaces in the Elixir order", () => {
    const checkpoint = checkAgentTaskAccess(["auth", "commerce", "mcp", "api"], null, null);

    expect(checkpoint.observed).toEqual({
      mcp_verified: false,
      cli: false,
      surfaces: ["api", "mcp", "commerce", "auth"],
    });
  });

  it("new task-interface evidence is translated from real checker outcomes", () => {
    // The two msgstr values of priv/gettext/nl/LC_MESSAGES/scanner.po.
    const dutch: ReadonlyMap<string, string> = new Map([
      [
        "Task-interface coverage is incomplete or unknown (surfaces: %{surfaces}, MCP protocol: %{mcp}, documented CLI: %{cli}).",
        "De dekking van taakinterfaces is onvolledig of onbekend (surfaces: %{surfaces}, MCP-protocol: %{mcp}, gedocumenteerde CLI: %{cli}).",
      ],
      [
        "Read-only MCP listing found exposed tools. Product-task success remains unverified.",
        "Een MCP-toollijst is opgehaald zonder tools aan te roepen. Succes bij producttaken blijft ongeverifieerd.",
      ],
    ]);
    const catalog: MessageCatalog = {
      lookup: (domain, locale, msgid) =>
        domain === "scanner" && locale === "nl" ? dutch.get(msgid) : undefined,
    };

    const missing = translateCheckpoint(catalog, "nl", checkAgentTaskAccess(["api"], null, null));
    expect(missing.details).toBe(
      "De dekking van taakinterfaces is onvolledig of onbekend (surfaces: api, MCP-protocol: false, gedocumenteerde CLI: false).",
    );

    const listed = translateCheckpoint(
      catalog,
      "nl",
      checkAgentTaskAccess(
        ["api"],
        checkpointWith({ id: "4.20", status: "pass", observed: { action_tools: 1 } }),
        null,
      ),
    );
    expect(listed.details).toBe(
      "Een MCP-toollijst is opgehaald zonder tools aan te roepen. Succes bij producttaken blijft ongeverifieerd.",
    );
  });
});
