/**
 * Port of `AgentProtocols.AgentTaskAccess`: checkpoint 4.29, MCP server or
 * CLI for task sites (derived).
 *
 * A site where people do tasks (an API, an MCP server, a shop or an account
 * area) needs a direct agent path. The check requires a nonempty MCP tool
 * surface. Read-only surfaces and documented CLI signals stay partial. The
 * check never verifies task execution and sends no requests.
 */
import * as Arr from "effect/Array";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import type { JsonValue } from "../../json.ts";
import { field } from "./extended-support.ts";
import type { AgentTaskAccessModule } from "./module.ts";
import { isCli } from "./sdk-cli.ts";

const id = "4.29";
const name = "Agent task access";
const maxScore = 5;

/** The surfaces that make a site a task site, in the Elixir order. */
export const taskSurfaces: ReadonlyArray<string> = ["api", "mcp", "commerce", "auth"];

const why =
  "On a site where people do tasks, an agent needs a direct path: an MCP server or a CLI. Without one, the agent must drive the browser UI, which fails more often.";

const references = [{ title: "agentready.org AR-ACT-10", url: "https://www.agentready.org/#act" }];

/** `Map.get(observed, key, 0)` for a count of the 4.20 evidence. */
const count = (observed: JsonValue | undefined, key: string): number => {
  const value = field(observed, key);
  return typeof value === "number" ? value : 0;
};

interface Observed {
  readonly mcp_verified: boolean;
  readonly cli: boolean;
  readonly surfaces: ReadonlyArray<string>;
}

const build = (
  status: CheckpointStatus,
  score: number,
  reasonCode: string | null,
  observed: Observed,
): Checkpoint => ({
  id,
  name,
  status,
  score,
  max_score: maxScore,
  reason_code: reasonCode,
  observed: { ...observed, surfaces: [...observed.surfaces] },
  details:
    status === "pass"
      ? "Read-only MCP listing found exposed tools. Product-task success remains unverified."
      : "Task-interface coverage is incomplete or unknown (surfaces: %{surfaces}, MCP protocol: %{mcp}, documented CLI: %{cli}).",
  details_bindings: {
    mcp: String(observed.mcp_verified),
    cli: String(observed.cli),
    surfaces: Arr.join(observed.surfaces, ", "),
  },
  recommendation:
    status === "pass"
      ? null
      : "Give agents a direct task path: serve a public MCP server that answers tools/list, or publish a CLI and show its install command in your docs.",
  why,
  code_example: null,
  references,
});

/** The inputs of the 4.29 decision. */
interface TaskAccessFacts {
  readonly taskSurfaces: number;
  readonly protocolValid: boolean;
  readonly actionTools: number;
  readonly listed: number;
  readonly unverifiedPath: boolean;
}

/** The outcomes of 4.29: status, points, reason and interface scope. */
const grades = {
  scopeUnknown: ["partial", 0, "agent_task_scope_unknown", "unknown"],
  listedTools: ["pass", maxScore, null, "listed_tools"],
  readOnly: ["partial", 2, "agent_task_access_read_only", "read_only"],
  unverified: ["partial", 2, "agent_task_access_unverified", "unverified"],
  missing: ["fail", 0, "agent_task_access_missing", "empty_or_not_observed"],
} as const satisfies Readonly<
  Record<string, readonly [CheckpointStatus, number, string | null, string]>
>;

/** The 4.29 decision. */
const taskAccessGrade = (facts: TaskAccessFacts): (typeof grades)[keyof typeof grades] => {
  if (facts.taskSurfaces === 0) {
    return grades.scopeUnknown;
  }
  if (facts.protocolValid && facts.actionTools > 0) {
    return grades.listedTools;
  }
  if (facts.protocolValid && facts.listed > 0) {
    return grades.readOnly;
  }
  return facts.unverifiedPath ? grades.unverified : grades.missing;
};

/** `AgentTaskAccess.check/3`: 4.29 from the surfaces, the 4.20 checkpoint and the 4.28 checkpoint. */
export const checkAgentTaskAccess = (
  surfaces: ReadonlyArray<string>,
  mcpLive: Checkpoint | null,
  sdkCli: Checkpoint | null,
): Checkpoint => {
  const detected = Arr.filter(taskSurfaces, (surface) => Arr.contains(surfaces, surface));
  const protocolValid = mcpLive?.id === "4.20" && mcpLive.status === "pass";
  const mcp = mcpLive?.observed ?? undefined;
  const cli = isCli(sdkCli);
  const observed: Observed = { mcp_verified: protocolValid, cli, surfaces: detected };
  const [status, score, reasonCode, scope] = taskAccessGrade({
    taskSurfaces: detected.length,
    protocolValid,
    actionTools: count(mcp, "action_tools"),
    listed: count(mcp, "tools_count") + count(mcp, "resources_count"),
    unverifiedPath:
      cli ||
      field(sdkCli?.observed ?? undefined, "cli_mentioned") === true ||
      mcpLive?.status === "partial",
  });

  return {
    ...build(status, score, reasonCode, observed),
    max_score: detected.length === 0 ? 0 : maxScore,
    evidence: {
      task_scope: detected.length === 0 ? "unknown" : "detected",
      interface_scope: scope,
      task_success: "unknown",
      tools_called: false,
      cli_executed: false,
    },
  };
};

/** The 4.29 module of the composition. */
export const agentTaskAccess: AgentTaskAccessModule = { check: checkAgentTaskAccess };
