/**
 * The output schemas of the page scan tools. Each one accepts each successful
 * answer of its tool. The SDK of a client validates `structuredContent` with it,
 * also when `isError` is true, so an error of these tools has only a text.
 */
import { jsonSchemaOf } from "@isagentready/report/json-schema";
import { PageReport } from "@isagentready/report/page/page-report";
import * as Rec from "effect/Record";

type JsonSchema = Readonly<Record<string, unknown>>;

const closedObject = (properties: JsonSchema): JsonSchema => ({
  type: "object",
  additionalProperties: false,
  properties,
  required: Rec.keys(properties),
});

const id = { type: "string", format: "uuid" };
const message = { type: "string" };
const target = closedObject({
  url: { type: "string", description: "The page, without the query and the fragment." },
  domain: { type: "string" },
  path: { type: "string" },
});

const started = closedObject({
  state: { const: "started" },
  id,
  target,
  message,
  report_url: { type: "string" },
});

const active = closedObject({
  state: { type: "string", enum: ["pending", "running"] },
  id,
  target,
  message,
  report_url: { type: "null" },
});

const notFound = closedObject({
  state: { const: "not_found" },
  target,
  message,
  report_url: { type: "null" },
});

/** MCP requires `type: "object"` at the root of an output schema. */
const oneOf = (answers: ReadonlyArray<JsonSchema>): JsonSchema => ({
  type: "object",
  anyOf: answers,
});

/** Builds the schemas. The walk over the report schema takes CPU, so no module does it at its load. */
export const pageOutputSchemas = (): {
  readonly scanPage: JsonSchema;
  readonly getPageResults: JsonSchema;
} => {
  const report = jsonSchemaOf(PageReport);
  return {
    scanPage: oneOf([started, report]),
    getPageResults: oneOf([active, notFound, report]),
  };
};
