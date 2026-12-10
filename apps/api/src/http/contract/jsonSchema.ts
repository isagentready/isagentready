/**
 * Schema helpers for the parts of the API contract that an Effect schema
 * does not state by itself. Each helper sets an `x-` annotation. The
 * OpenAPI conversion in `openApi.ts` reads the annotation and removes it.
 */
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** An object that may hold properties that the schema does not list. */
export const OPEN_OBJECT = "x-open-object";
/** An object that states `additionalProperties: true`. */
export const ADDITIONAL_PROPERTIES = "x-additional-properties";
/** A union that the contract states as `oneOf`, not `anyOf`. */
export const ONE_OF = "x-one-of";
/** A literal that the contract states without a `type`. */
export const UNTYPED = "x-untyped";
/** The `type` that the contract states next to a nullable reference. */
export const REF_TYPE = "x-ref-type";
/** A JSON Schema that replaces the converted schema as it is. */
export const RAW_JSON_SCHEMA = "x-json-schema";
/** The registry key of a lazy raw JSON Schema provider. */
export const RAW_JSON_SCHEMA_LAZY = "x-json-schema-lazy";

type RawJsonSchema = Readonly<Record<string, unknown>>;
type RawJsonSchemaInput = RawJsonSchema | (() => RawJsonSchema);

const lazyJsonSchemas = new Map<number, () => RawJsonSchema>();
let nextLazyJsonSchemaId = 0;

/** Resolves a lazy raw JSON Schema registered with `rawJsonSchema`. */
export const resolveLazyJsonSchema = (id: number): RawJsonSchema | undefined =>
  lazyJsonSchemas.get(id)?.();

/**
 * Marks a struct as open: the contract permits more properties. The
 * decoder ignores unknown properties in each case, so only the document
 * changes.
 */
export const open = <S extends Schema.Top>(schema: S, explicit = false): S["Rebuild"] =>
  schema.annotate({ [explicit ? ADDITIONAL_PROPERTIES : OPEN_OBJECT]: true });

/** An object without a fixed shape. */
export const OpenObject = Schema.Record(Schema.String, Schema.Unknown).annotate({
  [OPEN_OBJECT]: true,
});

/**
 * A value that the contract describes with JSON Schema keywords that an
 * Effect schema cannot state (for example `oneOf` branches that refine the
 * properties of one object). The value is not checked when it is encoded.
 * Use it only for request bodies, which the handlers validate themselves.
 *
 * Pass a provider function to defer building schemas until `/openapi.json`
 * is rendered.
 */
export const rawJsonSchema = (jsonSchema: RawJsonSchemaInput): typeof Schema.Json => {
  if (!Predicate.isFunction(jsonSchema)) {
    return Schema.Json.annotate({ [RAW_JSON_SCHEMA]: jsonSchema });
  }
  const id = nextLazyJsonSchemaId;
  nextLazyJsonSchemaId += 1;
  lazyJsonSchemas.set(id, jsonSchema);
  return Schema.Json.annotate({ [RAW_JSON_SCHEMA_LAZY]: id });
};
