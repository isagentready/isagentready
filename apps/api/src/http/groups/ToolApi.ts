/**
 * The endpoints of the free tools. They are internal: the web Worker calls
 * them through its service binding, and the browser pipeline of the web
 * Worker does not forward `/internal/*`. The Phoenix router has no API for
 * the tools (the LiveViews called the domain functions), so the group is
 * not part of the public OpenAPI contract.
 *
 * The frame parses the JSON body before the router, so the handlers decode
 * the payload schemas of `@isagentready/tools/wire` from `ParsedBody`.
 *
 * Each endpoint answers with a `ToolReply` of `@isagentready/tools/wire`:
 * `200` with the result, or the status of `failureStatus` with the failure.
 */
import { LlmsReply, RobotsReply, StructuredDataReply } from "@isagentready/tools/wire";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";

/** The path prefix of the tool endpoints. */
const TOOL_API_PREFIX = "/internal/tools";

export class ToolGroup extends HttpApiGroup.make("tools")
  .add(
    HttpApiEndpoint.post("robotsFetch", `${TOOL_API_PREFIX}/robots-txt-tester/fetch`, {
      success: RobotsReply,
    }),
  )
  .add(
    HttpApiEndpoint.post("robotsPaste", `${TOOL_API_PREFIX}/robots-txt-tester/paste`, {
      success: RobotsReply,
    }),
  )
  .add(
    HttpApiEndpoint.post("llmsDraft", `${TOOL_API_PREFIX}/llms-txt-generator/draft`, {
      success: LlmsReply,
    }),
  )
  .add(
    HttpApiEndpoint.post(
      "structuredDataFetch",
      `${TOOL_API_PREFIX}/structured-data-validator/fetch`,
      { success: StructuredDataReply },
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "structuredDataPaste",
      `${TOOL_API_PREFIX}/structured-data-validator/paste`,
      { success: StructuredDataReply },
    ),
  )
  .annotateMerge(OpenApi.annotations({ exclude: true })) {}
