/**
 * Validates the arguments of an MCP tool call against the JSON Schema
 * subset of the tool definitions. Port of `IsagentreadyWeb.McpInputValidator`.
 *
 * One known difference: JSON has one number type, so the Worker reads `1.0`
 * as the integer 1. Phoenix decodes it as a float and refuses it for an
 * `integer` schema.
 */
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";

/** One validation error, with the keys in the order that Phoenix encodes them. */
interface ValidationError {
  readonly code: string;
  readonly message: string;
  readonly path: string;
}

type Schema = Readonly<Record<string, unknown>>;

const isSchema = (value: unknown): value is Schema =>
  Predicate.isObject(value) && !Arr.isArray(value);

const isFields = isSchema;

const error = (code: string, path: string, message: string): ValidationError => ({
  code,
  message,
  path: path === "" ? "/" : path,
});

/** `child_path/2`: a JSON Pointer segment. */
const childPath = (path: string, key: string): string =>
  `${path}/${Str.replaceAll(Str.replaceAll(key, "~", "~0"), "/", "~1")}`;

const HYPHENATED_UUID =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/u;

/** `Ecto.UUID.cast/1` succeeds: 36 characters with hyphens, or any 16-byte value. */
export const isUuid = (value: string): boolean =>
  HYPHENATED_UUID.test(value) || new TextEncoder().encode(value).length === 16;

/**
 * The value of `Ecto.UUID.cast/1`: a hyphenated id in lower case, the hex
 * form of a 16-byte value, or `undefined`.
 */
export const castUuid = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  if (HYPHENATED_UUID.test(value)) {
    return Str.toLowerCase(value);
  }
  const bytes = new TextEncoder().encode(value);
  if (bytes.length !== 16) {
    return undefined;
  }
  const hex = Arr.join(
    Arr.map(Arr.fromIterable(bytes), (byte) => Str.padStart(2, "0")(byte.toString(16))),
    "",
  );
  return `${Str.slice(0, 8)(hex)}-${Str.slice(8, 12)(hex)}-${Str.slice(12, 16)(hex)}-${Str.slice(16, 20)(hex)}-${Str.slice(20)(hex)}`;
};

const DATE_TIME =
  /^(-?\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})$/u;

const daysIn = (year: number, month: number): number => {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
};

const inRange = (value: number, low: number, high: number): boolean =>
  value >= low && value <= high;

