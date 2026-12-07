import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { BenchmarkSnapshot } from "../contract/schemas/Benchmarks.ts";

export class BenchmarkGroup extends HttpApiGroup.make("benchmarks")
  .annotateMerge(tag("Benchmarks"))
  .add(
    HttpApiEndpoint.get(
      "getStateOfAgentReadyWebBenchmark",
      "/api/v2/benchmarks/state-of-agent-ready-web/:version",
      {
        params: { version: Schema.String },
        success: BenchmarkSnapshot,
        error: [HttpApiSchema.Empty(404)],
      },
    ).annotateMerge(
      operation({
        operationId: "getStateOfAgentReadyWebBenchmark",
        summary: "Get one immutable published benchmark snapshot",
        description:
          "Aggregate research for a fixed sample of eligible, previously submitted public sites. It is not an estimate of all websites and never includes private outcome imports.",
        parameters: [{ name: "version", in: "path", required: true, schema: Schema.String }],
        responses: {
          200: { description: "Persisted immutable aggregate snapshot" },
          404: { description: "Unknown or unpublished version" },
        },
      }),
    ),
  ) {}
