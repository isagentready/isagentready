/**
 * Bidirectional structural compatibility checker for the JSON Schema snapshot
 * of internal Worker wire models (`apps/api/contract/web-models.json`).
 *
 * Compares a baseline schema document against a candidate schema document in
 * both directions so rolling deploys between the API Worker and the web Worker
 * remain safe regardless of which Worker deploys first:
 * - Old API -> New web: fails on newly required fields, narrowed types,
 *   narrowed enums/consts, tightened constraints, removed union branches, or
 *   changed patterns.
 * - New API -> Old web: fails on removed models, removed required fields (or
 *   required fields made optional), widened types (e.g. String -> NullOr(String),
 *   Int -> Finite), widened enums/consts, loosened constraints, added union
 *   branches, or changed patterns.
 * - Safe in both directions: adding or removing an optional property, and
 *   adding a new top-level wire model.
 */
import type { JsonSchema, JsonSchemaValue } from "@isagentready/report/json-schema";
import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

type BreakingChangeKind =
  | "removed-model"
  | "removed-required-field"
  | "newly-required-field"
  | "narrowed-type"
  | "widened-type"
  | "narrowed-enum"
  | "widened-enum"
  | "narrowed-constraint"
  | "widened-constraint"
  | "changed-pattern"
  | "incompatible-union-branch"
  | "added-union-branch";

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

const encodeJson = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const formatValue = (value: JsonSchemaValue): string =>
  Result.getOrElse(encodeJson(value), () => "<unserializable>");

const checkTypesOneWay = (
  path: string,
  from: JsonSchema,
  to: JsonSchema,
  kind: "narrowed-type" | "widened-type",
): ReadonlyArray<BreakingChange> => {
  const fromTypes = stringList(from["type"]);
  const toTypes = stringList(to["type"]);
  if (fromTypes.length === 0) {
    return toTypes.length > 0 && !("const" in from) && !isList(from["enum"])
      ? [
          {
            kind,
            path,
            detail: `untyped schema changed to type ${Arr.join(toTypes, " | ")}`,
          },
        ]
      : [];
  }
  if (toTypes.length === 0) {
    return [];
  }
  return Arr.flatMap(fromTypes, (required) =>
    typeCovers(toTypes, required)
      ? []
      : [
          {
            kind,
            path,
            detail: `type "${required}" is not covered by ${Arr.join(toTypes, " | ")}`,
          },
        ],
  );
};

const checkTypes = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => [
  ...checkTypesOneWay(path, baseline, current, "narrowed-type"),
  ...checkTypesOneWay(path, current, baseline, "widened-type"),
];

const checkEnumOneWay = (
  path: string,
  from: JsonSchema,
  to: JsonSchema,
  kind: "narrowed-enum" | "widened-enum",
): ReadonlyArray<BreakingChange> => {
  const fromConst = from["const"];
  if ("const" in from && fromConst !== undefined) {
    return schemaAcceptsValue(to, fromConst)
      ? []
      : [
          {
            kind,
            path,
            detail: `const value ${formatValue(fromConst)} is not accepted`,
          },
        ];
  }
  if (isList(from["enum"])) {
    return Arr.flatMap(from["enum"], (entry) =>
      schemaAcceptsValue(to, entry)
        ? []
        : [
            {
              kind,
              path,
              detail: `enum value ${formatValue(entry)} is not accepted`,
            },
          ],
    );
  }
  if ("const" in to || isList(to["enum"])) {
    return [
      {
        kind,
        path,
        detail: "unconstrained type changed to a fixed enum or const",
      },
    ];
  }
  return [];
};

const checkEnumAndConst = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => [
  ...checkEnumOneWay(path, baseline, current, "narrowed-enum"),
  ...checkEnumOneWay(path, current, baseline, "widened-enum"),
];

const numberField = (schema: JsonSchema, key: string): number | undefined => {
  const value = schema[key];
  return typeof value === "number" ? value : undefined;
};

