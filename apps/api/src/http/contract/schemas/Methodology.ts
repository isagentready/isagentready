/**
 * The checkpoint catalog documents of API v2. The schemas come from
 * `packages/report` (`contractComponents`), which also builds the documents,
 * so the contract has one definition of each shape.
 */
import { contractComponents } from "@isagentready/report/openapi";
import { rawJsonSchema } from "../jsonSchema.ts";

const components = contractComponents();

const component = (name: string) =>
  rawJsonSchema(components[name] ?? {}).annotate({ identifier: name });

export const CheckpointDefinition = component("CheckpointDefinition");
export const CheckpointList = component("CheckpointList");
export const MethodologyChangelog = component("MethodologyChangelog");
export const MethodologyDocument = component("MethodologyDocument");
export const ScoringDocument = component("ScoringDocument");
