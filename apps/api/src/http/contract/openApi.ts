/**
 * The OpenAPI document of the API, built from the `HttpApi` definition.
 *
 * Effect writes OpenAPI 3.1. The published contract (`/openapi.json`) is
 * OpenAPI 3.0.3, which its consumers read today. `toOpenApi30` converts the
 * 3.1 document: a `null` branch becomes `nullable` and gives `null` in the
 * `enum`, `examples` becomes `example`, and the `x-` annotations of
 * `jsonSchema.ts` become the keywords that they stand for.
 */
import * as Arr from "effect/Array";
import type * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { includeAnnotationKey } from "./annotationKeys.ts";
import {
  ADDITIONAL_PROPERTIES,
  ONE_OF,
  OPEN_OBJECT,
  RAW_JSON_SCHEMA,
  RAW_JSON_SCHEMA_LAZY,
  REF_TYPE,
  resolveLazyJsonSchema,
  UNTYPED,
} from "./jsonSchema.ts";
import { encodeJson } from "../frame/json.ts";

type Json = Record<string, unknown>;

const isNullSchema = (value: unknown): boolean =>
  Predicate.isObject(value) && value["type"] === "null" && Record.size(value) === 1;

const unionKey = (node: Json): "anyOf" | "oneOf" | undefined => {
  if (Arr.isArray(node["anyOf"])) {
    return "anyOf";
  }
  return Arr.isArray(node["oneOf"]) ? "oneOf" : undefined;
};

/**
 * Adds `null` to an `enum`. OpenAPI 3.0.3 refuses a `null` value that the
 * `enum` does not list, also when the schema is `nullable`.
 */
const listNull = (node: Json): Json => {
  const values = node["enum"];
  return Arr.isArray(values) && !Arr.contains(values, null)
    ? { ...node, enum: Arr.append(values, null) }
    : node;
};

/** Whether the `type` and the `enum` of a 3.1 schema permit `null`. An absent keyword does. */
const permitsNull = (node: Json): boolean => {
  const { type, enum: values } = node;
  const typePermits =
    type === undefined || type === "null" || (Arr.isArray(type) && Arr.contains(type, "null"));
  return typePermits && (!Arr.isArray(values) || Arr.contains(values, null));
};

/** Moves the only branch besides `null` into the schema that holds the union. */
const mergeBranch = (branch: unknown, outer: Json): Json => {
  if (!Predicate.isObject(branch)) {
    return outer;
  }
  return "$ref" in branch ? { ...outer, allOf: [branch] } : { ...branch, ...outer };
};

/**
 * `anyOf: [X, {type: "null"}]` to X with `nullable: true`, and `null` in the
 * `enum` of X. The keywords next to `anyOf` also apply: when they exclude
 * `null`, the result is not nullable.
 */
const liftNullable = (node: Json): Json => {
  const key = unionKey(node);
  const members = key === undefined ? [] : node[key];
  if (key === undefined || !Arr.isArray(members) || !Arr.some(members, isNullSchema)) {
    return node;
  }
  const rest = Arr.filter(members, (member) => !isNullSchema(member));
  const { [key]: _members, ...outer } = node;
  const merged = rest.length === 1 ? mergeBranch(rest[0], outer) : { ...outer, [key]: rest };
  if (permitsNull(outer)) {
    return listNull({ ...merged, nullable: true });
  }
  const { nullable: _nullable, ...notNullable } = merged;
  return notNullable;
};

/** `type: ["string", "null"]` to `type: "string"`, with `nullable: true` when `null` is permitted. */
const liftTypeArray = (node: Json): Json => {
  const type = node["type"];
  if (!Arr.isArray(type)) {
    return node;
  }
  const rest = Arr.filter(type, (entry) => entry !== "null");
  return {
    ...node,
    type: rest.length === 1 ? rest[0] : rest,
    ...(permitsNull(node) ? { nullable: true } : {}),
  };
};

