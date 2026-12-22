/**
 * The services that a handler of the HTTP API can use. The Worker builds
 * them for each request, because the D1, R2 and Durable Object bindings
 * exist only inside a request.
 */
import type { Leads } from "@isagentready/db/Leads";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { Discoverability } from "@isagentready/db/Discoverability";
import type { McpEvents } from "@isagentready/db/McpEvents";
import type { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { Outcomes } from "@isagentready/db/Outcomes";
import type { Rankings } from "@isagentready/db/Rankings";
import type { PageScanning } from "@isagentready/db/PageScanning";
import type { PageScanDocumentStore, ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import type * as HttpRouter from "effect/http/HttpRouter";
import type * as Layer from "effect/Layer";
import type { LeadActions } from "../reportMail/actions.ts";
import type { ReportMailer } from "../scanPage/services.ts";
import type { FaviconFetcher, FaviconStore } from "../favicon/faviconCache.ts";
import type { ScanControl } from "../scans/cancel.ts";
import type { ProgressSink } from "../scans/pipeline.ts";
import type { InitiationSettings, ScanWorkflows } from "../scans/initiation.ts";
import type { PageScanWorkflows } from "../scans/pageInitiation.ts";
import type { ScanQuota } from "../scans/quota.ts";
import type { ToolRunLeases } from "../tools/lease.ts";
import type { ToolRunnerGateway } from "../tools/run.ts";
import type { ParsedBody } from "./frame/body.ts";
import type { ApiNegotiation } from "./frame/negotiation.ts";
import type { RequestQuota } from "./frame/rateLimit.ts";
import type { ApiRateLimit } from "./handlers/scanHandlers.ts";

/** The settings of the routes: the scan settings, and the switches of the MCP App view and of page scans. */
export interface RouteSettings extends InitiationSettings {
  /** `MCP_APP_ENABLED`: the MCP endpoint and the discovery documents list the app view. */
  readonly mcpApp: boolean;
  /** `PAGE_SCANS_ENABLED`: the page scan endpoints exist, and `/openapi.json` lists them. */
  readonly pageScans: boolean;
}

type RequestServices =
  | Scanning
  | PageScanning
  | ScanDocumentStore
  | PageScanDocumentStore
  | SecureRandom.SecureRandom
  | ScanWorkflows
  | PageScanWorkflows
  | ScanQuota
  | ScanControl
  | ProgressSink
  | RequestQuota
  | ApiRateLimit
  | ParsedBody
  | Monitoring
  | MonitoringAccess
  | Outcomes
  | Discoverability
  | McpEvents
  | Rankings
  | Benchmarks
  | FaviconStore
  | FaviconFetcher
  | ToolRunnerGateway
  | ToolRunLeases
  | Leads
  | ReportMailer
  | LeadActions;

/** A requirement of one request: the router of Effect takes it from the request fiber. */
type Requires<R> = R extends unknown ? HttpRouter.Request<"Requires", R> : never;

/**
 * The layer of one handler group. A handler uses the request services; the
 * Worker provides them around each request (`ApiRuntime.ts`), the tests provide
 * doubles.
 */
export type GroupLayer<Name extends string, Api extends string = "IsAgentReadyApi"> = Layer.Layer<
  GroupService<Name, Api>,
  never,
  GroupRequirements
>;

/** The service of each named group; a union of names gives a union of services. */
type GroupService<Name extends string, Api extends string> = Name extends string
  ? HttpApiGroup.Service<Api, Name>
  : never;

/** What a route needs: the request services, which the frame provides per request. */
export type RouteRequirements = Requires<RequestServices>;

/** What a group layer needs: the negotiation middleware and the request services. */
type GroupRequirements = ApiNegotiation | RouteRequirements;
