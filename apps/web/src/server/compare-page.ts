/**
 * The data of the compare page: one call of the API Worker per view
 * (`GET /pages/{locale}/compare?a=&b=`), and the start of the missing scans
 * (`POST /:locale/compare/:a/:b`).
 */
import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { createApiClient } from "./api-client.ts";
import { type CompareLoad, compareApiPath, compareRequest } from "./compare-request.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";

export type { CompareLoad } from "./compare-request.ts";

export const loadCompare = createServerFn({ method: "GET" })
  .validator(compareRequest)
  .handler(async ({ data }): Promise<CompareLoad> => {
    const result = await createApiClient(internalApi(workerEnv())).comparePage(
      compareApiPath(data),
    );
    if (result.ok) {
      return { kind: "view", view: result.data };
    }
    // A failed load is not a page: 503, so a crawler retries it and keeps no copy.
    setResponseStatus(503);
    return { kind: "unavailable" };
  });
