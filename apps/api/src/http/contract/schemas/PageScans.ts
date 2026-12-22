import { pageReportOpenApi } from "@isagentready/report/openapi";
import * as Schema from "effect/Schema";
import { open, rawJsonSchema } from "../jsonSchema.ts";
import { ApiError } from "./Problem.ts";

/** The report of a completed page scan: contract `page-1` of `packages/report`. */
export const PageReport = rawJsonSchema(pageReportOpenApi).annotate({ identifier: "PageReport" });

const scanId = Schema.String.annotate({ description: "Page scan ID", format: "uuid" });

const target = open(
  Schema.Struct({
    url: Schema.String.annotate({
      description:
        "The URL that the scan reads, without the query and the fragment. The host is the normalized domain, which can have characters outside ASCII.",
    }),
    domain: Schema.String.annotate({ description: "Normalized domain" }),
    path: Schema.String.annotate({ description: "Normalized path" }),
  }),
).annotate({ description: "The page target. Page scans of one target share a cooldown." });

const retryAfter = Schema.Int.annotate({
  description: "Seconds to wait before the next poll. Equal to the Retry-After header.",
}).check(Schema.isGreaterThanOrEqualTo(1));

/** `202` of `POST /api/v2/page-scans` for a created or an active page scan. */
export const PageScanAccepted = open(
  Schema.Struct({
    id: scanId,
    status: Schema.Literals(["pending", "running"]),
    methodology_version: Schema.String,
    target,
    poll_url: Schema.String.annotate({ description: "URL to poll for the result" }),
    retry_after: retryAfter,
    message: Schema.String,
    cancel_token: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "Only in the response of the request that created the page scan. POST /api/v1/scans/{id}/cancel takes it as a bearer token.",
      }),
    ),
  }),
).annotate({ identifier: "PageScanAccepted" });

/** `202` of `GET /api/v2/page-scans/{id}`. */
export const PageScanPending = open(
  Schema.Struct({
    id: scanId,
    status: Schema.Literals(["pending", "running"]),
    methodology_version: Schema.String,
    target,
    retry_after: retryAfter,
    message: Schema.String,
  }),
).annotate({ identifier: "PageScanPending" });

/** `200` of `GET /api/v2/page-scans/{id}` for a page scan that ended without a result. */
export const PageScanEnded = open(
  Schema.Struct({
    id: scanId,
    status: Schema.Literals(["failed", "canceled"]),
    methodology_version: Schema.String,
    target,
    message: Schema.String.annotate({ description: "Why the page scan has no result" }),
  }),
).annotate({ identifier: "PageScanEnded" });

/** `429` of `POST /api/v2/page-scans`: the problem document with the limit that is used up. */
export const PageScanLimited = open(
  Schema.Struct({
    ...ApiError.fields,
    reason: Schema.optionalKey(
      Schema.Literals(["scan_quota", "page_scan_budget"]).annotate({
        description:
          "The limit that is used up: the scan quota of the client, or the page scan budget of the domain. Absent for the burst limit.",
      }),
    ),
    retry_after: Schema.Int.annotate({
      description: "Seconds to wait before retrying. Equal to the Retry-After header.",
    }).check(Schema.isGreaterThanOrEqualTo(1)),
  }),
).annotate({ identifier: "PageScanLimited" });
