/**
 * The documentation of one operation of the API contract.
 *
 * The endpoints decode their inputs leniently, as the Phoenix controllers
 * do: a handler reads a query value, a header or a body itself and answers
 * with the problem document of the controller. The contract of these inputs
 * still comes from Effect schemas: `operation` converts them to JSON Schema
 * when the OpenAPI document is built. The outputs are the success and error
 * schemas of the endpoint itself.
 */
import * as Arr from "effect/Array";
import type * as Context from "effect/Context";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { includeAnnotationKey } from "./annotationKeys.ts";

export interface ParameterDoc {
  readonly name: string;
  readonly in: "path" | "query" | "header";
  readonly required?: boolean;
  readonly description?: string;
  readonly schema: Schema.Top;
}

interface HeaderDoc {
  readonly description?: string;
  readonly schema: Schema.Top;
}

interface ResponseDoc {
  readonly description: string;
  readonly headers?: Readonly<Record<string, HeaderDoc>>;
}

interface RequestBodyDoc {
  readonly content: Readonly<Record<string, Schema.Top>>;
  readonly required?: boolean;
  readonly description?: string;
}

interface OperationDoc {
  readonly operationId: string;
  readonly summary: string;
  readonly description: string;
  readonly parameters?: ReadonlyArray<ParameterDoc>;
  readonly requestBody?: RequestBodyDoc;
  readonly security?: "bearerAuth";
  readonly responses: Readonly<Record<string, ResponseDoc>>;
}

type Json = Record<string, unknown>;

const DEFS = "#/$defs/";
const COMPONENTS = "#/components/schemas/";

/** Rewrites the `$defs` references of a JSON Schema document to OpenAPI components. */
const toComponentRefs = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, toComponentRefs);
  }
  if (!Predicate.isObject(value)) {
    return value;
  }
  return Record.map(value, (entry, key) =>
    key === "$ref" && Predicate.isString(entry) && Str.startsWith(DEFS)(entry)
      ? `${COMPONENTS}${Str.slice(DEFS.length)(entry)}`
      : toComponentRefs(entry),
  );
};

/**
 * The JSON Schema of a documented input. A schema with an identifier
 * becomes a reference; the API registers each identified schema as a
 * component (`HttpApi.AdditionalSchemas`).
 */
const jsonSchemaOf = (schema: Schema.Top): unknown =>
  toComponentRefs(Schema.toJsonSchemaDocument(schema, { includeAnnotationKey }).schema);

const parameterJson = (parameter: ParameterDoc): Json => ({
  name: parameter.name,
  in: parameter.in,
  ...(parameter.required === true || parameter.in === "path" ? { required: true } : {}),
  ...(parameter.description === undefined ? {} : { description: parameter.description }),
  schema: jsonSchemaOf(parameter.schema),
});

const headerJson = (header: HeaderDoc): Json => ({
  ...(header.description === undefined ? {} : { description: header.description }),
  schema: jsonSchemaOf(header.schema),
});

const responsesJson = (generated: unknown, docs: OperationDoc["responses"]): Json => {
  const existing = Predicate.isObject(generated) ? generated : {};
  return Record.map(docs, (doc, status) => {
    const response = existing[status];
    const content = Predicate.isObject(response) ? response["content"] : undefined;
    return {
      description: doc.description,
      ...(doc.headers === undefined ? {} : { headers: Record.map(doc.headers, headerJson) }),
      ...(content === undefined ? {} : { content }),
    };
  });
};

const requestBodyJson = (body: RequestBodyDoc): Json => ({
  ...(body.description === undefined ? {} : { description: body.description }),
  ...(body.required === true ? { required: true } : {}),
  content: Record.map(body.content, (schema) => ({ schema: jsonSchemaOf(schema) })),
});

/** The OpenAPI annotations of one operation. */
export const operation = (doc: OperationDoc): Context.Context<never> =>
  OpenApi.annotations({
    identifier: doc.operationId,
    summary: doc.summary,
    description: doc.description,
    transform: (generated: Json): Json => {
      const {
        parameters: _parameters,
        security: _security,
        requestBody: _body,
        ...rest
      } = generated;
      return {
        ...rest,
        ...(doc.parameters === undefined || doc.parameters.length === 0
          ? {}
          : { parameters: Arr.map(doc.parameters, parameterJson) }),
        ...(doc.requestBody === undefined ? {} : { requestBody: requestBodyJson(doc.requestBody) }),
        ...(doc.security === undefined ? {} : { security: [{ [doc.security]: [] }] }),
        responses: responsesJson(generated["responses"], doc.responses),
      };
    },
  });

type TagName =
  | "Scans"
  | "Rankings"
  | "MCP"
  | "Monitoring"
  | "Outcomes"
  | "Benchmarks"
  | "Methodology";

/** The descriptions of the tags of the contract. */
const tagDescriptions: Readonly<Record<TagName, string>> = {
  Scans: "Trigger scans and retrieve results",
  Rankings: "Browse measured stable-core coverage rankings",
  MCP: "Model Context Protocol server endpoint",
  Monitoring: "Manage verified readiness monitoring and regression notifications",
  Outcomes: "Manage private owner-uploaded aggregate outcome evidence without causal claims",
  Benchmarks: "Read immutable aggregate research snapshots for a fixed submitted-site cohort",
  Methodology: "Read the versioned methodology, the checkpoint definitions and the changelog",
};

/** The OpenAPI tag of a group. Two groups can share one tag. */
export const tag = (name: TagName): Context.Context<never> =>
  OpenApi.annotations({ title: name, description: tagDescriptions[name] });
