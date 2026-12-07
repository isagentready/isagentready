/**
 * The differences between the produced document and the contract, from
 * `oasdiff diff --format json`. Each leaf of the diff tree becomes one
 * difference: its path in the tree and its value.
 */
import * as Arr from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

interface Difference {
  readonly difference: string;
  readonly value: unknown;
}

/** One accepted difference of `accepted-differences.json`. */
export const AcceptedDifference = Schema.Struct({
  difference: Schema.String,
  value: Schema.Unknown,
  reason: Schema.String.check(Schema.isMinLength(1)),
});
type AcceptedDifference = typeof AcceptedDifference.Type;

/** Path segments that only nest the tree. They do not make a path clearer. */
const NESTING = new Set(["modified", "properties", "content", "application/json", "schema"]);

const isChange = (value: Readonly<Record<string, unknown>>): boolean => {
  const keys = Record.keys(value);
  return keys.length > 0 && Arr.every(keys, (key) => key === "from" || key === "to");
};

/** The leaves of an oasdiff diff tree. */
export const differences = (diff: unknown): ReadonlyArray<Difference> => {
  const out: Array<Difference> = [];
  const visit = (value: unknown, path: ReadonlyArray<string>): void => {
    if (Predicate.isObject(value) && !Arr.isArray(value) && !isChange(value)) {
      for (const [key, entry] of Record.toEntries(value)) {
        visit(entry, [...path, key]);
      }
      return;
    }
    out.push({
      difference: Arr.join(
        Arr.filter(path, (segment) => !NESTING.has(segment)),
        " > ",
      ),
      value,
    });
  };
  visit(diff, []);
  return out;
};

const encodeValue = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const key = (difference: { readonly difference: string; readonly value: unknown }): string =>
  `${difference.difference} = ${Result.getOrElse(encodeValue(difference.value), () => String(difference.value))}`;

/** The differences that the list does not accept, and the listed ones that no longer occur. */
export const compareDifferences = (
  found: ReadonlyArray<Difference>,
  accepted: ReadonlyArray<AcceptedDifference>,
): { readonly unexpected: ReadonlyArray<string>; readonly stale: ReadonlyArray<string> } => {
  const foundKeys = new Set(Arr.map(found, key));
  const acceptedKeys = new Set(Arr.map(accepted, key));
  return {
    unexpected: Arr.filter([...foundKeys], (entry) => !acceptedKeys.has(entry)),
    stale: Arr.filter([...acceptedKeys], (entry) => !foundKeys.has(entry)),
  };
};
