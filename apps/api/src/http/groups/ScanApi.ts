import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { open } from "../contract/jsonSchema.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";
import { ScanPending, ScanReportV4, ScanResult } from "../contract/schemas/Scans.ts";

/** `200` of `POST /api/v1/scans/{id}/cancel`. */
const ScanCanceled = Schema.Struct({
  id: Schema.String.annotate({ format: "uuid" }),
  status: Schema.Literal("canceled"),
});

export class ScanGroup extends HttpApiGroup.make("scans")
  .annotateMerge(tag("Scans"))
  .add(
    HttpApiEndpoint.get("getScanReportV4", "/api/v2/scans/:domain/report", {
      params: { domain: Schema.String },
      success: ScanReportV4,
      error: [problemStatus(404), problemStatus(409)],
    }).annotateMerge(
      operation({
        operationId: "getScanReportV4",
        summary: "Get the report contract 4.0 of the latest scan of a domain",
        description:
          "Returns report contract 4.0 of the most recent completed scan when that scan is under methodology 2027-01 or later. A scan under an older methodology keeps contract 3.2: this endpoint answers 409, and GET /api/v1/scan/{domain} serves it.",
        parameters: [
          {
            name: "domain",
            in: "path",
            required: true,
            description: "The domain to get the report for (e.g., example.com)",
            schema: Schema.String.annotate({ examples: ["example.com"] }),
          },
          {
            name: "locale",
            in: "query",
            description: "The language of the texts. The default is en.",
            schema: Schema.Literals(["en", "nl"]).annotate({ default: "en" }),
          },
        ],
        responses: {
          200: { description: "Report contract 4.0" },
          404: { description: "No completed scan found for this domain" },
          409: { description: "The latest completed scan has report contract 3.2" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getScanResults", "/api/v1/scan/:domain", {
      params: { domain: Schema.String },
      success: [ScanResult, ScanPending.pipe(HttpApiSchema.status(202))],
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getScanResults",
        summary: "Get latest scan results for a domain",
        description:
          "Returns the most recent completed scan results for the given domain, including overall score, letter grade, per-category breakdowns, and individual checkpoint results with recommendations.",
        parameters: [
          {
            name: "domain",
            in: "path",
            required: true,
            description: "The domain to get scan results for (e.g., example.com)",
            schema: Schema.String.annotate({ examples: ["example.com"] }),
          },
          {
            name: "checkpoints",
            in: "query",
            description:
              "failing keeps only the checkpoints with the status fail or partial. The default is all.",
            schema: Schema.Literals(["all", "failing"]).annotate({ default: "all" }),
          },
          {
            name: "include",
            in: "query",
            description:
              "contract adds the full definition plus the outcome to each checkpoint as contract.",
            schema: Schema.Literal("contract"),
          },
        ],
        responses: {
          200: { description: "Completed scan results" },
          202: {
            description: "Scan is in progress",
            headers: {
              "Retry-After": {
                description:
                  "Seconds to wait before the next poll of the scan result. Each poll uses one unit of the hourly API quota.",
                schema: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
              },
            },
          },
          404: { description: "No scan found for this domain" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createScan", "/api/v1/scan", {
      success: [
        open(
          Schema.Struct({
            id: Schema.optionalKey(
              Schema.String.annotate({ description: "Scan ID", format: "uuid" }),
            ),
            domain: Schema.optionalKey(
              Schema.String.annotate({ description: "Normalized domain" }),
            ),
            status: Schema.optionalKey(Schema.Literals(["pending", "running"])),
            poll_url: Schema.optionalKey(
              Schema.String.annotate({ description: "URL to poll for results" }),
            ),
            retry_after: Schema.optionalKey(
              Schema.Int.annotate({
                description:
                  "Seconds to wait before the next poll. Equal to the Retry-After header.",
              }).check(Schema.isGreaterThanOrEqualTo(1)),
            ),
            message: Schema.optionalKey(Schema.String),
            cancel_token: Schema.optionalKey(
              Schema.String.annotate({
                description:
                  "Only in the response of the request that created the scan. POST /api/v1/scans/{id}/cancel takes it as a bearer token.",
              }),
            ),
          }),
        ).pipe(HttpApiSchema.status(202)),
        ScanResult,
      ],
      error: [problemStatus(400), problemStatus(422), problemStatus(429), problemStatus(503)],
    }).annotateMerge(
      operation({
        operationId: "createScan",
        summary: "Trigger a new scan",
        description:
          "Start scanning a website for AI agent readiness. The scan runs asynchronously and typically takes 15-30 seconds. Poll GET /api/v1/scan/{domain} for results. If a recent scan exists (within 1 hour), returns the cached results instead.",
        requestBody: {
          content: {
            "application/json": open(
              Schema.Struct({
                url: Schema.String.annotate({
                  description: "The full URL to scan (must be http:// or https://)",
                  examples: ["https://example.com"],
                }),
              }),
            ),
          },
          required: true,
        },
        responses: {
          202: {
            description: "Scan enqueued successfully",
            headers: {
              "Retry-After": {
                description:
                  "Seconds to wait before the next poll of the scan result. Each poll uses one unit of the hourly API quota.",
                schema: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
              },
            },
          },
          200: { description: "Recent scan exists (cooldown), returning cached results" },
          400: { description: "Missing required parameter" },
          422: { description: "Invalid URL" },
          429: {
            description:
              "Rate limit exceeded; retry after the number of seconds in the Retry-After header",
            headers: {
              "Retry-After": { description: "Seconds to wait before retrying", schema: Schema.Int },
            },
          },
          503: {
            description:
              "Service temporarily unavailable; retry after the number of seconds in the Retry-After header",
            headers: {
              "Retry-After": {
                description: "Seconds to wait before retrying",
                schema: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
              },
            },
          },
        },
      }),
    ),
  )
  .add(
    // The scan start of the web app: the answer of `createScan` plus `initiation`
    // (`created` or `active`). Not part of the public contract (#409).
    HttpApiEndpoint.post("startWebScan", "/internal/web/scans", {
      success: Schema.Unknown,
    }).annotateMerge(OpenApi.annotations({ exclude: true })),
  )
  .add(
    HttpApiEndpoint.post("cancelScan", "/api/v1/scans/:id/cancel", {
      params: { id: Schema.String },
      success: ScanCanceled,
      error: [
        problemStatus(401),
        problemStatus(404),
        problemStatus(409),
        problemStatus(429),
        problemStatus(503),
      ],
    }).annotateMerge(
      operation({
        operationId: "cancelScan",
        summary: "Cancel a pending or running scan",
        description:
          "Stops a scan that is pending or running. Only the request that created the scan receives its cancel_token; send it as a bearer token.",
        parameters: [
          {
            name: "id",
            in: "path",
            description: "The scan ID from the create response",
            schema: Schema.String.annotate({ format: "uuid" }),
          },
        ],
        responses: {
          200: { description: "The scan is canceled" },
          401: { description: "A valid cancel token is required" },
          404: { description: "No scan has this ID" },
          409: { description: "The scan is not pending or running" },
          429: {
            description: "Rate limit exceeded",
            headers: {
              "Retry-After": { description: "Seconds to wait before retrying", schema: Schema.Int },
            },
          },
          503: { description: "The scan could not be canceled" },
        },
      }),
    ),
  ) {}
