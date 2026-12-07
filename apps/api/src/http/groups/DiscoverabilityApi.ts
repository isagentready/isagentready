import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { uuidPath } from "../contract/parameters.ts";
import {
  DiscoverabilityObservationBatch,
  DiscoverabilityObservationImportInput,
  DiscoverabilityProbeSet,
} from "../contract/schemas/Discoverability.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

export class DiscoverabilityGroup extends HttpApiGroup.make("discoverability")
  .annotateMerge(tag("Outcomes"))
  .add(
    HttpApiEndpoint.get("getDiscoverabilityProbeSet", "/api/v1/discoverability/probe-set", {
      success: DiscoverabilityProbeSet,
      error: [problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "getDiscoverabilityProbeSet",
        summary: "Get the current discoverability probe set",
        description:
          "Public, read-only. Returns the current probe set version, its SHA-256 hash, the probes, the site prompt template and the import limits. Use it to run the probes against an AI provider with your own key and to build a valid discoverability observation import.",
        responses: {
          200: { description: "Current probe set" },
          429: { description: "Rate limit exceeded" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "importDiscoverabilityObservations",
      "/api/v1/monitoring/sites/:site_id/discoverability-observations",
      {
        params: { site_id: Schema.String },
        success: DiscoverabilityObservationBatch.pipe(HttpApiSchema.status(201)),
        error: [problemStatus(404), problemStatus(409), problemStatus(422)],
      },
    ).annotateMerge(
      operation({
        operationId: "importDiscoverabilityObservations",
        summary: "Import bounded provider-neutral discoverability observations",
        description:
          "Requires a verified, unexpired owner. Validates every observation before one atomic import. Evidence is experimental, excluded from every score, and never supports a causal claim.",
        parameters: [uuidPath("site_id")],
        requestBody: {
          content: { "application/json": DiscoverabilityObservationImportInput },
          required: true,
        },
        security: "bearerAuth",
        responses: {
          201: { description: "Immutable batch created or idempotent original returned" },
          404: { description: "Site or resource not found" },
          409: { description: "Request identifier was reused for different content" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteDiscoverabilityObservationBatch",
      "/api/v1/monitoring/sites/:site_id/discoverability-observations/:batch_id",
      {
        params: { site_id: Schema.String, batch_id: Schema.String },
        success: HttpApiSchema.Empty(204),
        error: [problemStatus(404)],
      },
    ).annotateMerge(
      operation({
        operationId: "deleteDiscoverabilityObservationBatch",
        summary: "Hard-delete one private discoverability batch",
        description:
          "Hard-delete one private batch of external discoverability observations and the aggregates derived from it. Requires the management bearer token.",
        parameters: [uuidPath("site_id"), uuidPath("batch_id")],
        security: "bearerAuth",
        responses: {
          204: { description: "Private discoverability batch deleted" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  ) {}