/** `DateTime.from_iso8601/1` succeeds: a valid date, a valid time and an offset. */
const isDateTime = (value: string): boolean => {
  const match = DATE_TIME.exec(value);
  if (match === null) {
    return false;
  }
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = Arr.map(
    Arr.drop(match, 1),
    Number,
  );
  return (
    inRange(month, 1, 12) &&
    inRange(day, 1, daysIn(year, month)) &&
    hour < 24 &&
    minute < 60 &&
    second < 60
  );
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** The format checks of `validate_format/4`, with their messages. */
const FORMATS: Readonly<Record<string, readonly [(value: string) => boolean, string]>> = {
  uuid: [isUuid, "must be a UUID"],
  "date-time": [isDateTime, "must be an ISO 8601 date-time"],
  email: [(value) => EMAIL.test(value), "must be an email address"],
};

/**
 * A PCRE match of Elixir: without the multiline flag, `$` also matches
 * before a final newline. A JavaScript `$` does not, so a value with a
 * final newline is tested without it too.
 */
const pcreTest = (pattern: string, value: string): boolean => {
  const regex = new RegExp(pattern, "u");
  return regex.test(value) || (Str.endsWith("\n")(value) && regex.test(Str.slice(0, -1)(value)));
};

const enumErrors = (
  value: string,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const allowed = schema["enum"];
  return Arr.isArray(allowed) && !Arr.contains(allowed, value)
    ? [error("enum", path, "is not allowed")]
    : [];
};

const patternErrors = (
  value: string,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const pattern = schema["pattern"];
  return typeof pattern === "string" && !pcreTest(pattern, value)
    ? [error("pattern", path, "does not match the required pattern")]
    : [];
};

const formatErrors = (
  value: string,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const format = schema["format"];
  const check = typeof format === "string" ? FORMATS[format] : undefined;
  return check === undefined || check[0](value) ? [] : [error("format", path, check[1])];
};

const validateString = (
  value: string,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => [
  ...enumErrors(value, schema, path),
  ...patternErrors(value, schema, path),
  ...formatErrors(value, schema, path),
];

const validateBounds = (
  value: number,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const minimum = schema["minimum"];
  const maximum = schema["maximum"];
  return [
    ...(typeof minimum === "number" && value < minimum
      ? [error("minimum", path, "is below the minimum")]
      : []),
    ...(typeof maximum === "number" && value > maximum
      ? [error("maximum", path, "is above the maximum")]
      : []),
  ];
};

const validateObject = (
  value: Readonly<Record<string, unknown>>,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const properties = isSchema(schema["properties"]) ? schema["properties"] : {};
  const required = Arr.isArray(schema["required"]) ? schema["required"] : [];
  const requiredErrors = Arr.flatMap(required, (key) =>
    typeof key === "string" && !Record.has(value, key)
      ? [error("required", childPath(path, key), "is required")]
      : [],
  );
  // A small Elixir map iterates its keys in sorted order.
  const keys = Arr.sort(Record.keys(value), Order.String);
  const propertyErrors = Arr.flatMap(keys, (key) => {
    const fieldSchema = properties[key];
    if (isSchema(fieldSchema)) {
      return validateValue(value[key], fieldSchema, childPath(path, key));
    }
    const additional = schema["additionalProperties"];
    if (additional === false) {
      return [error("additional_property", childPath(path, key), "is not allowed")];
    }
    return isSchema(additional) ? validateValue(value[key], additional, childPath(path, key)) : [];
  });
  return [...requiredErrors, ...propertyErrors];
};

type TypeCheck = (
  value: unknown,
  schema: Schema,
  path: string,
) => ReadonlyArray<ValidationError> | undefined;

/**
 * One check per JSON type: the errors of a value of that type, or
 * `undefined` when the value has another type. An array without `items`
 * fails as in Elixir, which has no clause for it.
 */
const TYPE_CHECKS: Readonly<Record<string, TypeCheck>> = {
  object: (value, schema, path) =>
    isFields(value) ? validateObject(value, schema, path) : undefined,
  array: (value, schema, path) => {
    const items = schema["items"];
    return Arr.isArray(value) && isSchema(items)
      ? Arr.flatMap(value, (item, index) =>
          validateValue(item, items, childPath(path, String(index))),
        )
      : undefined;
  },
  string: (value, schema, path) =>
    typeof value === "string" ? validateString(value, schema, path) : undefined,
  integer: (value, schema, path) =>
    typeof value === "number" && Number.isInteger(value)
      ? validateBounds(value, schema, path)
      : undefined,
  number: (value, schema, path) =>
    typeof value === "number" ? validateBounds(value, schema, path) : undefined,
  boolean: (value) => (typeof value === "boolean" ? [] : undefined),
  null: (value) => (value === null ? [] : undefined),
};

const validateTyped = (
  value: unknown,
  type: unknown,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  const check = typeof type === "string" ? TYPE_CHECKS[type] : undefined;
  return check?.(value, schema, path) ?? [error("type", path, "has an invalid type")];
};

/** `validate_value/3`. */
const validateValue = (
  value: unknown,
  schema: Schema,
  path: string,
): ReadonlyArray<ValidationError> => {
  if (Record.has(schema, "const")) {
    if (value !== schema["const"]) {
      return [error("const", path, "does not match the required constant")];
    }
    return validateValue(value, Record.remove(schema, "const"), path);
  }
  const variants = schema["oneOf"];
  if (Arr.isArray(variants)) {
    const matching = Arr.filter(
      variants,
      (variant) => isSchema(variant) && validateValue(value, variant, path).length === 0,
    ).length;
    return matching === 1 ? [] : [error("one_of", path, "must match exactly one allowed schema")];
  }
  const type = schema["type"];
  if (Arr.isArray(type)) {
    return Arr.some(type, (one) => validateTyped(value, one, schema, path).length === 0)
      ? []
      : [error("type", path, "has an invalid type")];
  }
  return type === undefined ? [] : validateTyped(value, type, schema, path);
};

/** `validate/2`: no errors, or every detected error. */
export const validateArguments = (value: unknown, schema: Schema): ReadonlyArray<ValidationError> =>
  validateValue(value, schema, "");
