/**
 * The wire format of a tool run: the requests, the results and the failures
 * as schemas. The API Worker, the tool runner container and the server code
 * of the web app share it, so each side decodes what the other side sends.
 *
 * No failure carries text from the visitor or from the fetched site. The
 * results carry site text (robots.txt lines, titles, JSON-LD values, URLs):
 * a page renders each of them as text, never as markup.
 */
import * as Schema from "effect/Schema";
import type {
  EmptyInput,
  InputTooLarge,
  InvalidTarget,
  NotHtml,
  NotRobotsTxt,
  RequestBudgetExceeded,
  RobotsServerError,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "./Errors.ts";

/** The longest string field that the wire format accepts: 1 MiB of UTF-16 code units. */
export const maxWireFieldUnits = 1024 * 1024;

const Field = Schema.String.check(Schema.isMaxLength(maxWireFieldUnits));

export const WireCaller = Schema.Struct({
  sessionId: Schema.NullOr(Field),
  clientIp: Field,
});

/** The fetch mode of the robots.txt tester. */
export const RobotsFetchPayload = Schema.Struct({ url: Field, path: Schema.NullOr(Field) });
export type RobotsFetchPayload = typeof RobotsFetchPayload.Type;

/** The paste mode of the robots.txt tester. */
export const RobotsPastePayload = Schema.Struct({ body: Field, path: Schema.NullOr(Field) });
export type RobotsPastePayload = typeof RobotsPastePayload.Type;

/** The prefill of the llms.txt generator. `pagesLabel` is the heading of the page links. */
export const LlmsDraftPayload = Schema.Struct({ url: Field, pagesLabel: Field });
export type LlmsDraftPayload = typeof LlmsDraftPayload.Type;

/** The fetch mode of the structured data validator. */
export const StructuredDataFetchPayload = Schema.Struct({ url: Field });
export type StructuredDataFetchPayload = typeof StructuredDataFetchPayload.Type;

/** The paste mode of the structured data validator. */
export const StructuredDataPastePayload = Schema.Struct({ body: Field });
export type StructuredDataPastePayload = typeof StructuredDataPastePayload.Type;

const Target = Schema.Struct({
  url: Schema.String,
  origin: Schema.String,
  host: Schema.String,
  domain: Schema.String,
  path: Schema.NullOr(Schema.String),
});

const Directive = Schema.Literals(["allow", "disallow"]);

const Verdict = Schema.Struct({
  agent: Schema.String,
  group: Schema.NullOr(Schema.String),
  access: Directive,
  rule: Schema.NullOr(Schema.Struct({ directive: Directive, pattern: Schema.String })),
});

export const RobotsTest = Schema.Struct({
  target: Schema.NullOr(Target),
  found: Schema.Boolean,
  path: Schema.String,
  verdicts: Schema.Array(Verdict),
});
export type RobotsTest = typeof RobotsTest.Type;

export const LlmsDraft = Schema.Struct({
  baseUrl: Schema.String,
  fields: Schema.Struct({
    name: Schema.String,
    summary: Schema.String,
    details: Schema.String,
    sections: Schema.String,
  }),
  sitemapUrl: Schema.NullOr(Schema.String),
  linkCount: Schema.Int,
  existing: Schema.NullOr(
    Schema.Struct({ url: Schema.String, body: Schema.String, valid: Schema.Boolean }),
  ),
});
export type LlmsDraft = typeof LlmsDraft.Type;

const TypeFailure = Schema.Tuple([Schema.String, Schema.Array(Schema.String)]);

const EntityReport = Schema.Struct({
  types: Schema.Array(Schema.String),
  id: Schema.NullOr(Schema.String),
  missing: Schema.Array(TypeFailure),
  empty: Schema.Array(TypeFailure),
});

const BlockReport = Schema.Struct({
  index: Schema.Int,
  status: Schema.Literals(["ok", "invalid_json", "no_schema_context"]),
  error: Schema.NullOr(
    Schema.Struct({
      line: Schema.Int,
      column: Schema.Int,
      reason: Schema.Literals(["unexpected_character", "unexpected_end"]),
    }),
  ),
  // Kept as an empty array during rollout so an older Website Worker does not fail on decode.
  duplicateTypes: Schema.Array(Schema.String),
  entities: Schema.Array(EntityReport),
});

export const StructuredDataCheck = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  report: Schema.Struct({
    blocks: Schema.Array(BlockReport),
    types: Schema.Array(Schema.String),
    issueCount: Schema.Int,
  }),
});
export type StructuredDataCheck = typeof StructuredDataCheck.Type;

/**
 * Why a tool run gave no result. The tags are the short names of the errors
 * in `Errors.ts`, plus two of the runtime: `ToolsBusy` (no tool runner was
 * ready in time, or the address already runs a fetch, so the run did not
 * start and spent no unit) and `RunFailed` (the runner failed after the
 * start, as the `{:exit, _}` of `start_async`).
 */
export const ToolFailure = Schema.Union([
  Schema.TaggedStruct("InvalidTarget", {}),
  Schema.TaggedStruct("EmptyInput", {}),
  Schema.TaggedStruct("InputTooLarge", { maxBytes: Schema.Int }),
  Schema.TaggedStruct("ToolRateLimited", { retryAfterSeconds: Schema.Int }),
  Schema.TaggedStruct("ToolTimeout", {}),
  Schema.TaggedStruct("RequestBudgetExceeded", { budget: Schema.Int }),
  Schema.TaggedStruct("Unreachable", {}),
  Schema.TaggedStruct("UnexpectedStatus", { status: Schema.Int }),
  Schema.TaggedStruct("RobotsServerError", { status: Schema.Int }),
  Schema.TaggedStruct("NotRobotsTxt", {}),
  Schema.TaggedStruct("NotHtml", {}),
  Schema.TaggedStruct("ToolsBusy", {}),
  Schema.TaggedStruct("RunFailed", {}),
]);
export type ToolFailure = typeof ToolFailure.Type;