const applyMarkers = (node: Json): Json => {
  const {
    [OPEN_OBJECT]: open,
    [ADDITIONAL_PROPERTIES]: additional,
    [ONE_OF]: oneOf,
    ...rest
  } = node;
  let out: Json = rest;
  if (open === true) {
    const { additionalProperties: _closed, propertyNames: _names, ...keep } = out;
    out = keep;
  }
  if (additional === true) {
    const { propertyNames: _names, ...keep } = out;
    out = { ...keep, additionalProperties: true };
  }
  if (oneOf === true && Arr.isArray(out["anyOf"])) {
    const { anyOf, ...keep } = out;
    out = { ...keep, oneOf: anyOf };
  }
  return out;
};

/**
 * `Schema.Int` states the bounds of a safe integer. The contract leaves an
 * integer without a bound open, so the bounds go.
 */
const dropSafeIntegerBounds = (node: Json): Json => {
  const { minimum, maximum, ...rest } = node;
  return {
    ...rest,
    ...(minimum === undefined || minimum === Number.MIN_SAFE_INTEGER ? {} : { minimum }),
    ...(maximum === undefined || maximum === Number.MAX_SAFE_INTEGER ? {} : { maximum }),
  };
};

/** A literal union of integers is an integer enum in the contract. */
const integerEnum = (node: Json): Json => {
  const values = node["enum"];
  return node["type"] === "number" &&
    Arr.isArray(values) &&
    Arr.every(values, (value) => Number.isInteger(value))
    ? { ...node, type: "integer" }
    : node;
};

/** `const: v` to `enum: [v]`. Effect writes the `type` next to it. */
const constToEnum = (node: Json): Json => {
  const { const: constant, ...rest } = node;
  return constant === undefined ? node : { ...rest, enum: [constant] };
};

/**
 * Merges an `allOf` member that only adds keywords (no `$ref`, no key that
 * the parent has) into the parent. Effect writes such a member when a check
 * carries an annotation.
 */
const flattenAllOf = (node: Json): Json => {
  const members = node["allOf"];
  if (!Arr.isArray(members)) {
    return node;
  }
  const { allOf: _allOf, ...parent } = node;
  const kept: Array<unknown> = [];
  let out: Json = parent;
  for (const member of members) {
    if (
      Predicate.isObject(member) &&
      !("$ref" in member) &&
      Arr.every(Record.keys(member), (key) => !(key in out))
    ) {
      out = { ...out, ...member };
    } else {
      kept.push(member);
    }
  }
  return kept.length === 0 ? out : { ...out, allOf: kept };
};

/**
 * A RegExp source escapes a slash (`^\/`). JSON Schema does not need the
 * escape, and the contract writes the pattern without it.
 */
const unescapeSlash = (node: Json): Json => {
  const pattern = node["pattern"];
  return Predicate.isString(pattern)
    ? { ...node, pattern: Str.replaceAll(pattern, "\\/", "/") }
    : node;
};

const convertKeywords = (node: Json): Json => {
  const { examples, ...rest } = unescapeSlash(node);
  const [example] = Arr.isArray(examples) ? examples : [];
  return integerEnum(
    dropSafeIntegerBounds(
      constToEnum(
        flattenAllOf({
          ...rest,
          ...(Arr.isArray(examples) && examples.length > 0 ? { example } : {}),
        }),
      ),
    ),
  );
};

/** Converts one JSON Schema of OpenAPI 3.1 to OpenAPI 3.0. */
export const toSchema30 = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, toSchema30);
  }
  if (!Predicate.isObject(value)) {
    return value;
  }
  const raw = value[RAW_JSON_SCHEMA];
  if (raw !== undefined) {
    return Predicate.isFunction(raw) ? raw() : raw;
  }
  const lazyId = value[RAW_JSON_SCHEMA_LAZY];
  if (Predicate.isNumber(lazyId)) {
    const resolved = resolveLazyJsonSchema(lazyId);
    if (resolved !== undefined) {
      return resolved;
    }
  }
  const { [RAW_JSON_SCHEMA_LAZY]: _lazy, [UNTYPED]: untyped, [REF_TYPE]: refType, ...node } = value;
  const converted = liftTypeArray(
    liftNullable(convertKeywords(applyMarkers(Record.map(node, toSchema30)))),
  );
  if (untyped === true) {
    const { type: _type, ...rest } = converted;
    return rest;
  }
  return Predicate.isString(refType) ? { type: refType, ...converted } : converted;
};

