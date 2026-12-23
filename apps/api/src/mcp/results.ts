/**
 * The result shapes of an MCP tool call: `tool_json/1` and `tool_error/1`
 * of `McpController`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { decodeJson, encodeJson, jsonText } from "../http/frame/json.ts";
import { type Fields, isFields } from "./protocol.ts";

/** Hard UTF-8 byte cap for the LLM-facing text payload of one MCP tool call (~8k tokens). */
const MAX_MCP_TEXT_BYTES = 32_768;

const encoder = new TextEncoder();

const byteLength = (text: string): number => encoder.encode(text).length;

/** A JSON value with the keys of each object in sorted order, as Phoenix encodes a small map. */
const sortedJson = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, sortedJson);
  }
  if (Predicate.isObject(value)) {
    return Record.fromEntries(
      Arr.map(Arr.sort(Record.keys(value), Order.String), (key) => [key, sortedJson(value[key])]),
    );
  }
  return value;
};

/** Removes null and undefined object properties to cut boilerplate from LLM-facing text. */
const stripNulls = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, stripNulls);
  }
  if (Predicate.isObject(value)) {
    const keys = Arr.filter(
      Arr.sort(Record.keys(value), Order.String),
      (key) => value[key] !== null && value[key] !== undefined,
    );
    return Record.fromEntries(Arr.map(keys, (key) => [key, stripNulls(value[key])] as const));
  }
  return value;
};

/** `Jason.encode!/1` of a JSON value, with the key order of a small Elixir map. */
export const sortedJsonText = (value: unknown): string => jsonText(sortedJson(value));

const pickKeys = (source: Fields, keys: ReadonlyArray<string>): Fields =>
  Record.fromEntries(
    Arr.map(
      Arr.filter(keys, (key) => source[key] !== undefined && source[key] !== null),
      (key) => [key, stripNulls(source[key])] as const,
    ),
  );

const SUMMARY_KEYS: ReadonlyArray<string> = [
  "contract_version",
  "domain",
  "letter_grade",
  "methodology_version",
  "outcome",
  "overall_score",
  "report_url",
  "scanned_at",
  "schema_version",
  "state",
  "status",
  "target",
  "total",
  "version",
];

const CHECKPOINT_SUMMARY_KEYS: ReadonlyArray<string> = [
  "applicable",
  "checkpoint_id",
  "id",
  "legacy_id",
  "max_score",
  "name",
  "score",
  "stage",
  "status",
  "strength",
];

const ISSUE_SUMMARY_KEYS: ReadonlyArray<string> = [
  "category",
  "checkpoint_id",
  "failure",
  "id",
  "name",
  "priority",
  "recommendation",
  "score_impact",
  "stage",
  "strength",
  "summary",
];

const compactSection = (section: unknown): unknown => {
  if (!isFields(section)) {
    return section;
  }
  const base = pickKeys(section, [
    "id",
    "key",
    "label",
    "name",
    "score",
    "weight",
    "grade",
    "applicable",
  ]);
  const checkpoints = Arr.isArray(section["checkpoints"])
    ? Arr.map(section["checkpoints"], (cp) =>
        isFields(cp) ? pickKeys(cp, CHECKPOINT_SUMMARY_KEYS) : cp,
      )
    : undefined;
  return checkpoints === undefined ? base : { ...base, checkpoints };
};

const compactIssue = (issue: unknown): unknown =>
  isFields(issue) ? pickKeys(issue, ISSUE_SUMMARY_KEYS) : issue;

/** Binary searches the largest prefix of prioritized issues that fits within `MAX_MCP_TEXT_BYTES`. */
const fitIssues = (
  allIssues: ReadonlyArray<unknown>,
  render: (issues: ReadonlyArray<unknown>, truncatedIssues: boolean) => string,
): string | undefined => {
  let low = 0;
  let high = allIssues.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (byteLength(render(Arr.take(allIssues, mid), true)) <= MAX_MCP_TEXT_BYTES) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const fitted = render(Arr.take(allIssues, low), low < allIssues.length);
  return byteLength(fitted) <= MAX_MCP_TEXT_BYTES ? fitted : undefined;
};

/** Where the client finds what a shorter text does not have. */
interface TextHints {
  /** For the compact form of a report. */
  readonly compacted: string;
  /** For a summary, when the compact form is also too long. */
  readonly capped: string;
}

