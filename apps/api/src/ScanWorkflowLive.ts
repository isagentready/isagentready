import * as Workflows from "alchemy/Workflows";
import * as Effect from "effect/Effect";
import {
  PipelineConfig,
  type PipelineSettings,
  ScanWorkflow,
  scanPipeline,
} from "./scans/pipeline.ts";
import { bindScanStorage, pipelineServicesLayer } from "./ScanServices.ts";

/**
 * The scan workflow on the Worker. Bindings resolve one time, when the
 * Worker starts. Each run builds the services of its steps from them.
 */
export const scanWorkflowLive = (
  settings: PipelineSettings,
): ReturnType<typeof makeScanWorkflowLayer> => makeScanWorkflowLayer(settings);

const makeScanWorkflowLayer = (settings: PipelineSettings) =>
  Workflows.layer(
    ScanWorkflow,
    Effect.gen(function* () {
      const services = pipelineServicesLayer(yield* bindScanStorage);
      return (payload: typeof ScanWorkflow.payloadSchema.Type) =>
        scanPipeline(payload).pipe(
          Effect.provide(services),
          Effect.provideService(PipelineConfig, settings),
        );
    }),
  );
