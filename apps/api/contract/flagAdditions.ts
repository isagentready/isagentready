/**
 * What a flag adds to the public document. The committed copy of the additions
 * holds each added path and schema in full, so a change inside an added
 * endpoint is a difference, as is a change of a part without the flag.
 */
import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";

const Fields = Schema.Record(Schema.String, Schema.Unknown);
type Fields = typeof Fields.Type;

/** The paths and the schemas that only the document with the flag has. */
export const FlagAdditions = Schema.Struct({ paths: Fields, schemas: Fields });
type FlagAdditions = typeof FlagAdditions.Type;

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? { ...value } : {};

/** The document in three parts, each with its entries by name. */
const partsOf = (document: Fields) => {
  const { components, paths, ...rest } = document;
  const { schemas, ...otherComponents } = fieldsOf(components);
  return {
    paths: fieldsOf(paths),
    schemas: fieldsOf(schemas),
    rest: { ...rest, ...Rec.mapKeys(otherComponents, (key) => `components.${key}`) },
  };
};

const added = (without: Fields, withFlag: Fields): Fields =>
  Rec.filter(withFlag, (_, key) => !Rec.has(without, key));

/** The additions of the flag, from the documents without it and with it. */
export const flagAdditions = (without: Fields, withFlag: Fields): FlagAdditions => {
  const [base, extended] = [partsOf(without), partsOf(withFlag)];
  return {
    paths: added(base.paths, extended.paths),
    schemas: added(base.schemas, extended.schemas),
  };
};

const changed = (part: string, expected: Fields, actual: Fields): ReadonlyArray<string> =>
  Arr.map(
    Arr.filter(
      Rec.keys({ ...expected, ...actual }),
      (key) => !Equal.equals(expected[key], actual[key]),
    ),
    (key) => `${part} > ${key}`,
  );

/**
 * Each entry of the document with the flag that is not equal to the document
 * without the flag plus the committed additions.
 */
export const flagDifferences = (
  without: Fields,
  withFlag: Fields,
  committed: FlagAdditions,
): ReadonlyArray<string> => {
  const [base, extended] = [partsOf(without), partsOf(withFlag)];
  return [
    ...changed("paths", { ...committed.paths, ...base.paths }, extended.paths),
    ...changed("schemas", { ...committed.schemas, ...base.schemas }, extended.schemas),
    ...changed("document", base.rest, extended.rest),
  ];
};
