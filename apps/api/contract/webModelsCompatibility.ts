/**
 * Structural compatibility checker for the JSON Schema snapshot of internal
 * Worker wire models (`apps/api/contract/web-models.json`).
 *
 * Compares a baseline schema document against a candidate schema document and
 * reports breaking changes that would break rolling deploys between the API
 * Worker and the web Worker:
 * - removed model or removed property
 * - removed required field (or required field made optional)
 * - newly required field
 * - narrowed primitive type, enum, const, or constraint
 * - incompatible union branch
 */
import type { JsonSchema, JsonSchemaValue } from "@isagentready/report/json-schema";
import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

type BreakingChangeKind =
  | "removed-model"
  | "removed-property"
  | "removed-required-field"
  | "newly-required-field"
  | "narrowed-type"
  | "narrowed-enum"
  | "narrowed-constraint"
  | "incompatible-union-branch";

interface BreakingChange {
  readonly kind: BreakingChangeKind;
  readonly path: string;
  readonly detail: string;
}

const isList = (value: JsonSchemaValue | undefined): value is ReadonlyArray<JsonSchemaValue> =>
  Arr.isArray(value);

const isSchemaObject = (value: JsonSchemaValue | undefined): value is JsonSchema =>
  typeof value === "object" && value !== null && !isList(value);

const stringList = (value: JsonSchemaValue | undefined): ReadonlyArray<string> => {
  if (typeof value === "string") {
    return [value];
  }
  if (!isList(value)) {
    return [];
  }
  return Arr.filter(value, (item): item is string => typeof item === "string");
};

const schemaList = (value: JsonSchemaValue | undefined): ReadonlyArray<JsonSchema> =>
  isList(value) ? Arr.filter(value, isSchemaObject) : [];

const typeCovers = (allowed: ReadonlyArray<string>, required: string): boolean =>
  Arr.contains(allowed, required) || (required === "integer" && Arr.contains(allowed, "number"));

const valueType = (value: JsonSchemaValue): string => {
  if (value === null) {
    return "null";
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "number";
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return typeof value;
  }
  return isList(value) ? "array" : "object";
};

const schemaAcceptsValue = (schema: JsonSchema, value: JsonSchemaValue): boolean => {
  if ("const" in schema) {
    return Equal.equals(schema["const"], value);
  }
  if (isList(schema["enum"])) {
    return Arr.some(schema["enum"], (candidate) => Equal.equals(candidate, value));
  }
  const types = stringList(schema["type"]);
  return types.length === 0 || typeCovers(types, valueType(value));
};

const checkTypes = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseTypes = stringList(baseline["type"]);
  const nextTypes = stringList(current["type"]);
  if (baseTypes.length === 0) {
    return nextTypes.length > 0 && !("const" in baseline) && !isList(baseline["enum"])
      ? [
          {
            kind: "narrowed-type",
            path,
            detail: `narrowed untyped schema to type ${Arr.join(nextTypes, " | ")}`,
          },
        ]
      : [];
  }
  if (nextTypes.length === 0) {
    return [];
  }
  return Arr.flatMap(baseTypes, (required) =>
    typeCovers(nextTypes, required)
      ? []
      : [
          {
            kind: "narrowed-type" as const,
            path,
            detail: `type "${required}" is no longer accepted (now ${Arr.join(nextTypes, " | ")})`,
          },
        ],
  );
};

const encodeJson = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const formatValue = (value: JsonSchemaValue): string =>
  Result.getOrElse(encodeJson(value), () => "<unserializable>");

const checkEnumAndConst = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseConst = baseline["const"];
  if ("const" in baseline && baseConst !== undefined) {
    return schemaAcceptsValue(current, baseConst)
      ? []
      : [
          {
            kind: "narrowed-enum",
            path,
            detail: `const value ${formatValue(baseConst)} is no longer accepted`,
          },
        ];
  }
  if (isList(baseline["enum"])) {
    return Arr.flatMap(baseline["enum"], (entry) =>
      schemaAcceptsValue(current, entry)
        ? []
        : [
            {
              kind: "narrowed-enum" as const,
              path,
              detail: `enum value ${formatValue(entry)} is no longer accepted`,
            },
          ],
    );
  }
  if ("const" in current || isList(current["enum"])) {
    return [
      {
        kind: "narrowed-enum",
        path,
        detail: "unconstrained type narrowed to a fixed enum or const",
      },
    ];
  }
  return [];
};

