import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";
import { open } from "../jsonSchema.ts";

const ProblemDocument = open(
  Schema.Struct({
    error: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
    type: Schema.optionalKey(Schema.String.annotate({ format: "uri" })),
    title: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(Schema.Int),
    detail: Schema.optionalKey(Schema.String),
    instance: Schema.optionalKey(Schema.String),
  }),
)
  .annotate({
    description: "Machine-readable API error using stable problem details fields where available.",
  })
  .annotate({ identifier: "Error" });

/** The schema of a problem document (component `Error`). */
export const ApiError: typeof ProblemDocument = ProblemDocument;

/** The problem document of one error status of an endpoint. */
export const problemStatus = (status: number): typeof ProblemDocument =>
  ProblemDocument.pipe(HttpApiSchema.status(status));
