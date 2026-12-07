/**
 * Port of `Isagentready.Tools.LlmsTxtGenerator`: builds a draft llms.txt in
 * the llmstxt.org format. An H1 with the site name, a blockquote summary,
 * optional details and H2 sections with link lists.
 *
 * `render` and `draftSections` are pure, so a visitor can fill the fields by
 * hand without quota. `draftLlmsTxt` parses the domain and spends the quota
 * before it reads the site.
 */
import type { Fetcher } from "@isagentready/scanner/fetcher";
import * as Effect from "effect/Effect";
import type {
  InvalidTarget,
  RequestBudgetExceeded,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "./Errors.ts";
import {
  draft,
  type Draft,
  draftSections,
  type ExistingLlmsTxt,
  fieldLimits,
  type FieldName,
  fieldNames,
  type Fields,
  render,
} from "./internal/Llms.ts";
import { spendToolQuota, type ToolCaller, type ToolQuota } from "./Quota.ts";
import { parseTarget } from "./Target.ts";

export { draftSections, fieldLimits, fieldNames, render };
export type { Draft, ExistingLlmsTxt, FieldName, Fields };

/** Prefill mode: parses the domain, spends one fetch unit and drafts the fields from the site. */
export const draftLlmsTxt = (input: {
  readonly caller: ToolCaller;
  readonly url: string;
  readonly pagesLabel: string;
}): Effect.Effect<
  Draft,
  | InvalidTarget
  | ToolRateLimited
  | Unreachable
  | UnexpectedStatus
  | ToolTimeout
  | RequestBudgetExceeded,
  ToolQuota | Fetcher
> =>
  Effect.gen(function* () {
    const target = yield* parseTarget(input.url);
    yield* spendToolQuota("fetch", input.caller);
    return yield* draft(target, input.pagesLabel);
  });
