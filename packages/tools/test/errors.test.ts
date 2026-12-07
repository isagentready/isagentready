/** Callers match the errors and the services of the package by their tags. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import {
  EmptyInput,
  InputTooLarge,
  InvalidTarget,
  NameRequired,
  NotHtml,
  NotRobotsTxt,
  RequestBudgetExceeded,
  RobotsServerError,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "../src/Errors.ts";
import * as LlmsTxtGenerator from "../src/LlmsTxtGenerator.ts";
import { fieldNames } from "../src/LlmsTxtGenerator.ts";
import * as RobotsTester from "../src/RobotsTester.ts";
import * as StructuredDataValidator from "../src/StructuredDataValidator.ts";
import { ToolQuota } from "../src/Quota.ts";
import * as Wire from "../src/Wire.ts";

describe("tags", () => {
  it("namespaces every error with the package name", () => {
    const errors = [
      new InvalidTarget(),
      new EmptyInput(),
      new InputTooLarge({ maxBytes: 1 }),
      new ToolRateLimited({ retryAfterSeconds: 1 }),
      new ToolTimeout(),
      new RequestBudgetExceeded({ budget: 1 }),
      new Unreachable(),
      new UnexpectedStatus({ status: 500 }),
      new RobotsServerError({ status: 500 }),
      new NotRobotsTxt(),
      new NotHtml(),
      new NameRequired(),
    ];
    expect(Arr.map(errors, (error) => error._tag)).toEqual([
      "@isagentready/tools/InvalidTarget",
      "@isagentready/tools/EmptyInput",
      "@isagentready/tools/InputTooLarge",
      "@isagentready/tools/ToolRateLimited",
      "@isagentready/tools/ToolTimeout",
      "@isagentready/tools/RequestBudgetExceeded",
      "@isagentready/tools/Unreachable",
      "@isagentready/tools/UnexpectedStatus",
      "@isagentready/tools/RobotsServerError",
      "@isagentready/tools/NotRobotsTxt",
      "@isagentready/tools/NotHtml",
      "@isagentready/tools/NameRequired",
    ]);
  });

  it("names the quota service and the form fields", () => {
    expect(ToolQuota.key).toBe("@isagentready/tools/ToolQuota");
    expect(fieldNames).toEqual(["name", "summary", "details", "sections"]);
  });
});

const manifests = import.meta.glob<string>("../package.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("public surface", () => {
  it("exports only the entry points that parse the input and spend quota before a fetch", () => {
    const manifest = Effect.runSync(
      Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({ exports: Schema.Record(Schema.String, Schema.String) }),
        ),
      )(manifests["../package.json"]),
    );
    expect(manifest.exports).toEqual({
      "./errors": "./src/Errors.ts",
      "./quota": "./src/Quota.ts",
      "./target": "./src/Target.ts",
      "./robots-tester": "./src/RobotsTester.ts",
      "./llms-txt-generator": "./src/LlmsTxtGenerator.ts",
      "./structured-data-validator": "./src/StructuredDataValidator.ts",
      "./wire": "./src/Wire.ts",
    });
    // The wire module holds schemas and pure mappings only: no fetch and no evaluation.
    expect(Arr.sort(Rec.keys(Wire), Order.String)).toEqual([
      "LlmsDraft",
      "LlmsDraftPayload",
      "LlmsReply",
      "RobotsFetchPayload",
      "RobotsPastePayload",
      "RobotsReply",
      "RobotsTest",
      "StructuredDataCheck",
      "StructuredDataFetchPayload",
      "StructuredDataPastePayload",
      "StructuredDataReply",
      "ToolFailure",
      "ToolRunOutcome",
      "ToolRunRequest",
      "ToolRunStats",
      "WireCaller",
      "failureStatus",
      "maxWireFieldUnits",
      "toolFailure",
      "toolReply",
    ]);
    expect(Arr.sort(Rec.keys(RobotsTester), Order.String)).toEqual([
      "maxPasteBytes",
      "maxPathBytes",
      "normalizePath",
      "testFetchedRobots",
      "testPastedRobots",
    ]);
    expect(Arr.sort(Rec.keys(StructuredDataValidator), Order.String)).toEqual([
      "blockIssueCount",
      "maxPasteBytes",
      "validateFetchedPage",
      "validatePastedInput",
    ]);
    expect(Arr.sort(Rec.keys(LlmsTxtGenerator), Order.String)).toEqual([
      "draftLlmsTxt",
      "draftSections",
      "fieldLimits",
      "fieldNames",
      "render",
    ]);
  });
});
