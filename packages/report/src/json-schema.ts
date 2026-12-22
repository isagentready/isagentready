/**
 * Builds the published JSON Schema (draft 2020-12) of the report contract
 * from the `Schema` definitions in `schema.ts`, and converts it to the
 * OpenAPI 3.0 form of the contract `apps/api/contract/openapi.json`.
 *
 * Elixir writes the JSON Schema by hand (`PublicReport.output_schema_v3/0`
 * and `PublicReport.ContractSchema`). Here one definition gives the type, the
 * decoder and the published schema. The generic generator of Effect
 * (`Schema.toJsonSchemaDocument`) gives another form: open objects, `anyOf`
 * for a nullable value and no `pattern`. The contract keeps the Elixir form,
 * so this module walks the schema tree itself:
 *
 * - A struct is a closed object (`additionalProperties: false`) with its
 *   required keys in field order.
 * - A record of strings to unknown values is an open object
 *   (`additionalProperties: true`). A record to another schema gives that
 *   schema as `additionalProperties`.
 * - `Schema.Literal` gives `const`. `Schema.Literals` gives `type` and `enum`.
 * - `Schema.NullOr` adds `"null"` to `type` and `null` to `enum`.
 * - The checks give `minimum`, `maximum`, `minLength`, `maxLength`,
 *   `pattern` and `uniqueItems`. `Schema.Int` gives `integer`.
 * - The annotations `description` and `format` go into the output. The
 *   annotation `jsonConstType` adds `type` next to `const`, and
 *   `jsonBareObject` publishes an open object as `{"type": "object"}`.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";

export type JsonSchema = { readonly [key: string]: JsonSchemaValue };
export type JsonSchemaValue =
  | string
  | number
  | boolean
  | null
  | JsonSchema
  | ReadonlyArray<JsonSchemaValue>;

const isList = (value: JsonSchemaValue | undefined): value is ReadonlyArray<JsonSchemaValue> =>
  Arr.isArray(value);

const isJsonSchema = (value: JsonSchemaValue | undefined): value is JsonSchema =>
  typeof value === "object" && value !== null && !isList(value);

type Payload = (key: string) => JsonSchemaValue;

/** The JSON Schema keywords of each check, by the representation id of the check. */
const checkRules: Readonly<Record<string, (read: Payload) => JsonSchema>> = {
  "effect/schema/isBetween": (read) => ({ minimum: read("minimum"), maximum: read("maximum") }),
  "effect/schema/isGreaterThanOrEqualTo": (read) => ({ minimum: read("minimum") }),
  "effect/schema/isLessThanOrEqualTo": (read) => ({ maximum: read("maximum") }),
  "effect/schema/isMinLength": (read) => ({ minLength: read("minLength") }),
  "effect/schema/isMaxLength": (read) => ({ maxLength: read("maxLength") }),
  // `RegExp.prototype.source` writes `/` as `\/`. Both mean `/` in a JSON Schema pattern.
  "effect/schema/isPattern": (read) => {
    const source = read("source");
    return { pattern: typeof source === "string" ? Str.replaceAll("\\/", "/")(source) : source };
  },
  "effect/schema/isUnique": () => ({ uniqueItems: true }),
};

const payloadReader =
  (payload: unknown): Payload =>
  (key) => {
    const value: unknown =
      typeof payload === "object" && payload !== null ? Reflect.get(payload, key) : undefined;
    return typeof value === "number" || typeof value === "string" ? value : null;
  };

const representationOf = (
  check: AST.Check<unknown>,
): { readonly id: unknown; readonly payload: unknown } => {
  const representation: unknown = check.annotations?.["representation"];
  return typeof representation === "object" && representation !== null
    ? { id: Reflect.get(representation, "id"), payload: Reflect.get(representation, "payload") }
    : { id: undefined, payload: undefined };
};

const checkKeywords = (checks: AST.Checks | undefined): JsonSchema => {
  let out: JsonSchema = {};
  for (const check of checks ?? []) {
    const { id, payload } = representationOf(check);
    const rule = typeof id === "string" ? checkRules[id] : undefined;
    if (rule !== undefined) {
      out = { ...out, ...rule(payloadReader(payload)) };
    }
  }
  return out;
};

