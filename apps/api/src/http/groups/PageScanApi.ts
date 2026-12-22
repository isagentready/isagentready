/**
 * The endpoints of page scans (docs/architecture/page-scans.md, "REST"). The
 * group is not part of `IsAgentReadyApi`: only a Worker with
 * `PAGE_SCANS_ENABLED` serves it and lists it in `/openapi.json`.
 */
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { open } from "../contract/jsonSchema.ts";
import { operation, type ParameterDoc, tag } from "../contract/operation.ts";
import {
  PageReport,
  PageScanAccepted,
  PageScanEnded,
  PageScanLimited,
  PageScanPending,
} from "../contract/schemas/PageScans.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

const locale: ParameterDoc = {
  name: "locale",
  in: "query",
  description: "The language of the texts. The default is en.",
  schema: Schema.Literals(["en", "nl"]).annotate({ default: "en" }),
};

const seconds = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const pollHeaders = {
  "Retry-After": {
    description:
      "Seconds to wait before the next poll of the page scan. Each poll uses one unit of the hourly API quota.",
    schema: seconds,
  },
};

const retryHeaders = {
  "Retry-After": { description: "Seconds to wait before retrying", schema: seconds },
};

export class PageScanGroup extends HttpApiGroup.make("pageScans")
  .annotateMerge(tag("Scans"))
  .add(
    HttpApiEndpoint.post("createPageScan", "/api/v2/page-scans", {
      success: [PageScanAccepted.pipe(HttpApiSchema.status(202)), PageReport],
      error: [
        problemStatus(400),
        problemStatus(422),
        PageScanLimited.pipe(HttpApiSchema.status(429)),
        problemStatus(503),
      ],
    }).annotateMerge(
      operation({
        operationId: "createPageScan",
        summary: "Start a scan of one page",
        description:
          "Starts a scan of one URL with its path. A page scan runs only the checkpoints that judge that page, and it does not change the result of the site. Poll the poll_url for the report. A target with a result of the last hour returns that report and starts no scan. The scan removes the query and the fragment of the URL.",
        requestBody: {
          content: {
            "application/json": open(
              Schema.Struct({
                url: Schema.String.annotate({
                  description:
                    "The URL of the page (http:// or https://). A URL without a scheme is https://.",
                  examples: ["https://example.com/docs/"],
                }),
              }),
            ),
          },
          required: true,
        },
        responses: {
          202: { description: "The page scan is pending or running", headers: pollHeaders },
          200: { description: "The report of a recent page scan of the target (cooldown)" },
          400: {
            description:
              "Missing required parameter. A body that does not parse also gives 400, but without a problem document.",
          },
          422: { description: "The URL is refused" },
          429: {
            description: "A limit is used up; reason names it",
            headers: retryHeaders,
          },
          503: { description: "Service temporarily unavailable", headers: retryHeaders },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getLatestPageReport", "/api/v2/page-scans/latest", {
      success: PageReport,
      error: [problemStatus(404), problemStatus(422), problemStatus(503)],
    }).annotateMerge(
      operation({
        operationId: "getLatestPageReport",
        summary: "Get the report of the latest page scan of a URL",
        description:
          "Returns the report of the newest completed page scan of the target. The target is the scheme, the domain and the path of the URL.",
        parameters: [
          {
            name: "url",
            in: "query",
            required: true,
            description:
              "The URL of the page (http:// or https://). A URL without a scheme is https://.",
            schema: Schema.String.annotate({ examples: ["https://example.com/docs/"] }),
          },
          locale,
        ],
        responses: {
          200: { description: "The page report" },
          404: { description: "No completed page scan found for this URL" },
          422: { description: "The URL is refused" },
          503: {
            description: "Service temporarily unavailable, or a result that is not readable",
            headers: retryHeaders,
          },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getPageScan", "/api/v2/page-scans/:id", {
      params: { id: Schema.String },
      success: [PageReport, PageScanEnded, PageScanPending.pipe(HttpApiSchema.status(202))],
      error: [problemStatus(404), problemStatus(503)],
    }).annotateMerge(
      operation({
        operationId: "getPageScan",
        summary: "Get a page scan",
        description:
          "Returns the report of a completed page scan. A page scan that failed or that was canceled has no report: the response then has its status and a message.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "The page scan ID from the create response",
            schema: Schema.String.annotate({ format: "uuid" }),
          },
          locale,
        ],
        responses: {
          200: { description: "The page report, or the end of a page scan without a report" },
          202: { description: "The page scan is pending or running", headers: pollHeaders },
          404: { description: "No page scan has this ID" },
          503: {
            description: "Service temporarily unavailable, or a result that is not readable",
            headers: retryHeaders,
          },
        },
      }),
    ),
  ) {}