/** An error of a tool entry point. `NameRequired` is not here: only the pure `render` gives it. */
export type ToolError =
  | InvalidTarget
  | EmptyInput
  | InputTooLarge
  | ToolRateLimited
  | ToolTimeout
  | RequestBudgetExceeded
  | Unreachable
  | UnexpectedStatus
  | RobotsServerError
  | NotRobotsTxt
  | NotHtml;

/** The wire form of an entry point error. */
export const toolFailure = (error: ToolError): ToolFailure => {
  switch (error._tag) {
    case "@isagentready/tools/InvalidTarget":
      return { _tag: "InvalidTarget" };
    case "@isagentready/tools/EmptyInput":
      return { _tag: "EmptyInput" };
    case "@isagentready/tools/InputTooLarge":
      return { _tag: "InputTooLarge", maxBytes: error.maxBytes };
    case "@isagentready/tools/ToolRateLimited":
      return { _tag: "ToolRateLimited", retryAfterSeconds: error.retryAfterSeconds };
    case "@isagentready/tools/ToolTimeout":
      return { _tag: "ToolTimeout" };
    case "@isagentready/tools/RequestBudgetExceeded":
      return { _tag: "RequestBudgetExceeded", budget: error.budget };
    case "@isagentready/tools/Unreachable":
      return { _tag: "Unreachable" };
    case "@isagentready/tools/UnexpectedStatus":
      return { _tag: "UnexpectedStatus", status: error.status };
    case "@isagentready/tools/RobotsServerError":
      return { _tag: "RobotsServerError", status: error.status };
    case "@isagentready/tools/NotRobotsTxt":
      return { _tag: "NotRobotsTxt" };
    case "@isagentready/tools/NotHtml":
      return { _tag: "NotHtml" };
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
};

/**
 * The HTTP status of a failure in the tool API: 422 for input that a tool
 * refuses, 429 for the quota, 502 for an answer of the site that the tool
 * cannot use, 503 when no runner was ready, 504 at the deadline, 500 when
 * the runner failed.
 */
export const failureStatus = (failure: ToolFailure): number => {
  switch (failure._tag) {
    case "InvalidTarget":
    case "EmptyInput":
    case "InputTooLarge":
      return 422;
    case "ToolRateLimited":
      return 429;
    case "ToolsBusy":
      return 503;
    case "RunFailed":
      return 500;
    case "ToolTimeout":
    case "RequestBudgetExceeded":
      return 504;
    case "Unreachable":
    case "UnexpectedStatus":
    case "RobotsServerError":
    case "NotRobotsTxt":
    case "NotHtml":
      return 502;
    default: {
      const exhaustive: never = failure;
      return exhaustive;
    }
  }
};

/** The body of each tool API response: a result, or a failure. */
export const toolReply = <S extends Schema.Top>(
  result: S,
): Schema.Union<
  readonly [
    Schema.TaggedStruct<"Completed", { readonly result: S }>,
    Schema.TaggedStruct<"Failed", { readonly failure: typeof ToolFailure }>,
  ]
> =>
  Schema.Union([
    Schema.TaggedStruct("Completed", { result }),
    Schema.TaggedStruct("Failed", { failure: ToolFailure }),
  ]);

export const RobotsReply = toolReply(RobotsTest);
export type RobotsReply = typeof RobotsReply.Type;
export const LlmsReply = toolReply(LlmsDraft);
export type LlmsReply = typeof LlmsReply.Type;
export const StructuredDataReply = toolReply(StructuredDataCheck);
export type StructuredDataReply = typeof StructuredDataReply.Type;

/**
 * One fetch tool run in the tool runner container. The Worker parsed the
 * target and spent the quota of `caller` before it sends the request.
 */
export const ToolRunRequest = Schema.Union([
  Schema.TaggedStruct("RobotsFetch", {
    caller: WireCaller,
    url: Field,
    path: Schema.NullOr(Field),
  }),
  Schema.TaggedStruct("LlmsDraft", { caller: WireCaller, url: Field, pagesLabel: Field }),
  Schema.TaggedStruct("StructuredDataFetch", { caller: WireCaller, url: Field }),
]);
export type ToolRunRequest = typeof ToolRunRequest.Type;

/** The resource use of the runner process for one run, for the logs and the measurements. */
export const ToolRunStats = Schema.Struct({
  run_ms: Schema.Int,
  rss_bytes: Schema.Int,
  heap_used_bytes: Schema.Int,
});
export type ToolRunStats = typeof ToolRunStats.Type;

/** The answer of the tool runner for one request. `Busy`: the runner already runs a tool. */
export const ToolRunOutcome = Schema.Union([
  Schema.TaggedStruct("Robots", { result: RobotsTest, stats: ToolRunStats }),
  Schema.TaggedStruct("Llms", { result: LlmsDraft, stats: ToolRunStats }),
  Schema.TaggedStruct("StructuredData", { result: StructuredDataCheck, stats: ToolRunStats }),
  Schema.TaggedStruct("Failed", { failure: ToolFailure, stats: ToolRunStats }),
  Schema.TaggedStruct("Busy", {}),
]);
export type ToolRunOutcome = typeof ToolRunOutcome.Type;