const isInteger = (ast: AST.AST): boolean =>
  Arr.some(
    ast.checks ?? [],
    (check) =>
      Reflect.get(check.annotations?.["representation"] ?? {}, "id") === "effect/schema/isInt",
  );

const annotationKeywords = (ast: AST.AST): JsonSchema => {
  const out: Record<string, JsonSchemaValue> = {};
  const description = ast.annotations?.["description"];
  const format = ast.annotations?.["format"];
  if (typeof description === "string") {
    out["description"] = description;
  }
  if (typeof format === "string") {
    out["format"] = format;
  }
  return out;
};

const literalType = (value: unknown): string =>
  typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string";

const literalValue = (value: unknown): JsonSchemaValue =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? value
    : null;

/**
 * `X | null`: adds `"null"` to the type and `null` to the enum of `X`. The
 * `null` of the enum takes the place that it has in the union, as the
 * Elixir lists do (`[nil | values]` or `values ++ [nil]`).
 */
const nullable = (schema: JsonSchema, nullFirst = false): JsonSchema => {
  const type = schema["type"];
  const withType: Record<string, JsonSchemaValue> = { ...schema };
  if (typeof type === "string") {
    withType["type"] = [type, "null"];
  }
  const values = schema["enum"];
  if (isList(values)) {
    withType["enum"] = nullFirst ? Arr.prepend(values, null) : Arr.append(values, null);
  }
  return withType;
};

const isNullAst = (ast: AST.AST): boolean => ast._tag === "Null";

const literalNode = (ast: AST.Literal, annotations: JsonSchema): JsonSchema => {
  const withType =
    ast.annotations?.["jsonConstType"] === true ? { type: literalType(ast.literal) } : {};
  return { const: literalValue(ast.literal), ...withType, ...annotations };
};

const arrayNode = (ast: AST.Arrays, annotations: JsonSchema): JsonSchema => {
  const item = ast.rest[0];
  return {
    type: "array",
    ...(item === undefined ? {} : { items: walk(item) }),
    ...checkKeywords(ast.checks),
    ...annotations,
  };
};

const recordNode = (ast: AST.Objects, annotations: JsonSchema): JsonSchema => {
  const value = ast.indexSignatures[0]?.type;
  const additional =
    value === undefined || value._tag === "Unknown" || value._tag === "Any" ? true : walk(value);
  return { type: "object", additionalProperties: additional, ...annotations };
};

const objectNode = (ast: AST.Objects, annotations: JsonSchema): JsonSchema => {
  if (ast.annotations?.["jsonBareObject"] === true) {
    return { type: "object", ...annotations };
  }
  if (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 1) {
    return recordNode(ast, annotations);
  }
  const properties: Record<string, JsonSchemaValue> = {};
  const required: Array<string> = [];
  for (const property of ast.propertySignatures) {
    const name = String(property.name);
    properties[name] = walk(property.type);
    if (property.type.context?.isOptional !== true) {
      required.push(name);
    }
  }
  return { type: "object", additionalProperties: false, required, properties, ...annotations };
};

/** A union of literals: `type` and `enum`, with `null` when the union holds `null`. */
const enumNode = (
  literals: ReadonlyArray<AST.AST>,
  hasNull: boolean,
  nullFirst: boolean,
): JsonSchema => {
  const values = Arr.map(literals, (member) =>
    member._tag === "Literal" ? literalValue(member.literal) : null,
  );
  const types = Arr.dedupe(
    Arr.map(literals, (member) =>
      member._tag === "Literal" ? literalType(member.literal) : "string",
    ),
  );
  const base: JsonSchema = {
    type: types.length === 1 ? (types[0] ?? "string") : types,
    enum: values,
  };
  return hasNull ? nullable(base, nullFirst) : base;
};

const unionNode = (ast: AST.Union, annotations: JsonSchema): JsonSchema => {
  const withoutNull = Arr.filter(ast.types, (member) => !isNullAst(member));
  const hasNull = withoutNull.length < ast.types.length;
  const first = ast.types[0];
  const nullFirst = first !== undefined && isNullAst(first);
  if (withoutNull.length > 0 && Arr.every(withoutNull, (member) => member._tag === "Literal")) {
    return { ...enumNode(withoutNull, hasNull, nullFirst), ...annotations };
  }
  const single = withoutNull[0];
  return withoutNull.length === 1 && single !== undefined && hasNull
    ? { ...nullable(walk(single), nullFirst), ...annotations }
    : { anyOf: Arr.map(ast.types, walk), ...annotations };
};

