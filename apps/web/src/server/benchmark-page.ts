/**
 * The data of the benchmark research pages: one call to the API Worker per view
 * (`GET /pages/{locale}/benchmarks/state-of-agent-ready-web[/{version}]`).
 */
import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { createApiClient } from "./api-client.ts";
import { type BenchmarkLoad, benchmarkApiPath, benchmarkRequest } from "./benchmark-request.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";

export type { BenchmarkLoad } from "./benchmark-request.ts";

export const loadBenchmark = createServerFn({ method: "GET" })
  .validator(benchmarkRequest)
  .handler(async ({ data }): Promise<BenchmarkLoad> => {
    const result = await createApiClient(internalApi(workerEnv())).benchmarkPage(
      benchmarkApiPath(data),
    );
    if (result.ok) {
      return result.data.state === "empty"
        ? { kind: "empty" }
        : { kind: "report", report: result.data };
    }
    if (result.error.kind === "not-found") {
      return { kind: "not-found" };
    }
    setResponseStatus(503);
    return { kind: "unavailable" };
  });
