import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";
import { operation, tag } from "../contract/operation.ts";
import {
  CheckpointDefinition,
  CheckpointList,
  MethodologyChangelog,
  MethodologyDocument,
  ScoringDocument,
} from "../contract/schemas/Methodology.ts";
import { problemStatus } from "../contract/schemas/Problem.ts";

export class MethodologyGroup extends HttpApiGroup.make("methodology")
  .annotateMerge(tag("Methodology"))
  .add(
    HttpApiEndpoint.get("listCheckpoints", "/api/v2/checkpoints", {
      success: CheckpointList,
      error: [problemStatus(400), problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "listCheckpoints",
        summary: "List the checkpoint definitions",
        description:
          "Returns the definitions of one methodology version with stable id, legacy id, agentready.org practice ids, stage, strength, evidence type, fix steps, a read-only verify command and the aggregate rates of the latest published benchmark.",
        parameters: [
          {
            name: "stage",
            in: "query",
            description: "Find, read or act.",
            schema: Schema.Literals(["find", "read", "act"]),
          },
          {
            name: "strength",
            in: "query",
            description: "Checkpoint priority; see strength_source and ar_strengths.",
            schema: Schema.Literals(["MUST", "SHOULD", "MAY"]),
          },
          {
            name: "category",
            in: "query",
            description: "Scanner category, for example agent_protocols.",
            schema: Schema.String,
          },
          {
            name: "ar",
            in: "query",
            description: "agentready.org practice id, for example AR-ACT-02.",
            schema: Schema.String,
          },
          {
            name: "version",
            in: "query",
            description: "Methodology version. The default is the current version.",
            schema: Schema.String.annotate({ examples: ["2026-10-30"] }),
          },
          {
            name: "include_retired",
            in: "query",
            description: "Also list retired checkpoints.",
            schema: Schema.Boolean,
          },
        ],
        responses: {
          200: { description: "List the checkpoint definitions" },
          400: { description: "A filter has an invalid value" },
          404: { description: "Unknown methodology version" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getCheckpoint", "/api/v2/checkpoints/:id", {
      params: { id: Schema.String },
      success: CheckpointDefinition,
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getCheckpoint",
        summary: "Get one checkpoint definition",
        description:
          "Returns one definition by stable id (ia.robots-txt) or legacy id (1.1). Retired checkpoints resolve, so old reports keep working.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "Stable id or legacy id.",
            schema: Schema.String.annotate({ examples: ["ia.robots-txt"] }),
          },
          {
            name: "version",
            in: "query",
            description: "Methodology version. The default is the current version.",
            schema: Schema.String.annotate({ examples: ["2026-10-30"] }),
          },
        ],
        responses: {
          200: { description: "Get one checkpoint definition" },
          404: { description: "Unknown checkpoint id or methodology version" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMethodology", "/api/v2/methodology", {
      success: MethodologyDocument,
      error: [problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "getMethodology",
        summary: "Get the current methodology spec",
        description:
          "Returns the stages, the strength rule, the evidence types, the agentready.org practices, the changelog and the checkpoint definitions of the current version. The spec holds no weights or points.",
        responses: {
          200: { description: "Get the current methodology spec" },
          429: { description: "Too many requests" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMethodologyChangelog", "/api/v2/methodology/changelog", {
      success: MethodologyChangelog,
      error: [problemStatus(429)],
    }).annotateMerge(
      operation({
        operationId: "getMethodologyChangelog",
        summary: "Get the methodology changelog",
        description:
          "Returns every methodology version with its date, summary and the stable ids it introduced, revised or retired.",
        responses: {
          200: { description: "Get the methodology changelog" },
          429: { description: "Too many requests" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getMethodologyVersion", "/api/v2/methodology/:version", {
      params: { version: Schema.String },
      success: MethodologyDocument,
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getMethodologyVersion",
        summary: "Get one methodology spec version",
        description: "Returns the methodology spec document of one supported version.",
        parameters: [
          {
            name: "version",
            in: "path",
            required: true,
            description: "Methodology version.",
            schema: Schema.String.annotate({ examples: ["2026-10-30"] }),
          },
        ],
        responses: {
          200: { description: "Get one methodology spec version" },
          404: { description: "Unknown methodology version" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("getScoringPolicy", "/api/v2/methodology/:version/scoring", {
      params: { version: Schema.String },
      success: ScoringDocument,
      error: [problemStatus(404)],
    }).annotateMerge(
      operation({
        operationId: "getScoringPolicy",
        summary: "Get the scoring policy of one methodology version",
        description:
          "Returns the category weights, the points per checkpoint, the score roles and the grade bands. The scoring policy is separate from the spec.",
        parameters: [
          {
            name: "version",
            in: "path",
            required: true,
            description: "Methodology version.",
            schema: Schema.String.annotate({ examples: ["2026-10-30"] }),
          },
        ],
        responses: {
          200: { description: "Get the scoring policy of one methodology version" },
          404: { description: "Unknown methodology version" },
        },
      }),
    ),
  ) {}