const numberField = (schema: JsonSchema, key: string): number | undefined => {
  const value = schema[key];
  return typeof value === "number" ? value : undefined;
};

const checkUpperBound = (
  path: string,
  key: "maxLength" | "maximum",
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const base = numberField(baseline, key);
  const next = numberField(current, key);
  if (next === undefined) {
    return [];
  }
  if (base === undefined || next < base) {
    return [
      {
        kind: "narrowed-constraint",
        path,
        detail: `${key} tightened from ${base === undefined ? "unbounded" : String(base)} to ${String(next)}`,
      },
    ];
  }
  return [];
};

const checkLowerBound = (
  path: string,
  key: "minLength" | "minimum",
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const base = numberField(baseline, key);
  const next = numberField(current, key);
  if (next === undefined) {
    return [];
  }
  if (base === undefined || next > base) {
    return [
      {
        kind: "narrowed-constraint",
        path,
        detail: `${key} tightened from ${base === undefined ? "unbounded" : String(base)} to ${String(next)}`,
      },
    ];
  }
  return [];
};

const checkRequiredFields = (
  path: string,
  baseReq: ReadonlySet<string>,
  nextReq: ReadonlySet<string>,
): ReadonlyArray<BreakingChange> => [
  ...Arr.flatMap([...baseReq], (field) =>
    nextReq.has(field)
      ? []
      : [
          {
            kind: "removed-required-field" as const,
            path: `${path}.${field}`,
            detail: `required field "${field}" was removed or made optional`,
          },
        ],
  ),
  ...Arr.flatMap([...nextReq], (field) =>
    baseReq.has(field)
      ? []
      : [
          {
            kind: "newly-required-field" as const,
            path: `${path}.${field}`,
            detail: `field "${field}" became required`,
          },
        ],
  ),
];

const checkSingleProperty = (
  path: string,
  field: string,
  baseFieldSchema: JsonSchemaValue,
  nextFieldSchema: JsonSchemaValue | undefined,
  wasRequired: boolean,
): ReadonlyArray<BreakingChange> => {
  if (nextFieldSchema === undefined) {
    return wasRequired
      ? []
      : [
          {
            kind: "removed-property",
            path: `${path}.${field}`,
            detail: `optional property "${field}" was removed`,
          },
        ];
  }
  return isSchemaObject(baseFieldSchema) && isSchemaObject(nextFieldSchema)
    ? checkSchema(`${path}.${field}`, baseFieldSchema, nextFieldSchema)
    : [];
};

const checkProperties = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseProps = isSchemaObject(baseline["properties"]) ? baseline["properties"] : undefined;
  const nextProps = isSchemaObject(current["properties"]) ? current["properties"] : undefined;
  if (baseProps === undefined && nextProps === undefined) {
    return [];
  }
  const baseReq = new Set(stringList(baseline["required"]));
  const nextReq = new Set(stringList(current["required"]));
  const propertyChanges =
    baseProps === undefined
      ? []
      : Arr.flatMap(Rec.toEntries(baseProps), ([field, baseFieldSchema]) =>
          checkSingleProperty(path, field, baseFieldSchema, nextProps?.[field], baseReq.has(field)),
        );
  return [...checkRequiredFields(path, baseReq, nextReq), ...propertyChanges];
};

const checkAdditionalProperties = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseAdd = baseline["additionalProperties"];
  const nextAdd = current["additionalProperties"];
  if (baseAdd === undefined || baseAdd === false) {
    return [];
  }
  if (nextAdd === false) {
    return [
      {
        kind: "narrowed-type",
        path: `${path}.*`,
        detail: "additionalProperties changed from open to false",
      },
    ];
  }
  if (isSchemaObject(baseAdd) && isSchemaObject(nextAdd)) {
    return checkSchema(`${path}.*`, baseAdd, nextAdd);
  }
  if (baseAdd === true && isSchemaObject(nextAdd)) {
    return [
      {
        kind: "narrowed-type",
        path: `${path}.*`,
        detail: "additionalProperties narrowed from any value to a restricted schema",
      },
    ];
  }
  return [];
};

