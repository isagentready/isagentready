/**
 * The validation and the page fetch of the structured data validator. Only
 * the quota checked entry points of `StructuredDataValidator.ts` call them.
 * Port of `Isagentready.Tools.StructuredDataValidator`.
 *
 * The validator reports the rules of the scanner, so the free tool and
 * category 2 always agree. It adds only what a report needs: the position of
 * a parse error.
 */
import {
  duplicateTypes,
  emptyRequiredProperties,
  missingRequiredProperties,
  type TypeFailure,
} from "@isagentready/scanner/checkers/structured-data/schema";
import { getTypes } from "@isagentready/scanner/checkers/structured-data/json-ld";
import { downcase, length, trimLeading } from "@isagentready/scanner/elixir";
import type { Fetcher } from "@isagentready/scanner/fetcher";
import { flattenSchemaEntities } from "@isagentready/scanner/html-metadata";
import { decodeJson, type JsonValue } from "@isagentready/scanner/json";
import { jsonLdTexts } from "@isagentready/scanner/page-metadata";
import * as Arr from "effect/Array";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { deadlineAfter, okPage, runSteps, type ToolBudget, withToolBudget } from "./Budget.ts";
import {
  NotHtml,
  type RequestBudgetExceeded,
  type ToolTimeout,
  type UnexpectedStatus,
  type Unreachable,
} from "../Errors.ts";
import type { Target } from "../Target.ts";

/** The time budget of one validation (`@validate_timeout_ms`). */
const validateTimeout = "5 seconds";

/** One page fetch. The fetcher default limits the body to 2 MB. */
const pageFetchBudget: ToolBudget = {
  maxRequests: 1,
  deadline: "25 seconds",
  maxBodyBytes: 2_000_000,
};

/**
 * Where a block stops to parse. `reason` is `unexpected_end` when the text
 * ends early, else `unexpected_character`. The report carries no parser text.
 */
export interface ParseError {
  readonly line: number;
  readonly column: number;
  readonly reason: "unexpected_character" | "unexpected_end";
}

export interface EntityReport {
  readonly types: ReadonlyArray<string>;
  readonly id: string | null;
  readonly missing: ReadonlyArray<TypeFailure>;
  readonly empty: ReadonlyArray<TypeFailure>;
}

export type BlockStatus = "ok" | "invalid_json" | "no_schema_context";

export interface BlockReport {
  /** The position of the block on the page, from 1. */
  readonly index: number;
  readonly status: BlockStatus;
  readonly error: ParseError | null;
  readonly duplicateTypes: ReadonlyArray<string>;
  readonly entities: ReadonlyArray<EntityReport>;
}

export interface ValidationReport {
  readonly blocks: ReadonlyArray<BlockReport>;
  readonly types: ReadonlyArray<string>;
  readonly issueCount: number;
}

/** `block_issue_count/1`: a broken block is one issue. */
export const blockIssueCount = (block: BlockReport): number =>
  block.status === "ok"
    ? Arr.reduce(
        block.entities,
        0,
        (total, entity) => total + entity.missing.length + entity.empty.length,
      )
    : 1;

/** `raw_blocks/1`: input that starts with `{` or `[` is one block, else the scripts of the HTML. */
const rawBlocks = (input: string): ReadonlyArray<string> => {
  const leading = trimLeading(input);
  return Str.startsWith(leading, "{") || Str.startsWith(leading, "[")
    ? [input]
    : jsonLdTexts(input);
};

/** `parse_error/2`: the line and the column (in characters) of the error position. */
const parseError = (raw: string, position: number): ParseError => {
  const lines = Str.split(Str.slice(raw, 0, position), "\n");
  return {
    line: lines.length,
    column: length(lines[lines.length - 1] ?? "") + 1,
    reason: position >= raw.length ? "unexpected_end" : "unexpected_character",
  };
};

const entityReport = (entity: Readonly<Record<string, JsonValue>>): EntityReport => {
  const id = entity["@id"];
  return {
    types: getTypes(entity),
    id: typeof id === "string" ? id : null,
    missing: missingRequiredProperties(entity),
    empty: emptyRequiredProperties(entity),
  };
};

const blockReport = (raw: string, index: number): BlockReport => {
  const report = { index, error: null, duplicateTypes: [], entities: [] };
  const decoded = decodeJson(raw);
  if (Result.isFailure(decoded)) {
    return {
      ...report,
      status: "invalid_json",
      error: parseError(raw, decoded.failure.position),
    };
  }
  const entities = flattenSchemaEntities([decoded.success]);
  if (entities.length === 0) {
    return { ...report, status: "no_schema_context" };
  }
  return {
    ...report,
    status: "ok",
    duplicateTypes: duplicateTypes(decoded.success),
    entities: Arr.map(entities, entityReport),
  };
};

const summarize = (blocks: ReadonlyArray<BlockReport>): ValidationReport => ({
  blocks,
  types: Arr.dedupe(
    Arr.flatMap(blocks, (block) => Arr.flatMap(block.entities, (entity) => entity.types)),
  ),
  issueCount: Arr.reduce(blocks, 0, (total, block) => total + blockIssueCount(block)),
});

/** `validate/1`: one report per JSON-LD block. */
export const validate = (input: string): ValidationReport =>
  summarize(Arr.map(rawBlocks(input), (raw, index) => blockReport(raw, index + 1)));

/**
 * `validate_bounded/2`: the report of `validate/1`, with a deadline check
 * before each block.
 */
export const validateBounded = (
  input: string,
  timeout: Duration.Input = validateTimeout,
): Effect.Effect<ValidationReport, ToolTimeout> =>
  Effect.gen(function* () {
    const deadline = yield* deadlineAfter(timeout);
    const [raws] = yield* runSteps([() => rawBlocks(input)], deadline);
    const blocks = yield* runSteps(
      Arr.map(raws ?? [], (raw, index) => () => blockReport(raw, index + 1)),
      deadline,
    );
    return summarize(blocks);
  });

/**
 * A response without a content type may still be HTML, so only a declared
 * type without `html` or `xml` (such as JSON or an image) is refused.
 */
const htmlResponse = (headers: Readonly<Record<string, string>>): boolean => {
  const type = headers["content-type"];
  return type === undefined || /html|xml/.test(downcase(type));
};

/** `fetch_html/2`: the HTML of the target URL and the URL after redirects. */
export const fetchHtml = (
  target: Target,
): Effect.Effect<
  { readonly html: string; readonly url: string },
  Unreachable | UnexpectedStatus | NotHtml | ToolTimeout | RequestBudgetExceeded,
  Fetcher
> =>
  withToolBudget(pageFetchBudget, (fetches) =>
    Effect.gen(function* () {
      const page = yield* okPage(yield* fetches.page(target.url));
      if (!htmlResponse(page.headers)) {
        return yield* new NotHtml();
      }
      return { html: page.body, url: page.final_url === "" ? target.url : page.final_url };
    }),
  );
