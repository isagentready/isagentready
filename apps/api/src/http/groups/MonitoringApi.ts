import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import { uuidPath } from "../contract/parameters.ts";
import { open, OpenObject } from "../contract/jsonSchema.ts";
import {
  MonitoringChannelInput,
  MonitoringChannelResponse,
  MonitoringClaimResponse,
  MonitoringHistoryResponse,
  MonitoringPolicy,
  MonitoringPolicyInput,
  MonitoringRecoveryResponse,
  MonitoringSite,
  MonitoringSiteUpdateInput,
  MonitoringStatus,
  MonitoringVerifyResponse,
} from "../contract/schemas/Monitoring.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

export class MonitoringGroup extends HttpApiGroup.make("monitoring")
  .annotateMerge(tag("Monitoring"))
  .add(
    HttpApiEndpoint.post("createMonitoringSite", "/api/v1/monitoring/sites", {
      success: MonitoringClaimResponse.pipe(HttpApiSchema.status(201)),
      error: [problemStatus(400), problemStatus(409), problemStatus(422), problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "createMonitoringSite",
        summary: "Create a site for monitoring",
        description:
          "Create a pending monitor for a public website. A successful response immediately returns a one-time management bearer token and an HTTPS file challenge. Keep the token secret: this API does not email it.",
        requestBody: {
          content: {
            "application/json": open(
              Schema.Struct({
                url: Schema.String.annotate({ format: "uri" }),
                locale: Schema.optionalKey(Schema.Literals(["en", "nl"])),
              }),
            ),
          },
          required: true,
        },
        responses: {
          201: {
            description:
              "Pending monitoring site, file challenge, and management token returned immediately",
          },
          400: { description: "Missing claim URL" },
          409: { description: "Domain already monitored" },
          422: { description: "Invalid claim" },
          429: { description: "Rate limit exceeded" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("verifyMonitoringSite", "/api/v1/monitoring/sites/:site_id/verify", {
      params: { site_id: Schema.String },
      success: MonitoringVerifyResponse.pipe(HttpApiSchema.status(202)),
      error: [problemStatus(404), problemStatus(503)],
    }).annotateMerge(
      operation({
        operationId: "verifyMonitoringSite",
        summary: "Verify the site file challenge",
        description:
          "Check the HTTPS file challenge returned when the monitoring site was created. It succeeds once the exact well-known file is reachable and matches the challenge. Authenticate with the management bearer token returned in that same creation response.",
        parameters: [uuidPath("site_id")],
        security: "bearerAuth",
        responses: {
          202: { description: "Ownership verification queued" },
          404: { description: "Site or resource not found" },
          503: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("recoverMonitoringSite", "/api/v1/monitoring/sites/:site_id/recovery", {
      params: { site_id: Schema.String },
      success: MonitoringRecoveryResponse.pipe(HttpApiSchema.status(202)),
      error: [problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "recoverMonitoringSite",
        summary: "Request a management recovery link",
        description:
          "Request a recovery link for the management token of a verified site. The link is sent to the owner email on file and expires after a short window. Always answers 202 so the endpoint cannot be used to probe which sites exist.",
        parameters: [uuidPath("site_id")],
        responses: {
          202: { description: "Recovery request accepted" },
          429: { description: "Rate limit exceeded" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMonitoringSite", "/api/v1/monitoring/sites/:site_id", {
      params: { site_id: Schema.String },
      success: MonitoringSite,
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getMonitoringSite",
        summary: "Get monitoring configuration",
        description:
          "Return the monitoring configuration of a verified site: cadence, pause state, active policy version, notification channels and the last completed run. Requires the management bearer token.",
        parameters: [uuidPath("site_id")],
        security: "bearerAuth",
        responses: {
          200: { description: "Monitoring site" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateMonitoringSite", "/api/v1/monitoring/sites/:site_id", {
      params: { site_id: Schema.String },
      success: MonitoringSite,
      error: [problemStatus(404), problemStatus(422)],
    }).annotateMerge(
      operation({
        operationId: "updateMonitoringSite",
        summary: "Pause, resume, or change cadence",
        description:
          "Pause or resume the monitor, or change its cadence. Changes apply to the next scheduled run. Requires the management bearer token.",
        parameters: [uuidPath("site_id")],
        requestBody: { content: { "application/json": MonitoringSiteUpdateInput }, required: true },
        security: "bearerAuth",
        responses: {
          200: { description: "Updated site" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("deleteMonitoringSite", "/api/v1/monitoring/sites/:site_id", {
      params: { site_id: Schema.String },
      success: HttpApiSchema.Empty(204),
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "deleteMonitoringSite",
        summary: "Delete the monitor and its history",
        description:
          "Permanently delete the monitor together with its run history, policies, channels, private imports and pending accountless setup data for the website. Public scan reports of the domain are not affected. Requires the management bearer token.",
        parameters: [uuidPath("site_id")],
        security: "bearerAuth",
        responses: {
          204: { description: "Deleted" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMonitoringPolicy", "/api/v1/monitoring/sites/:site_id/policy", {
      params: { site_id: Schema.String },
      success: MonitoringPolicy,
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getMonitoringPolicy",
        summary: "Get the active immutable policy snapshot",
        description:
          "Return the active readiness policy snapshot: its profile, baseline scan, required checkpoints, exceptions and methodology version. Policies are immutable; a new version replaces the active one.",
        parameters: [uuidPath("site_id")],
        security: "bearerAuth",
        responses: {
          200: { description: "Active policy" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createMonitoringPolicy", "/api/v1/monitoring/sites/:site_id/policies", {
      params: { site_id: Schema.String },
      success: [MonitoringPolicy, MonitoringPolicy.pipe(HttpApiSchema.status(201))],
      error: [problemStatus(404), problemStatus(422)],
    }).annotateMerge(
      operation({
        operationId: "createMonitoringPolicy",
        summary: "Create and activate a new policy version",
        description:
          "Create a new immutable policy version and activate it. Previous versions remain readable in history so gate results stay reproducible. Requires the management bearer token.",
        parameters: [uuidPath("site_id")],
        requestBody: { content: { "application/json": MonitoringPolicyInput }, required: true },
        security: "bearerAuth",
        responses: {
          200: { description: "Existing idempotent policy version" },
          201: { description: "New policy version" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMonitoringHistory", "/api/v1/monitoring/sites/:site_id/history", {
      params: { site_id: Schema.String },
      success: MonitoringHistoryResponse,
      error: [problemStatus(400), problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getMonitoringHistory",
        summary: "List monitoring runs",
        description:
          "List completed monitoring runs, newest first, with score, grade, methodology version and gate outcome. Supports cursor pagination. Requires the management bearer token.",
        parameters: [
          uuidPath("site_id"),
          {
            name: "limit",
            in: "query",
            schema: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
          },
          { name: "before", in: "query", schema: Schema.String.annotate({ format: "uuid" }) },
        ],
        security: "bearerAuth",
        responses: {
          200: { description: "Monitoring history" },
          400: { description: "Invalid monitoring request" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get(
      "getMonitoringDiff",
      "/api/v1/monitoring/sites/:site_id/runs/:run_id/diff",
      {
        params: { site_id: Schema.String, run_id: Schema.String },
        success: OpenObject,
        error: [problemStatus(404), problemStatus(422)],
      },
    ).annotateMerge(
      operation({
        operationId: "getMonitoringDiff",
        summary: "Compare two monitoring runs",
        description:
          "Compare two monitoring runs of the same site and return checkpoints that changed status or score. Runs on different methodology versions are compared per checkpoint id with the version difference flagged.",
        parameters: [uuidPath("site_id"), uuidPath("run_id")],
        security: "bearerAuth",
        responses: {
          200: { description: "Run diff" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMonitoringStatus", "/api/v1/monitoring/sites/:site_id/status", {
      params: { site_id: Schema.String },
      success: [MonitoringStatus, MonitoringStatus.pipe(HttpApiSchema.status(202))],
      error: [
        problemStatus(404),
        MonitoringStatus.pipe(HttpApiSchema.status(412)),
        MonitoringStatus.pipe(HttpApiSchema.status(503)),
      ],
    }).annotateMerge(
      operation({
        operationId: "getMonitoringStatus",
        summary: "Get readiness gate status",
        description:
          "Return the current readiness gate status: pass or fail against the active policy, the run it was evaluated on and the checkpoints that block a pass. Suitable for CI gates.",
        parameters: [uuidPath("site_id")],
        security: "bearerAuth",
        responses: {
          200: { description: "Latest run passed" },
          202: { description: "No terminal run yet" },
          404: { description: "Site or resource not found" },
          412: { description: "Latest run failed policy" },
          503: { description: "Latest scan failed" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("createMonitoringChannel", "/api/v1/monitoring/sites/:site_id/channels", {
      params: { site_id: Schema.String },
      success: MonitoringChannelResponse.pipe(HttpApiSchema.status(201)),
      error: [problemStatus(404), problemStatus(422), problemStatus(429), problemStatus(503)],
    }).annotateMerge(
      operation({
        operationId: "createMonitoringChannel",
        summary: "Create an email or webhook channel",
        description:
          "Create an email or webhook notification channel. Webhook channels receive signed JSON deliveries; the signing secret is returned once on creation. An email channel sends a confirmation email, with a limit of 5 an hour for each mailbox and 20 a day for each site. Requires the management bearer token.",
        parameters: [uuidPath("site_id")],
        requestBody: { content: { "application/json": MonitoringChannelInput }, required: true },
        security: "bearerAuth",
        responses: {
          201: { description: "Channel and optional one-time webhook secret" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
          429: { description: "Rate limit exceeded" },
          503: { description: "Service temporarily unavailable" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "rotateMonitoringChannelSecret",
      "/api/v1/monitoring/sites/:site_id/channels/:channel_id/rotate-secret",
      {
        params: { site_id: Schema.String, channel_id: Schema.String },
        success: MonitoringChannelResponse,
        error: [problemStatus(404), problemStatus(422)],
      },
    ).annotateMerge(
      operation({
        operationId: "rotateMonitoringChannelSecret",
        summary: "Rotate a webhook signing secret",
        description:
          "Rotate the signing secret of a webhook channel. The new secret is returned once; deliveries signed with the old secret stop immediately.",
        parameters: [uuidPath("site_id"), uuidPath("channel_id")],
        security: "bearerAuth",
        responses: {
          200: { description: "Rotated one-time webhook secret" },
          404: { description: "Site or resource not found" },
          422: { description: "Invalid monitoring request" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteMonitoringChannel",
      "/api/v1/monitoring/sites/:site_id/channels/:channel_id",
      {
        params: { site_id: Schema.String, channel_id: Schema.String },
        success: HttpApiSchema.Empty(204),
        error: [problemStatus(404)],
      },
    ).annotateMerge(
      operation({
        operationId: "deleteMonitoringChannel",
        summary: "Delete a notification channel",
        description:
          "Delete a notification channel. Pending deliveries to the channel are dropped. Requires the management bearer token.",
        parameters: [uuidPath("site_id"), uuidPath("channel_id")],
        security: "bearerAuth",
        responses: {
          204: { description: "Deleted" },
          404: { description: "Site or resource not found" },
        },
      }),
    ),
  ) {}
