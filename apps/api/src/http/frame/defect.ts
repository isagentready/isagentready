/**
 * The log fields of a defect that ends a request. The fields name the kind of the defect,
 * never its message: a message can hold request data.
 */
import { DatabaseError } from "@isagentready/db/Errors";
import { databaseFailureKind } from "@isagentready/db/Sql";
import * as Cause from "effect/Cause";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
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

/**
 * Returns safe log fields for an Effect `Cause`. The fields name the cause kind
 * and defect kind, never raw error messages, e-mails, tokens, or query strings.
 */
export const causeLogFields = (cause: Cause.Cause<unknown>): Readonly<Record<string, string>> => {
  const failure = Cause.findError(cause);
  if (Result.isSuccess(failure)) {
    return { causeKind: "fail", ...defectLogFields(failure.success) };
  }
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) {
    return { causeKind: "die", ...defectLogFields(defect.success) };
  }
  if (Cause.hasInterrupts(cause)) {
    return { causeKind: "interrupt" };
  }
  return { causeKind: "empty" };
};