const SITE_HINTS: TextHints = {
  compacted:
    "Compacted for MCP context limits. Call get_checkpoint with a checkpoint id and domain for full fix steps and verify commands.",
  capped:
    "Response exceeded the MCP text cap. Read structuredContent, or ask for less data (for example get_checkpoint).",
};

/** Builds a compact scan report projection that fits within `MAX_MCP_TEXT_BYTES`. */
const compactReportText = (
  value: Fields,
  originalBytes: number,
  hint: string,
): string | undefined => {
  const rawCategories = value["categories"];
  const rawIssues = value["issues"];
  if (!Arr.isArray(rawCategories) && !Arr.isArray(rawIssues)) {
    return undefined;
  }
  const header = pickKeys(value, [...SUMMARY_KEYS, "access_gate", "access_blockers"]);
  const sections = {
    ...(Arr.isArray(rawCategories) ? { categories: Arr.map(rawCategories, compactSection) } : {}),
    ...(Arr.isArray(value["panels"]) ? { panels: Arr.map(value["panels"], compactSection) } : {}),
  };
  const allIssues = Arr.isArray(rawIssues) ? Arr.map(rawIssues, compactIssue) : [];

  const render = (
    issues: ReadonlyArray<unknown>,
    includeSections: boolean,
    truncatedIssues: boolean,
  ): string =>
    sortedJsonText({
      ...header,
      ...(includeSections ? sections : {}),
      issues,
      compacted: true,
      ...(truncatedIssues ? { truncated: true, total_issues: allIssues.length } : {}),
      original_bytes: originalBytes,
      hint,
    });

  const fullCompact = render(allIssues, true, false);
  if (byteLength(fullCompact) <= MAX_MCP_TEXT_BYTES) {
    return fullCompact;
  }
  const withoutSections = render(allIssues, false, false);
  if (byteLength(withoutSections) <= MAX_MCP_TEXT_BYTES) {
    return withoutSections;
  }
  return fitIssues(allIssues, (issues, truncatedIssues) => render(issues, false, truncatedIssues));
};

const cappedText = (value: unknown, hints: TextHints): string => {
  const compact = jsonText(stripNulls(value));
  const bytes = byteLength(compact);
  if (bytes <= MAX_MCP_TEXT_BYTES) {
    return compact;
  }
  if (isFields(value)) {
    const reportText = compactReportText(value, bytes, hints.compacted);
    if (reportText !== undefined) {
      return reportText;
    }
  }
  const summary = isFields(value) ? pickKeys(value, SUMMARY_KEYS) : {};
  return sortedJsonText({
    ...summary,
    truncated: true,
    original_bytes: bytes,
    hint: hints.capped,
  });
};

/**
 * `tool_json/1`: the compact, bounded JSON text and the structured content of a value.
 * `hints` ends the text of a report that is too long.
 */
export const toolJson = (value: unknown, hints: TextHints = SITE_HINTS): Fields => {
  // `Jason.encode!/1` and `Jason.decode!/1`: only the JSON form of the value stays.
  const structured = Option.getOrNull(Option.flatMap(encodeJson(value), decodeJson));
  return {
    content: [{ type: "text", text: cappedText(structured, hints) }],
    structuredContent: structured,
  };
};

/** `tool_error/1`. */
export const toolError = (message: string): Fields => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

/** The reason of a tool error, for a client that shows its own text. */
type ToolErrorReason =
  | { readonly code: "rate_limited"; readonly retry_after_seconds: number }
  | { readonly code: "invalid_url" }
  /** The latest scan has no report of the requested contract. */
  | { readonly code: "report_contract" };

/** A tool error with its reason in the metadata. The text stays the answer for the assistant. */
export const reasonedToolError = (message: string, reason: ToolErrorReason): Fields => ({
  ...toolError(message),
  _meta: { "io.isagentready/error": reason },
});

/** The tool error of a scan start that the quota or the burst limit refuses. */
export const rateLimited = (retryAfterSeconds: number): Fields =>
  reasonedToolError(`Rate limit exceeded. Try again in ${retryAfterSeconds} seconds.`, {
    code: "rate_limited",
    retry_after_seconds: retryAfterSeconds,
  });
