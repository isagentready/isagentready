/**
 * The AP2 fix example of the catalog must give the current pass of 4.16:
 * the AP2 extension in capabilities.extensions, not the legacy field.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import ap2 from "../../../../../priv/methodology/checkpoints/ia.ap2.json" with { type: "json" };
import mpp from "../../../../../priv/methodology/checkpoints/ia.mpp.json" with { type: "json" };
import { checkAp2 } from "../../../src/checkers/agent-protocols/commerce.ts";
import { openApiQuality } from "../../../src/checkers/agent-protocols/open-api.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import { decodeJson, isJsonObject } from "../../../src/json.ts";

describe("4.16 AP2 advice", () => {
  it("gives an example that declares AP2 in capabilities.extensions", () => {
    const fragment = ap2.fix.steps[0]?.code_example ?? "";
    const card = Result.getOrThrow(decodeJson(`{"name": "Example agent", ${fragment}}`));
    expect(isJsonObject(card)).toBe(true);
    const checkpoint = checkAp2(isJsonObject(card) ? card : null, true, "capabilities");
    expect(checkpoint).toMatchObject({
      status: "pass",
      details: "The agent card declares AP2 in capabilities.extensions.",
    });
  });
});

describe("4.13 MPP advice", () => {
  const typed = (ref: string): JsonObject => ({
    "application/json": { schema: { $ref: `#/components/schemas/${ref}` } },
  });
  const spec = (operation: JsonObject): JsonObject => ({
    openapi: "3.1.0",
    info: { title: "API", version: "1.0.0" },
    paths: { "/reports": { post: operation } },
    components: {
      schemas: {
        Report: { type: "object", description: "A generated report" },
        ReportRequest: { type: "object", description: "The report options" },
        Error: { type: "object", description: "An error" },
      },
    },
  });
  const operation: JsonObject = {
    operationId: "createReport",
    summary: "Generate a report",
    requestBody: { content: typed("ReportRequest") },
    responses: {
      "200": { description: "The report", content: typed("Report") },
      "400": { description: "Invalid request", content: typed("Error") },
    },
  };
  const qualityOf = (document: JsonObject): Checkpoint =>
    openApiQuality(document, "https://example.com/openapi.json");

  it("keeps the 4.17 score of an operation that takes the example", () => {
    const fragment = Result.getOrThrow(decodeJson(`{${mpp.fix.steps[0]?.code_example ?? ""}}`));
    expect(isJsonObject(fragment)).toBe(true);
    const merged = isJsonObject(fragment)
      ? Rec.union(operation, fragment, (_recorded, example) => example)
      : operation;
    const before = qualityOf(spec(operation));
    const after = qualityOf(spec(merged));
    expect(before).toMatchObject({ status: "pass", score: 15 });
    expect(after.score).toBe(before.score);
  });
});
