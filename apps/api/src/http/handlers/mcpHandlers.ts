/** The handler of the MCP group: `POST /mcp` (`mcp/server.ts`). */
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { handleMcp } from "../../mcp/server.ts";
import type { InitiationSettings } from "../../scans/initiation.ts";
import { IsAgentReadyApi } from "../Api.ts";
import type { GroupLayer } from "../services.ts";

export const mcpHandlers = (settings: InitiationSettings): GroupLayer<"mcp"> =>
  HttpApiBuilder.group(IsAgentReadyApi, "mcp", (group) =>
    group.handle("mcpRequest", () => Effect.orDie(handleMcp(settings))),
  );
