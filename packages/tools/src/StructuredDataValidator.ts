/**
 * Port of `Isagentready.Tools.StructuredDataValidator`: validates the JSON-LD
 * in an HTML page or in pasted JSON-LD.
 *
 * The validator reports the rules of the scanner, so the free tool and
 * category 2 always agree. Each entry point parses its input and spends the
 * quota before it fetches or validates.
 */
import type { Fetcher } from "@isagentready/scanner/fetcher";
import * as Effect from "effect/Effect";
import type {
  EmptyInput,
  InputTooLarge,
  InvalidTarget,
  NotHtml,
  RequestBudgetExceeded,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "./Errors.ts";
import { checkPaste } from "./internal/Paste.ts";
import {
  blockIssueCount,
  type BlockReport,
  type BlockStatus,
  type EntityReport,
  fetchHtml,
  type ParseError,
  validateBounded,
  type ValidationReport,
} from "./internal/StructuredData.ts";
import { spendToolQuota, type ToolCaller, type ToolQuota } from "./Quota.ts";
import { parseTarget } from "./Target.ts";

export { blockIssueCount };
export type { BlockReport, BlockStatus, EntityReport, ParseError, ValidationReport };

/** The most bytes of pasted HTML or JSON-LD. */
export const maxPasteBytes = 256 * 1024;

/** The result of a validation and the page it read (`null` for pasted input). */
export interface StructuredDataCheck {
  readonly url: string | null;
  readonly report: ValidationReport;
}

/**
 * Fetch mode: parses the URL, spends one fetch unit, reads the page and
 * validates its JSON-LD.
 */
export const validateFetchedPage = (input: {
  readonly caller: ToolCaller;
  readonly url: string;
}): Effect.Effect<
  StructuredDataCheck,
  | InvalidTarget
  | ToolRateLimited
  | Unreachable
  | UnexpectedStatus
  | NotHtml
  | ToolTimeout
  | RequestBudgetExceeded,
  ToolQuota | Fetcher
> =>
  Effect.gen(function* () {
    const target = yield* parseTarget(input.url);
    yield* spendToolQuota("fetch", input.caller);
    const page = yield* fetchHtml(target);
    const report = yield* validateBounded(page.html);
    return { url: page.url, report };
  });

/** Paste mode: checks the input, spends one paste unit and validates the input. */
export const validatePastedInput = (input: {
  readonly caller: ToolCaller;
  readonly body: string;
}): Effect.Effect<
  StructuredDataCheck,
  EmptyInput | InputTooLarge | ToolRateLimited | ToolTimeout,
  ToolQuota
> =>
  Effect.gen(function* () {
    yield* checkPaste(input.body, maxPasteBytes);
    yield* spendToolQuota("paste", input.caller);
    return { url: null, report: yield* validateBounded(input.body) };
  });
