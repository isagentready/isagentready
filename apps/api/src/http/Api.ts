/**
 * The HTTP API of the Worker. Each area of the product is one group in
 * `groups/`, with its handlers in `handlers/`. A group lists its endpoints
 * with their contract; this module only joins the groups.
 */
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { componentSchemas } from "./contract/components.ts";
import { ApiNegotiation } from "./frame/negotiation.ts";
import { BenchmarkGroup } from "./groups/BenchmarkApi.ts";
import { DiscoverabilityGroup } from "./groups/DiscoverabilityApi.ts";
import { McpGroup } from "./groups/McpApi.ts";
import { MethodologyGroup } from "./groups/MethodologyApi.ts";
import { MonitoringGroup } from "./groups/MonitoringApi.ts";
import { OutcomesGroup } from "./groups/OutcomesApi.ts";
import { RankingsGroup } from "./groups/RankingsApi.ts";
import { PageScanGroup } from "./groups/PageScanApi.ts";
import { PageScanPageGroup } from "./groups/PageScanPageApi.ts";
import { ScanGroup } from "./groups/ScanApi.ts";
import { ToolGroup } from "./groups/ToolApi.ts";
import { ScanPageGroup } from "./groups/ScanPageApi.ts";

const Health = Schema.Struct({ status: Schema.Literal("ok") });

/** The health check of the Worker. It is not part of the public contract. */
export class HealthGroup extends HttpApiGroup.make("health")
  .add(HttpApiEndpoint.get("health", "/health", { success: Health }))
  .annotateMerge(OpenApi.annotations({ exclude: true })) {}

export class IsAgentReadyApi extends HttpApi.make("IsAgentReadyApi")
  .add(HealthGroup)
  .add(ScanGroup)
  .add(RankingsGroup)
  .add(MonitoringGroup)
  .add(OutcomesGroup)
  .add(DiscoverabilityGroup)
  .add(BenchmarkGroup)
  .add(MethodologyGroup)
  .add(McpGroup)
  .add(ToolGroup)
  .add(ScanPageGroup)
  .middleware(ApiNegotiation)
  .annotate(HttpApi.AdditionalSchemas, componentSchemas) {}

/** The endpoints of page scans. `workerRoutes` serves them only while page scans are on. */
export class PageScansApi extends HttpApi.make("PageScansApi")
  .add(PageScanGroup)
  .add(PageScanPageGroup)
  .middleware(ApiNegotiation) {}
