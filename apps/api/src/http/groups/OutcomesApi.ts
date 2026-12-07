import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { uuidPath } from "../contract/parameters.ts";
import {
  OutcomeImport,
  OutcomeIntervention,
  OutcomeInterventionInput,
  OutcomeTimeline,
} from "../contract/schemas/Outcomes.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

export class OutcomesGroup extends HttpApiGroup.make("outcomes")
  .annotateMerge(tag("Outcomes"))
  .add(
    HttpApiEndpoint.post(
      "importSearchConsoleOutcomes",
      "/api/v1/monitoring/sites/:site_id/outcome-imports/search-console",
      {
        params: { site_id: Schema.String },
        success: OutcomeImport,
        error: [problemStatus(404), problemStatus(422)],
      },
    ).annotateMerge(
      operation({
        operationId: "importSearchConsoleOutcomes",
        summary: "Import bounded Search Console daily evidence",
        description:
          "Requires a verified, unexpired owner. The raw application/octet-stream body uses the IARSC1 envelope containing separate Dates.csv and Filters.csv bytes, each capped at 2 MiB. Authentication runs before the body is consumed. Query and page exports are not accepted. Provenance is owner_uploaded_search_console_csv and associations never establish causation.",
        parameters: [
          uuidPath("site_id"),
          {
            name: "request_id",
            in: "query",
            required: true,
            schema: Schema.String.annotate({ format: "uuid" }),
          },
          { name: "property", in: "query", required: true, schema: Schema.String },
        ],
        requestBody: {
          content: { "application/octet-stream": Schema.String.annotate({ format: "binary" }) },
          required: true,
        },
        security: "bearerAuth",
        responses: {
          200: { description: "Completed import or idempotent original" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "importCrawlerLogOutcomes",
      "/api/v1/monitoring/sites/:site_id/outcome-imports/crawler-log",
      {
        params: { site_id: Schema.String },
        success: OutcomeImport,
        error: [problemStatus(404), problemStatus(422), HttpApiSchema.Empty(503)],
      },
    ).annotateMerge(
      operation({
        operationId: "importCrawlerLogOutcomes",
        summary: "Import a bounded canonical crawler-log CSV",
        description:
          "Requires a verified, unexpired owner. Authentication runs before the raw text/csv or application/octet-stream body is consumed. The body is capped at 25 MiB and 250000 rows. Raw IP addresses, full user agents, paths and referers are discarded. Verified counts mean matched provider-published range snapshot, not cryptographic attestation.",
        parameters: [
          uuidPath("site_id"),
          {
            name: "request_id",
            in: "query",
            required: true,
            schema: Schema.String.annotate({ format: "uuid" }),
          },
        ],
        requestBody: {
          content: {
            "text/csv": Schema.String.annotate({ format: "binary" }),
            "application/octet-stream": Schema.String.annotate({ format: "binary" }),
          },
          required: true,
        },
        security: "bearerAuth",
        responses: {
          200: { description: "Completed import or idempotent original" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
          503: { description: "No complete official crawler source snapshot available" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteOutcomeImport",
      "/api/v1/monitoring/sites/:site_id/outcome-imports/:batch_id",
      {
        params: { site_id: Schema.String, batch_id: Schema.String },
        success: HttpApiSchema.Empty(204),
        error: [problemStatus(404)],
      },
    ).annotateMerge(
      operation({
        operationId: "deleteOutcomeImport",
        summary: "Hard-delete one private import and its aggregates",
        description:
          "Hard-delete one private outcome import batch (Search Console or crawler log rows) and the aggregates derived from it. Requires the management bearer token.",
        parameters: [uuidPath("site_id"), uuidPath("batch_id")],
        security: "bearerAuth",
        responses: {
          204: { description: "Private import deleted" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getOutcomeTimeline", "/api/v1/monitoring/sites/:site_id/outcomes", {
      params: { site_id: Schema.String },
      success: OutcomeTimeline,
      error: [problemStatus(404), problemStatus(422)],
    }).annotateMerge(
      operation({
        operationId: "getOutcomeTimeline",
        summary: "Get bounded private outcome and intervention evidence",
        description:
          "Returns descriptive observations with causal_claim false. Search Console uses America/Los_Angeles source days and crawler logs use UTC.",
        parameters: [
          uuidPath("site_id"),
          { name: "date_from", in: "query", schema: Schema.String.annotate({ format: "date" }) },
          { name: "date_to", in: "query", schema: Schema.String.annotate({ format: "date" }) },
          { name: "batch_ids", in: "query", schema: Schema.String },
        ],
        security: "bearerAuth",
        responses: {
          200: { description: "Private bounded timeline" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "createOutcomeIntervention",
      "/api/v1/monitoring/sites/:site_id/interventions",
      {
        params: { site_id: Schema.String },
        success: OutcomeIntervention.pipe(HttpApiSchema.status(201)),
        error: [problemStatus(404), problemStatus(422)],
      },
    ).annotateMerge(
      operation({
        operationId: "createOutcomeIntervention",
        summary: "Create one immutable owner intervention",
        description:
          "Record an immutable owner intervention (for example: published llms.txt on a given date) so later runs and imported outcomes can be read against it. Interventions never imply causation in reports.",
        parameters: [uuidPath("site_id")],
        requestBody: { content: { "application/json": OutcomeInterventionInput }, required: true },
        security: "bearerAuth",
        responses: {
          201: { description: "Immutable intervention created" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteOutcomeIntervention",
      "/api/v1/monitoring/sites/:site_id/interventions/:intervention_id",
      {
        params: { site_id: Schema.String, intervention_id: Schema.String },
        success: HttpApiSchema.Empty(204),
        error: [problemStatus(404)],
      },
    ).annotateMerge(
      operation({
        operationId: "deleteOutcomeIntervention",
        summary: "Hard-delete one owner intervention",
        description: "Hard-delete one owner intervention. Requires the management bearer token.",
        parameters: [uuidPath("site_id"), uuidPath("intervention_id")],
        security: "bearerAuth",
        responses: {
          204: { description: "Intervention deleted" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  ) {}
