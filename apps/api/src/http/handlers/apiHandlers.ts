/**
 * The handlers of each group of `IsAgentReadyApi`, as one layer. The Worker
 * and the tests use it. A stage that ports a group changes its handler
 * module, not this list.
 */
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";
import type { InitiationSettings } from "../../scans/initiation.ts";
import { IsAgentReadyApi } from "../Api.ts";
import type { GroupLayer } from "../services.ts";
import { monitoringHandlers } from "./monitoringHandlers.ts";
import { discoverabilityHandlers, outcomesHandlers } from "./outcomesHandlers.ts";
import { benchmarkHandlers } from "./benchmarkHandlers.ts";
import { methodologyHandlers } from "./methodologyHandlers.ts";
import { mcpHandlers } from "./mcpHandlers.ts";
import { rankingsHandlers } from "./rankingsHandlers.ts";
import { scanHandlers } from "./scanHandlers.ts";
import { toolHandlers } from "./toolHandlers.ts";
import { scanPageHandlers } from "./scanPageHandlers.ts";

const healthHandlers = HttpApiBuilder.group(IsAgentReadyApi, "health", (group) =>
  group.handle("health", () => Effect.succeed({ status: "ok" as const })),
);

/** The services of each group of the API. */
type ApiGroups =
  | "health"
  | "scans"
  | "rankings"
  | "monitoring"
  | "outcomes"
  | "discoverability"
  | "benchmarks"
  | "methodology"
  | "mcp"
  | "tools"
  | "scanPage";

export const apiHandlers = (settings: InitiationSettings): GroupLayer<ApiGroups> =>
  Layer.mergeAll(
    healthHandlers,
    scanHandlers(settings),
    rankingsHandlers,
    monitoringHandlers,
    outcomesHandlers,
    discoverabilityHandlers,
    benchmarkHandlers,
    methodologyHandlers,
    mcpHandlers(settings),
    toolHandlers,
    scanPageHandlers,
  );