/** The canonical case of the response headers of the contract. */
const headerNames: Readonly<Record<string, string>> = {
  "retry-after": "Retry-After",
};

/** Converts each `schema` inside parameters, request bodies and responses. */
const convertContainer = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, convertContainer);
  }
  if (!Predicate.isObject(value)) {
    return value;
  }
  return Record.map(value, (entry, key) => {
    if (key === "schema") {
      return toSchema30(entry);
    }
    if (key === "headers" && Predicate.isObject(entry)) {
      return Record.mapKeys(
        Record.map(entry, convertContainer),
        (name) => headerNames[name] ?? name,
      );
    }
    return convertContainer(entry);
  });
};

const isEmptyList = (value: unknown): boolean => Arr.isArray(value) && value.length === 0;

const convertOperation = (operation: Json): Json =>
  Record.map(
    Record.filter(
      operation,
      (value, key) => !((key === "parameters" || key === "security") && isEmptyList(value)),
    ),
    (value, key) =>
      key === "responses" || key === "parameters" || key === "requestBody"
        ? convertContainer(value)
        : value,
  );

const uniqueTags = (tags: ReadonlyArray<OpenApi.OpenAPISpecTag>): Array<OpenApi.OpenAPISpecTag> =>
  Arr.dedupeWith(tags, (left, right) => left.name === right.name);

/**
 * A parameter that each operation of a path states the same way moves to
 * the path item, as the contract writes `site_id` of
 * `/api/v1/monitoring/sites/{site_id}`. Only a path with two or more
 * operations has a shared parameter.
 */
export const hoistSharedParameters = (item: Json): Json => {
  const operations = Record.filter(
    item,
    (value, key) => key !== "parameters" && Predicate.isObject(value),
  );
  const lists = Arr.map(Record.values(operations), (operation) =>
    Predicate.isObject(operation) && Arr.isArray(operation["parameters"])
      ? operation["parameters"]
      : [],
  );
  const [first = [], ...others] = lists;
  if (lists.length < 2) {
    return item;
  }
  const keyOf = (parameter: unknown): string => Option.getOrElse(encodeJson(parameter), () => "");
  const shared = Arr.filter(first, (parameter) =>
    Arr.every(others, (list) => Arr.some(list, (other) => keyOf(other) === keyOf(parameter))),
  );
  if (shared.length === 0) {
    return item;
  }
  const sharedKeys = new Set(Arr.map(shared, keyOf));
  return {
    parameters: shared,
    ...Record.map(item, (value, key) => {
      if (key === "parameters" || !Predicate.isObject(value) || !Arr.isArray(value["parameters"])) {
        return value;
      }
      const { parameters, ...rest } = value;
      const kept = Arr.filter(parameters, (parameter) => !sharedKeys.has(keyOf(parameter)));
      return kept.length === 0 ? rest : { ...rest, parameters: kept };
    }),
  };
};

/** Converts a document of `OpenApi.fromApi` to OpenAPI 3.0.3. */
export const toOpenApi30 = (spec: OpenApi.OpenAPISpec): Json => {
  const paths = Record.map(spec.paths, (item: unknown) =>
    Predicate.isObject(item)
      ? hoistSharedParameters(
          Record.map(item, (operation) =>
            Predicate.isObject(operation) ? convertOperation(operation) : operation,
          ),
        )
      : item,
  );
  const { security: _security, tags, components, ...rest } = spec;
  return {
    ...rest,
    openapi: "3.0.3",
    paths,
    components: { ...components, schemas: Record.map(components.schemas, toSchema30) },
    tags: uniqueTags(tags),
  };
};

/** The options of the conversion: the `x-` annotations pass into the schemas. */
export const fromApiOptions: OpenApi.FromApiOptions = { includeAnnotationKey };
