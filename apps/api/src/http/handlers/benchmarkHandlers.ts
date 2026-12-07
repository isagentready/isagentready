/**
 * The immutable benchmark snapshot of API v2. Port of
 * `Api.V2.BenchmarkController`: the aggregate snapshot of a published report,
 * or the `404` problem.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import { IsAgentReadyApi } from "../Api.ts";
import { jsonResponse, problem, requestPath } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";

const snapshot = (version: string) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const benchmarks = yield* Benchmarks;
    const report = yield* benchmarks.getReportByVersion(version, "published");
    return Option.match(report, {
      onNone: () => problem(requestPath(request.url), 404, "not_found"),
      onSome: (row) => jsonResponse(row.aggregate_snapshot),
    });
  });

export const benchmarkHandlers: GroupLayer<"benchmarks"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "benchmarks",
  (group) =>
    group.handle("getStateOfAgentReadyWebBenchmark", ({ params }) =>
      Effect.orDie(snapshot(params.version)),
    ),
);
