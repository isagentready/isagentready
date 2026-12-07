/**
 * The data of the rankings pages: one call of the API Worker per view
 * (`GET /pages/{locale}/rankings[/{industry}]`). The route loader calls the
 * server function; the result decides the status of the page.
 */
import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { createApiClient } from "./api-client.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import {
  type RankingsLoad,
  localizeView,
  rankingsApiPath,
  rankingsRequest,
} from "./rankings-request.ts";

export type { RankingsLoad } from "./rankings-request.ts";

export const loadRankings = createServerFn({ method: "GET" })
  .validator(rankingsRequest)
  .handler(async ({ data }): Promise<RankingsLoad> => {
    const result = await createApiClient(internalApi(workerEnv())).rankingsPage(
      rankingsApiPath(data),
    );
    if (result.ok) {
      if ("group" in result.data) return { kind: "unranked", view: result.data };
      return { kind: "view", view: localizeView(result.data, data.locale) };
    }
    if (result.error.kind === "not-found") {
      return { kind: "not-found" };
    }
    // A failed load is not a page: 503, so a crawler retries it and keeps no copy.
    setResponseStatus(503);
    return { kind: "unavailable" };
  });
