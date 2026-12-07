import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

/** D1 rejected the batch. The message is the D1 error text. */
export class D1BatchFailed extends Schema.TaggedError<D1BatchFailed>()(
  "@isagentready/test/D1BatchFailed",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

/** A bound value. A blob travels as `{ blob: <hex> }`, because JSON has no bytes. */
const RelayValue = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Null,
  Schema.Struct({ blob: Schema.String }),
]);

export type RelayValue = typeof RelayValue.Type;

const RelayStatement = Schema.Struct({
  sql: Schema.String,
  params: Schema.Array(RelayValue),
});

export type RelayStatement = typeof RelayStatement.Type;

/** The result of one statement. Blob columns come back as `{ blob: <hex> }`. */
const RelayResult = Schema.Struct({
  rows: Schema.Array(Schema.Record(Schema.String, RelayValue)),
  changes: Schema.Int,
  lastRowId: Schema.NullOr(Schema.Int),
});

export type RelayResult = typeof RelayResult.Type;

class RelayGroup extends HttpApiGroup.make("relay").add(
  HttpApiEndpoint.post("batch", "/batch", {
    payload: Schema.Struct({ statements: Schema.Array(RelayStatement) }),
    success: Schema.Struct({ results: Schema.Array(RelayResult) }),
    error: D1BatchFailed,
  }),
) {}

/**
 * A thin HTTP relay in front of a local D1 binding. Each request runs one
 * `env.DB.batch()` call, so a test in Node meets the real D1 batch rules.
 */
export class RelayApi extends HttpApi.make("D1RelayApi").add(RelayGroup) {}