const formatBound = (value: number | undefined): string =>
  value === undefined ? "unbounded" : String(value);

const checkUpperBound = (
  path: string,
  key: "maxLength" | "maximum",
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const base = numberField(baseline, key);
  const next = numberField(current, key);
  if (base === next) {
    return [];
  }
  const tightened = next !== undefined && (base === undefined || next < base);
  return [
    {
      kind: tightened ? "narrowed-constraint" : "widened-constraint",
      path,
      detail: `${key} changed from ${formatBound(base)} to ${formatBound(next)}`,
    },
  ];
};

const checkLowerBound = (
  path: string,
  key: "minLength" | "minimum",
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const base = numberField(baseline, key);
  const next = numberField(current, key);
  if (base === next) {
    return [];
  }
  const tightened = next !== undefined && (base === undefined || next > base);
  return [
    {
      kind: tightened ? "narrowed-constraint" : "widened-constraint",
      path,
      detail: `${key} changed from ${formatBound(base)} to ${formatBound(next)}`,
    },
  ];
};

const checkPattern = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const base = typeof baseline["pattern"] === "string" ? baseline["pattern"] : undefined;
  const next = typeof current["pattern"] === "string" ? current["pattern"] : undefined;
  if (base === next) {
    return [];
  }
  return [
    {
      kind: "changed-pattern",
      path,
      detail: `pattern changed from ${base ?? "none"} to ${next ?? "none"}`,
    },
  ];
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
    baseProps === undefined || nextProps === undefined
      ? []
      : Arr.flatMap(Rec.toEntries(baseProps), ([field, baseFieldSchema]) => {
          const nextFieldSchema = nextProps[field];
          return isSchemaObject(baseFieldSchema) && isSchemaObject(nextFieldSchema)
            ? checkSchema(`${path}.${field}`, baseFieldSchema, nextFieldSchema)
            : [];
        });
  return [...checkRequiredFields(path, baseReq, nextReq), ...propertyChanges];
};

const additionalPropertiesRank = (value: JsonSchemaValue | undefined): number =>
  value === false ? 0 : isSchemaObject(value) ? 1 : 2;

const checkAdditionalProperties = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseAdd = baseline["additionalProperties"];
  const nextAdd = current["additionalProperties"];
  if (Equal.equals(baseAdd, nextAdd)) {
    return [];
  }
  if (isSchemaObject(baseAdd) && isSchemaObject(nextAdd)) {
    return checkSchema(`${path}.*`, baseAdd, nextAdd);
  }
  const baseRank = additionalPropertiesRank(baseAdd);
  const nextRank = additionalPropertiesRank(nextAdd);
  return baseRank === nextRank
    ? []
    : [
        {
          kind: nextRank < baseRank ? "narrowed-type" : "widened-type",
          path: `${path}.*`,
          detail:
            nextRank < baseRank
              ? "additionalProperties was narrowed"
              : "additionalProperties was widened",
        },
      ];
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

const findByDiscriminator = (
  branches: ReadonlyArray<JsonSchema>,
  key: string,
  value: string,
): JsonSchema | undefined => {
  const matched = Arr.findFirst(branches, (candidate) => {
    const tag = discriminatorOf(candidate);
    return tag !== undefined && tag[0] === key && tag[1] === value;
  });
  return matched._tag === "Some" ? matched.value : undefined;
};