const scalarNode = (ast: AST.AST, annotations: JsonSchema): JsonSchema => {
  switch (ast._tag) {
    case "String":
      return { type: "string", ...checkKeywords(ast.checks), ...annotations };
    case "Number":
      return {
        type: isInteger(ast) ? "integer" : "number",
        ...checkKeywords(ast.checks),
        ...annotations,
      };
    case "Boolean":
      return { type: "boolean", ...annotations };
    case "Null":
      return { type: "null", ...annotations };
    default:
      return { ...annotations };
  }
};

const walk = (ast: AST.AST): JsonSchema => {
  const annotations = annotationKeywords(ast);
  switch (ast._tag) {
    case "Literal":
      return literalNode(ast, annotations);
    case "Arrays":
      return arrayNode(ast, annotations);
    case "Objects":
      return objectNode(ast, annotations);
    case "Union":
      return unionNode(ast, annotations);
    case "Suspend":
      return walk(ast.thunk());
    default:
      return scalarNode(ast, annotations);
  }
};

/** The JSON Schema (draft 2020-12 subset) of a schema, without `$schema`. */
export const jsonSchemaOf = (schema: Schema.Top): JsonSchema => walk(schema.ast);

/** The JSON Schema with the `$schema` keyword, as `output_schema_v3/0` publishes it. */
export const jsonSchemaDocument = (schema: Schema.Top): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...jsonSchemaOf(schema),
});

/**
 * `OpenApiContract.to_openapi/1`: converts the JSON Schema subset to OpenAPI
 * 3.0. A non-null `const` becomes a one-value `enum`. A type list with one
 * type besides `"null"` becomes that type with `nullable`. `null` stays in its
 * `enum`: OpenAPI 3.0.3 refuses a `null` value that the `enum` does not list,
 * also when the schema is `nullable`. Elixir removed it. `null` goes last,
 * because a client generator takes the first value as the example. An `enum`
 * without `null` excludes `null`, so that schema is not `nullable`. The
 * `$schema` keyword stays; the caller removes it.
 */
export const toOpenApi = (value: JsonSchemaValue): JsonSchemaValue => {
  if (isList(value)) {
    return Arr.map(value, toOpenApi);
  }
  if (!isJsonSchema(value)) {
    return value;
  }
  const converted: Record<string, JsonSchemaValue> = Rec.map(value, toOpenApi);
  const constant = converted["const"];
  if (constant !== undefined && constant !== null) {
    delete converted["const"];
    converted["enum"] = [constant];
  }
  const type = converted["type"];
  if (!isList(type)) {
    return converted;
  }
  const nonNull = Arr.filter(type, (item) => item !== "null");
  const single = nonNull[0];
  if (nonNull.length !== 1 || single === undefined) {
    return converted;
  }
  converted["type"] = single;
  const values = converted["enum"];
  const enumHasNull = isList(values) && Arr.contains(values, null);
  converted["nullable"] = Arr.contains(type, "null") && (!isList(values) || enumHasNull);
  if (enumHasNull) {
    const nonNullValues = Arr.filter(values, (item) => item !== null);
    converted["enum"] = Arr.append(nonNullValues, null);
  }
  return converted;
};

/**
 * Makes `null` valid where the schema allows it. In OpenAPI 3.0, a nullable
 * enum must list `null`, and there is no type `null`. `toOpenApi` keeps the
 * form of the Elixir contract, which the site reports have.
 */
export const withNulls = (value: JsonSchemaValue): JsonSchemaValue => {
  if (isList(value)) {
    return Arr.map(value, withNulls);
  }
  if (!isJsonSchema(value)) {
    return value;
  }
  const { enum: values, ...schema } = Rec.map(value, withNulls);
  if (schema["type"] === "null") {
    return { ...schema, type: "integer", nullable: true, enum: [null] };
  }
  return values === undefined
    ? schema
    : {
        ...schema,
        enum: schema["nullable"] === true && isList(values) ? [...values, null] : values,
      };
};
