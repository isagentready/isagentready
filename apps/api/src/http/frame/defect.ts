/**
 * The log fields of a defect that ends a request. The fields name the kind of the defect,
 * never its message: a message can hold request data.
 */
import { DatabaseError } from "@isagentready/db/Errors";
import { databaseFailureKind } from "@isagentready/db/Sql";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** The tag or the class name of a defect. */
const defectKind = (defect: unknown): string => {
  if (Predicate.isObject(defect) && Predicate.isString(defect["_tag"])) {
    return defect["_tag"];
  }
  return defect instanceof Error ? defect.name : typeof defect;
};

const isDatabaseError = Schema.is(DatabaseError);

/**
 * The fields of the log line. A `DatabaseError` adds its fixed operation name and the kind
 * of the failure, so a log tells a D1 overload from a lost connection or a bad query.
 */
export const defectLogFields = (defect: unknown): Readonly<Record<string, string>> =>
  isDatabaseError(defect)
    ? {
        defect: defectKind(defect),
        operation: defect.operation,
        failure: databaseFailureKind(defect),
      }
    : { defect: defectKind(defect) };