const checkBaseBranches = (
  path: string,
  baseBranches: ReadonlyArray<JsonSchema>,
  nextBranches: ReadonlyArray<JsonSchema>,
): ReadonlyArray<BreakingChange> =>
  Arr.flatMap(baseBranches, (baseBranch, index) => {
    const tag = discriminatorOf(baseBranch);
    if (tag !== undefined) {
      const [key, value] = tag;
      const matched = findByDiscriminator(nextBranches, key, value);
      return matched !== undefined
        ? checkSchema(`${path}[${key}=${value}]`, baseBranch, matched)
        : [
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

const checkAddedBranches = (
  path: string,
  baseBranches: ReadonlyArray<JsonSchema>,
  nextBranches: ReadonlyArray<JsonSchema>,
): ReadonlyArray<BreakingChange> =>
  Arr.flatMap(nextBranches, (nextBranch, index) => {
    const tag = discriminatorOf(nextBranch);
    if (tag !== undefined) {
      const [key, value] = tag;
      return findByDiscriminator(baseBranches, key, value) !== undefined
        ? []
        : [
            {
              kind: "added-union-branch" as const,
              path: `${path}[${key}=${value}]`,
              detail: `union branch ${key}="${value}" was added`,
            },
          ];
    }
    const compatible = Arr.some(
      baseBranches,
      (candidate) => checkSchema(path, candidate, nextBranch).length === 0,
    );
    return compatible
      ? []
      : [
          {
            kind: "added-union-branch" as const,
            path: `${path}.anyOf[${String(index)}]`,
            detail: "new union branch has no compatible branch in baseline schema",
          },
        ];
  });

/** Compares two JSON Schema nodes in both directions and returns every breaking change. */
export const checkSchema = (
  path: string,
  baseline: JsonSchema,
  current: JsonSchema,
): ReadonlyArray<BreakingChange> => {
  const baseUnion = schemaList(baseline["anyOf"]);
  const nextUnion = schemaList(current["anyOf"]);
  if (baseUnion.length > 0 || nextUnion.length > 0) {
    const left = baseUnion.length > 0 ? baseUnion : [baseline];
    const right = nextUnion.length > 0 ? nextUnion : [current];
    return [...checkBaseBranches(path, left, right), ...checkAddedBranches(path, left, right)];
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
    ...checkPattern(path, baseline, current),
    ...checkProperties(path, baseline, current),
    ...checkAdditionalProperties(path, baseline, current),
    ...(baseItems !== undefined && nextItems !== undefined
      ? checkSchema(`${path}[]`, baseItems, nextItems)
      : []),
  ];
};

const defsOf = (document: JsonSchema): JsonSchema =>
  isSchemaObject(document["$defs"]) ? document["$defs"] : {};

/** One accepted wire-model breaking change in `web-model-differences.json`. */
export const AcceptedWebModelDifference = Schema.Struct({
  change: Schema.String.check(Schema.isMinLength(1)),
  reason: Schema.String.check(Schema.isMinLength(1)),
});
type AcceptedWebModelDifference = typeof AcceptedWebModelDifference.Type;

const changeKey = (change: BreakingChange): string =>
  `${change.kind} at ${change.path}: ${change.detail}`;

/**
 * Compares detected breaking changes against accepted entries in
 * `web-model-differences.json`, returning unlisted changes and stale entries.
 * An entry already present in the base commit's `web-model-differences.json`
 * is not treated as stale after its PR merges.
 */
export const compareBreakingChanges = (
  found: ReadonlyArray<BreakingChange>,
  accepted: ReadonlyArray<AcceptedWebModelDifference>,
  baseAccepted: ReadonlyArray<AcceptedWebModelDifference> = [],
): { readonly unexpected: ReadonlyArray<string>; readonly stale: ReadonlyArray<string> } => {
  const foundKeys = new Set(Arr.map(found, changeKey));
  const acceptedKeys = new Set(Arr.map(accepted, (entry) => entry.change));
  const baseAcceptedKeys = new Set(Arr.map(baseAccepted, (entry) => entry.change));
  return {
    unexpected: Arr.filter([...foundKeys], (entry) => !acceptedKeys.has(entry)),
    stale: Arr.filter(
      [...acceptedKeys],
      (entry) => !foundKeys.has(entry) && !baseAcceptedKeys.has(entry),
    ),
  };
};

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
