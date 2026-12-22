/** The log fields of a page scan request that a service could not serve. */
import * as Schema from "effect/Schema";
import { defectLogFields } from "../http/frame/defect.ts";
import { ScanCreationFailed, ScanServiceUnavailable } from "./initiation.ts";

const isServiceFailure = Schema.is(Schema.Union([ScanServiceUnavailable, ScanCreationFailed]));

/**
 * The kind of the error, and what failed. The `reason` of these errors is a
 * fixed operation name and the kind of the cause, never the text of a dependency.
 */
export const failureLogFields = (error: unknown): Readonly<Record<string, string>> => ({
  ...defectLogFields(error),
  ...(isServiceFailure(error) ? { reason: error.reason } : {}),
});
