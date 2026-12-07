import * as Workflows from "alchemy/Workflows";
import * as Effect from "effect/Effect";
import { bindScanStorage } from "./ScanServices.ts";
import { auditPipelineServicesLayer, bindSiteAudits } from "./SiteAuditServices.ts";
import {
  AuditPipelineConfig,
  type AuditPipelineSettings,
  AuditWorkflow,
  auditPipeline,
} from "./siteAudits/workflow.ts";

/**
 * The audit workflow on the Worker. Bindings resolve one time, when the
 * Worker starts. Each run builds the services of its steps from them.
 */
export const auditWorkflowLive = (
  settings: AuditPipelineSettings,
): ReturnType<typeof makeAuditWorkflowLayer> => makeAuditWorkflowLayer(settings);

const makeAuditWorkflowLayer = (settings: AuditPipelineSettings) =>
  Workflows.layer(
    AuditWorkflow,
    Effect.gen(function* () {
      const services = auditPipelineServicesLayer(yield* bindScanStorage, yield* bindSiteAudits);
      return (payload: typeof AuditWorkflow.payloadSchema.Type) =>
        auditPipeline(payload).pipe(
          Effect.provide(services),
          Effect.provideService(AuditPipelineConfig, settings),
        );
    }),
  );