const discriminatorOf = (schema: JsonSchema): readonly [string, string] | undefined => {
  const props = isSchemaObject(schema["properties"]) ? schema["properties"] : undefined;
  if (props === undefined) {
    return undefined;
  }
  for (const key of ["_tag", "kind", "state"]) {
    const field = props[key];
    if (isSchemaObject(field) && typeof field["const"] === "string") {
      return [key, field["const"]];
    }
  }
  return undefined;
};

const checkUnion = (
  path: string,
  baseBranches: ReadonlyArray<JsonSchema>,
  nextBranches: ReadonlyArray<JsonSchema>,
): ReadonlyArray<BreakingChange> =>
  Arr.flatMap(baseBranches, (baseBranch, index) => {
    const tag = discriminatorOf(baseBranch);
    if (tag !== undefined) {
      const [key, value] = tag;
      const matched = Arr.findFirst(nextBranches, (candidate) => {
        const candidateTag = discriminatorOf(candidate);
        return candidateTag !== undefined && candidateTag[0] === key && candidateTag[1] === value;
      });
      if (matched._tag === "Some") {
        return checkSchema(`${path}[${key}=${value}]`, baseBranch, matched.value);
      }
      return [
        {
          kind: "incompatible-union-branch" as const,
          path: `${path}[${key}=${value}]`,
          detail: `union branch ${key}="${value}" was removed`,
        },
      ];
    }
    const compatible = Arr.some(
      nextBranches,
      (candidate) => checkSchema(path, baseBranch, candidate).length === 0,
    );
    return compatible
      ? []
      : [
          {
            kind: "incompatible-union-branch" as const,
            path: `${path}.anyOf[${String(index)}]`,
            detail: "union branch has no compatible branch in current schema",
          },
        ];
  });

/** Compares two JSON Schema nodes and returns every breaking change from `baseline` to `current`. */
export const checkSchema = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseUnion = schemaList(baseline["anyOf"]);
  const nextUnion = schemaList(current["anyOf"]);
  if (baseUnion.length > 0) {
    const targets = nextUnion.length > 0 ? nextUnion : [current];
    return checkUnion(path, baseUnion, targets);
  }
  if (nextUnion.length > 0) {
    const compatible = Arr.some(
      nextUnion,
      (candidate) => checkSchema(path, baseline, candidate).length === 0,
    );
    return compatible
      ? []
      : [
          {
            kind: "incompatible-union-branch",
            path,
            detail: "schema is no longer compatible with any branch of current anyOf",
          },
        ];
  }
  const baseItems = isSchemaObject(baseline["items"]) ? baseline["items"] : undefined;
  const nextItems = isSchemaObject(current["items"]) ? current["items"] : undefined;
  return [
    ...checkTypes(path, baseline, current),
    ...checkEnumAndConst(path, baseline, current),
    ...checkUpperBound(path, "maxLength", baseline, current),
    ...checkUpperBound(path, "maximum", baseline, current),
    ...checkLowerBound(path, "minLength", baseline, current),
    ...checkLowerBound(path, "minimum", baseline, current),
    ...checkProperties(path, baseline, current),
    ...checkAdditionalProperties(path, baseline, current),
    ...(baseItems !== undefined && nextItems !== undefined
      ? checkSchema(`${path}[]`, baseItems, nextItems)
      : []),
  ];
};

const defsOf = (document: JsonSchema): JsonSchema =>
  isSchemaObject(document["$defs"]) ? document["$defs"] : {};

/**
 * Compares two wire-model JSON Schema documents (`$defs`) and returns every
 * breaking change from `baseline` to `current`.
 */
export const breakingChanges = (
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseDefs = defsOf(baseline);
  const nextDefs = defsOf(current);
  return Arr.flatMap(Rec.toEntries(baseDefs), ([name, baseModel]) => {
    if (!isSchemaObject(baseModel)) {
      return [];
    }
    const nextModel = nextDefs[name];
    if (!isSchemaObject(nextModel)) {
      return [
        {
          kind: "removed-model" as const,
          path: name,
          detail: `wire model "${name}" was removed`,
        },
      ];
    }
    return checkSchema(name, baseModel, nextModel);
  });
};
