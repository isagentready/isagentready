/**
 * Port of `AgentProtocols.WebMCP.JavaScriptAnalyzer` (`WebMCP.imperative_registrations/1`):
 * the static analysis of `document.modelContext.registerTool(...)` and
 * `window.toolManager.registerTool(...)` calls in a page body. The security
 * checker (5.10) and the agent protocols checker use it.
 *
 * The Elixir module finds the calls with the PCRE pattern
 * `(document\s*\.\s*modelContext|[A-Za-z_$][A-Za-z0-9_$]*)\s*\??\.\s*registerTool\s*\(`
 * and scans the arguments with a small JavaScript tokenizer. A JavaScript
 * regex engine takes quadratic time on that pattern for a long identifier
 * run, so `callSites` finds the same matches with a linear scan.
 *
 * The argument scan of each call runs to the matching parenthesis or to the
 * end of the body. Many unclosed calls therefore cost quadratic time in
 * Elixir too. This port records the end of each group that a scan reads
 * (`GroupEnds`), so a call inside an earlier scan needs no new scan. The
 * port also charges every scanned character to one budget per body. When
 * the budget is spent, the analysis stops and returns the registrations
 * that it found. Only calls that start inside strings or comments of
 * earlier calls can reach the budget.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { CheckerRules } from "./checker-rules.ts";
import { trim } from "./elixir.ts";
import { isValidToolName } from "./html-analyzer.ts";
import { asciiSpace, endAnchor } from "./regex.ts";
import { indexFrom } from "./text-scan.ts";

export type InputSchemaStatus = "absent" | "valid" | "invalid";

export type WebMcpInterface = "document.modelContext" | "window.toolManager";

export type RegistrationIssue =
  | "static_definition"
  | "name"
  | "name_format"
  | "description"
  | "execute"
  | "input_schema"
  | "output_schema";

/** One registration. `null` stands for `nil`. */
export interface Registration {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<RegistrationIssue>;
  readonly receiver_interface: WebMcpInterface;
  readonly name: string | null;
  readonly description: string | null;
  readonly input_schema: InputSchemaStatus;
  readonly output_schema: InputSchemaStatus;
  readonly read_only_hint: boolean | null;
  readonly untrusted_content_hint: boolean | null;
  readonly effect_hint: string | null;
  readonly output_trust_hint: string | null;
  readonly exposed_to: ReadonlyArray<string>;
  readonly registration_signal: boolean;
}

/** The analysis budget in scanned characters: a multiple of the body length plus a floor. */
const budgetFactor = 8;
const budgetFloor = 1_000_000;

interface Budget {
  remaining: number;
}

const isAsciiSpace = (character: string | undefined): boolean =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\v" ||
  character === "\f" ||
  character === "\r";

const isIdentifierStart = (character: string | undefined): boolean =>
  character !== undefined &&
  ((character >= "A" && character <= "Z") ||
    (character >= "a" && character <= "z") ||
    character === "_" ||
    character === "$");

const isIdentifierPart = (character: string | undefined): boolean =>
  isIdentifierStart(character) || (character !== undefined && character >= "0" && character <= "9");

const skipSpacesBackward = (source: string, index: number): number => {
  let position = index;
  while (position >= 0 && isAsciiSpace(source[position])) {
    position -= 1;
  }
  return position;
};

const skipSpacesForward = (source: string, index: number): number => {
  let position = index;
  while (position < source.length && isAsciiSpace(source[position])) {
    position += 1;
  }
  return position;
};

const endsWithToken = (source: string, end: number, token: string): boolean =>
  end >= token.length && Str.slice(source, end - token.length, end) === token;

const hasLeadingBoundary = (source: string, start: number): boolean =>
  start === 0 || (!isIdentifierPart(source[start - 1]) && source[start - 1] !== ".");

/**
 * The start of `objectName\s*\.\s*propertyName` (or `objectName\s*\?\.\s*propertyName`
 * when `requireBoundary` is true) when it ends at `end` (exclusive), or -1.
 */
const memberReceiverStart = (
  source: string,
  end: number,
  objectName: string,
  propertyName: string,
  requireBoundary: boolean,
): number => {
  if (!endsWithToken(source, end, propertyName)) {
    return -1;
  }
  const dot = skipSpacesBackward(source, end - propertyName.length - 1);
  if (dot < 0 || source[dot] !== ".") {
    return -1;
  }
  const beforeDot = requireBoundary && source[dot - 1] === "?" ? dot - 2 : dot - 1;
  const objectEnd = skipSpacesBackward(source, beforeDot) + 1;
  if (!endsWithToken(source, objectEnd, objectName)) {
    return -1;
  }
  const start = objectEnd - objectName.length;
  return requireBoundary && !hasLeadingBoundary(source, start) ? -1 : start;
};

const knownReceiverStart = (source: string, end: number): number => {
  const documentStart = memberReceiverStart(source, end, "document", "modelContext", false);
  return documentStart >= 0
    ? documentStart
    : memberReceiverStart(source, end, "window", "toolManager", true);
};

interface CallSite {
  readonly start: number;
  readonly receiver: string;
  /** The index after the opening parenthesis. */
  readonly argumentsStart: number;
}

/** The index after `registerTool\s*(` at `index`, or -1. */
const argumentsOpen = (source: string, index: number): number => {
  const open = skipSpacesForward(source, index + 12);
  return source[open] === "(" ? open + 1 : -1;
};

/** The end of the receiver before `\s*\??\.\s*registerTool` at `index`, or -1. */
const receiverEnd = (source: string, index: number): number => {
  const dot = skipSpacesBackward(source, index - 1);
  if (dot < 0 || source[dot] !== ".") {
    return -1;
  }
  return skipSpacesBackward(source, source[dot - 1] === "?" ? dot - 2 : dot - 1) + 1;
};

/** The first identifier start in the identifier run that ends at `end`, or `end`. */
const identifierStart = (source: string, end: number): number => {
  let runStart = end;
  while (runStart > 0 && isIdentifierPart(source[runStart - 1])) {
    runStart -= 1;
  }
  let start = runStart;
  while (start < end && !isIdentifierStart(source[start])) {
    start += 1;
  }
  return start;
};

/**
 * The receiver of a `registerTool` occurrence at `index`, with the start of
 * the match, or `undefined` when the pattern does not match there.
 *
 * Between the receiver and `registerTool` the pattern allows only
 * whitespace, one `?` and one `.`. Neither alternative of the receiver can
 * contain `(`, so a match never starts inside an earlier match, and the
 * leftmost start is the start of the document alternative or the first
 * identifier start in the identifier run before the dot.
 */
const callSiteAt = (source: string, index: number): CallSite | undefined => {
  const argumentsStart = argumentsOpen(source, index);
  const end = argumentsStart === -1 ? -1 : receiverEnd(source, index);
  if (end === -1) {
    return undefined;
  }
  const knownStart = knownReceiverStart(source, end);
  const start = knownStart >= 0 ? knownStart : identifierStart(source, end);
  return start < end
    ? { start, receiver: Str.slice(source, start, end), argumentsStart }
    : undefined;
};

const registerToolWord = /registerTool/g;

/** Each `Regex.scan` match of the call pattern, in order. Linear in the body length. */
const callSites = (source: string): ReadonlyArray<CallSite> => {
  const sites: Array<CallSite> = [];
  for (
    let index = indexFrom(registerToolWord, source, 0);
    index !== -1;
    index = indexFrom(registerToolWord, source, index + 1)
  ) {
    const site = callSiteAt(source, index);
    if (site !== undefined) {
      sites.push(site);
    }
  }
  return sites;
};

const documentReceiver = new RegExp(`^document${asciiSpace}*\\.${asciiSpace}*modelContext$`);
const windowToolManagerReceiver = new RegExp(
  `^window${asciiSpace}*\\??\\.${asciiSpace}*toolManager$`,
);
// Each match needs its own `=`, and the window is at most 800 bytes.
const aliasAssignment = new RegExp(
  `=${asciiSpace}*(?:document${asciiSpace}*\\.${asciiSpace}*modelContext|window${asciiSpace}*\\??\\.${asciiSpace}*toolManager)`,
  "g",
);

const aliasInterface = (prefix: string, equalsIndex: number): WebMcpInterface =>
  prefix[skipSpacesForward(prefix, equalsIndex + 1)] === "w"
    ? "window.toolManager"
    : "document.modelContext";

const isHighSurrogate = (unit: string): boolean => unit >= "\uD800" && unit <= "\uDBFF";
const isLowSurrogate = (unit: string): boolean => unit >= "\uDC00" && unit <= "\uDFFF";

/** The UTF-8 size of one UTF-16 unit that is not part of a surrogate pair. */
const unitSize = (unit: string): number => {
  if (unit < "\u0080") {
    return 1;
  }
  return unit < "\u0800" ? 2 : 3;
};

/** The character that ends at `position`: its UTF-8 size and its UTF-16 length. */
const characterBefore = (
  source: string,
  position: number,
): { readonly bytes: number; readonly units: number } => {
  const unit = source[position - 1] ?? "";
  return isLowSurrogate(unit) && isHighSurrogate(source[position - 2] ?? "")
    ? { bytes: 4, units: 2 }
    : { bytes: unitSize(unit), units: 1 };
};

/** UTF-16 index where the last `maxBytes` UTF-8 bytes before `end` start. A split character stays out. */
const byteWindowStart = (source: string, end: number, maxBytes: number): number => {
  let bytes = 0;
  let position = end;
  while (position > 0) {
    const character = characterBefore(source, position);
    if (bytes + character.bytes > maxBytes) {
      return position;
    }
    bytes += character.bytes;
    position -= character.units;
  }
  return 0;
};

/**
 * `current_receiver?/3`: the receiver is `document.modelContext` or
 * `window.toolManager`, or the 800 bytes before the call assign one of them to
 * it. The optional `const`, `let` or `var` of the Elixir pattern does not
 * change the result.
 */
const receiverInterface = (
  receiver: string,
  source: string,
  start: number,
): WebMcpInterface | undefined => {
  const trimmed = trim(receiver);
  if (documentReceiver.test(trimmed)) {
    return "document.modelContext";
  }
  if (windowToolManagerReceiver.test(trimmed)) {
    return "window.toolManager";
  }
  if (trimmed === "") {
    return undefined;
  }
  // The pattern `RECEIVER\s*=\s*(?:document\s*\.\s*modelContext|window\s*\??\.\s*toolManager)`
  // inside the window: find the last matching assignment before the call.
  let matched: WebMcpInterface | undefined;
  const prefix = Str.slice(source, byteWindowStart(source, start, 800), start);
  for (
    let index = indexFrom(aliasAssignment, prefix, 0);
    index !== -1;
    index = indexFrom(aliasAssignment, prefix, index + 1)
  ) {
    const end = skipSpacesBackward(prefix, index - 1) + 1;
    if (end >= trimmed.length && Str.slice(prefix, end - trimmed.length, end) === trimmed) {
      matched = aliasInterface(prefix, index);
    }
  }
  return matched;
};

type ScanState = "code" | "line_comment" | "block_comment" | '"' | "'" | "`";

const isQuote = (character: string | undefined): character is '"' | "'" | "`" =>
  character === '"' || character === "'" || character === "`";

/**
 * The tokenizer state that `find_balanced_end/7` and `split_at/9` share:
 * code, a line comment, a block comment, or a string with its quote.
 */
interface Lexer {
  state: ScanState;
  escaped: boolean;
}

/** A code character that starts a string or a comment. Returns the next index, or -1 for other code. */
const codeLex = (lexer: Lexer, value: string, index: number): number => {
  const character = value[index];
  if (isQuote(character)) {
    lexer.state = character;
    return index + 1;
  }
  const comment = character === "/" ? commentStates.get(value[index + 1] ?? "") : undefined;
  if (comment === undefined) {
    return -1;
  }
  lexer.state = comment;
  return index + 2;
};

const commentStates: ReadonlyMap<string, ScanState> = new Map([
  ["/", "line_comment"],
  ["*", "block_comment"],
]);

/** A character inside a string: a backslash escapes the next one, the own quote ends it. */
const quoteLex = (lexer: Lexer, character: string | undefined, index: number): number => {
  if (character === "\\" && !lexer.escaped) {
    lexer.escaped = true;
    return index + 1;
  }
  if (character === lexer.state && !lexer.escaped) {
    lexer.state = "code";
  }
  lexer.escaped = false;
  return index + 1;
};

/** A character inside a comment. A newline ends a line comment, `*\/` ends a block comment. */
const commentLex = (lexer: Lexer, value: string, index: number): number => {
  if (lexer.state === "line_comment") {
    lexer.state = value[index] === "\n" ? "code" : lexer.state;
    return index + 1;
  }
  const ends = value[index] === "*" && value[index + 1] === "/";
  lexer.state = ends ? "code" : lexer.state;
  return index + (ends ? 2 : 1);
};

/**
 * One step of the shared tokenizer. Returns the next index, or -1 for a code
 * character that is not a string or comment start: the caller handles it.
 */
const lexStep = (lexer: Lexer, value: string, index: number): number => {
  if (lexer.state === "code") {
    return codeLex(lexer, value, index);
  }
  if (lexer.state === "line_comment" || lexer.state === "block_comment") {
    return commentLex(lexer, value, index);
  }
  return quoteLex(lexer, value[index], index);
};

/** The depth after one code character, or 0 when it closes the group. */
const depthAfter = (
  character: string | undefined,
  depth: number,
  open: string,
  close: string,
): number => {
  if (character === open) {
    return depth + 1;
  }
  return character === close ? depth - 1 : depth;
};

/**
 * `find_balanced_end/7`: the index of the `close` character that ends the
 * group opened before `start`, `undefined` when the value ends first, or
 * `"exhausted"` when the budget runs out.
 */
const findBalancedEnd = (
  value: string,
  start: number,
  open: string,
  close: string,
  budget: Budget,
): number | undefined | "exhausted" => {
  const lexer: Lexer = { state: "code", escaped: false };
  let depth = 1;
  let index = start;
  while (index < value.length) {
    if (budget.remaining <= 0) {
      return "exhausted";
    }
    budget.remaining -= 1;
    const next = lexStep(lexer, value, index);
    if (next === -1) {
      depth = depthAfter(value[index], depth, open, close);
      if (depth === 0) {
        return index;
      }
    }
    index = next === -1 ? index + 1 : next;
  }
  return undefined;
};

type Balanced =
  | { readonly kind: "closed"; readonly text: string }
  | { readonly kind: "unclosed" }
  | { readonly kind: "exhausted" };

/** `balanced_content/4`. */
const balancedContent = (
  value: string,
  start: number,
  open: string,
  close: string,
  budget: Budget,
): Balanced => {
  const end = findBalancedEnd(value, start, open, close, budget);
  if (typeof end === "number") {
    return { kind: "closed", text: Str.slice(value, start, end) };
  }
  return end === undefined ? { kind: "unclosed" } : { kind: "exhausted" };
};

/** The bracket depths of `split_at/9`. A closing bracket never goes below 0. */
type SplitDepth = Record<"braces" | "brackets" | "parens", number>;

const bracketSteps: ReadonlyMap<string, readonly [keyof SplitDepth, 1 | -1]> = new Map([
  ["{", ["braces", 1]],
  ["}", ["braces", -1]],
  ["[", ["brackets", 1]],
  ["]", ["brackets", -1]],
  ["(", ["parens", 1]],
  [")", ["parens", -1]],
]);

const isTopLevel = (depth: SplitDepth): boolean =>
  depth.braces === 0 && depth.brackets === 0 && depth.parens === 0;

/** One code character of `split_at/9`: true for a top-level comma, else the depths change. */
const splitStep = (character: string | undefined, depth: SplitDepth): boolean => {
  if (character === "," && isTopLevel(depth)) {
    return true;
  }
  const step = bracketSteps.get(character ?? "");
  if (step !== undefined) {
    depth[step[0]] = Math.max(depth[step[0]] + step[1], 0);
  }
  return false;
};

/** `split_top_level/1`: the trimmed, non-empty parts between top-level commas. */
const splitTopLevel = (value: string, budget: Budget): ReadonlyArray<string> => {
  const parts: Array<string> = [];
  const lexer: Lexer = { state: "code", escaped: false };
  const depth: SplitDepth = { braces: 0, brackets: 0, parens: 0 };
  let segmentStart = 0;
  let index = 0;
  budget.remaining -= value.length;
  while (index < value.length) {
    const next = lexStep(lexer, value, index);
    if (next === -1 && splitStep(value[index], depth)) {
      parts.push(Str.slice(value, segmentStart, index));
      segmentStart = index + 1;
    }
    index = next === -1 ? index + 1 : next;
  }
  parts.push(Str.slice(value, segmentStart, index));
  return Arr.filter(Arr.map(parts, trim), (part) => part !== "");
};

/** `object_body/1`. */
const objectBody = (value: string | undefined, budget: Budget): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = trim(value);
  if (!Str.startsWith(trimmed, "{")) {
    return undefined;
  }
  const body = balancedContent(trimmed, 1, "{", "}", budget);
  return body.kind === "closed" ? body.text : undefined;
};

/** A property value: the source text after the colon, or a shorthand property. */
type PropertyValue = string | { readonly shorthand: true } | undefined;

const shorthand: PropertyValue = { shorthand: true };

const isKeyQuote = (character: string | undefined): boolean =>
  character === '"' || character === "'";

/** The index after the key `NAME` or `"NAME"` (either quote on each side) at the entry start, or -1. */
const keyEnd = (entry: string, name: string): number => {
  const index = skipSpacesForward(entry, 0);
  if (Str.startsWith(entry, name, index)) {
    return index + name.length;
  }
  const quoted =
    isKeyQuote(entry[index]) &&
    Str.startsWith(entry, name, index + 1) &&
    isKeyQuote(entry[index + 1 + name.length]);
  return quoted ? index + name.length + 2 : -1;
};

/** The value of one entry for `name`, or `undefined` when the entry is another property. */
const entryValue = (entry: string, name: string): PropertyValue => {
  const end = keyEnd(entry, name);
  const colon = end === -1 ? -1 : skipSpacesForward(entry, end);
  if (colon !== -1 && entry[colon] === ":") {
    return Str.slice(entry, skipSpacesForward(entry, colon + 1));
  }
  return trim(entry) === name ? shorthand : undefined;
};

/**
 * `property_value/2`: the PCRE pattern `^\s*(?:NAME|["']NAME["'])\s*:\s*(.*)$`
 * with the `s` flag, or the shorthand `NAME`. An entry is trimmed, so the
 * capture is the rest of the entry after the colon and its whitespace.
 */
const propertyValue = (entries: ReadonlyArray<string>, name: string): PropertyValue => {
  for (const entry of entries) {
    const value = entryValue(entry, name);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
};

const textOf = (value: PropertyValue): string | undefined =>
  typeof value === "string" ? value : undefined;

const nonEmpty = (value: string): string | null => {
  const trimmed = trim(value);
  return trimmed === "" ? null : trimmed;
};

/** `string_value/1`: the content of a leading quoted string, `nil` for anything else. */
const stringValue = (value: PropertyValue): string | null => {
  const text = textOf(value);
  if (text === undefined) {
    return null;
  }
  const trimmed = trim(text);
  const quote = trimmed[0];
  if (quote !== '"' && quote !== "'") {
    return null;
  }
  let index = 1;
  while (index < trimmed.length) {
    const character = trimmed[index];
    if (character === quote) {
      return nonEmpty(Str.slice(trimmed, 1, index));
    }
    index += character === "\\" ? 2 : 1;
  }
  return null;
};

const booleanValue = (value: PropertyValue): boolean | null => {
  const text = textOf(value);
  if (text === undefined) {
    return null;
  }
  const trimmed = trim(text);
  return trimmed === "true" ? true : trimmed === "false" ? false : null;
};

// The capture stops at the first quote, so each quote starts at most one scan: linear.
const exposedOrigin = /["'](https?:\/\/[^"']+)["']/g;

const exposedOrigins = (value: PropertyValue): ReadonlyArray<string> => {
  const text = textOf(value);
  return text === undefined
    ? []
    : Arr.map(Array.from(Str.matchAll(exposedOrigin)(text)), (match) => match[1] ?? "");
};

// Anchored; each alternative scans one delimited run: linear.
const executablePattern = new RegExp(
  `^(?!null\\b|undefined\\b|true\\b|false\\b)(?:async${asciiSpace}+)?(?:function\\b|\\([^)]*\\)${asciiSpace}*=>|[A-Za-z_$][A-Za-z0-9_$]*${asciiSpace}*=>|[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*)`,
);

const isExecutable = (value: PropertyValue): boolean => {
  if (value === undefined) {
    return false;
  }
  const text = textOf(value);
  return text === undefined || executablePattern.test(trim(text));
};

// Anchored; `.` separates the segments and is not an identifier character, so backtracking stays linear.
const schemaReference = new RegExp(
  `^(?!null${endAnchor}|undefined${endAnchor}|true${endAnchor}|false${endAnchor})[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*${endAnchor}`,
);

const inputSchemaStatus = (value: PropertyValue): InputSchemaStatus => {
  if (value === undefined) {
    return "absent";
  }
  const text = textOf(value);
  if (text === undefined) {
    return "valid";
  }
  const trimmed = trim(text);
  return Str.startsWith(trimmed, "{") || schemaReference.test(trimmed) ? "valid" : "invalid";
};

const nestedProperties = (value: PropertyValue, budget: Budget): ReadonlyArray<string> => {
  const body = objectBody(textOf(value), budget);
  return body === undefined ? [] : splitTopLevel(body, budget);
};

const effectHints = new Set(["none", "modifies", "consequential"]);
const outputTrustHints = new Set(["trusted", "untrusted"]);

const enumStringValue = (value: PropertyValue, allowed: ReadonlySet<string>): string | null => {
  const parsed = stringValue(value);
  return parsed !== null && allowed.has(parsed) ? parsed : null;
};

const invalidRegistration = (receiverIface: WebMcpInterface): Registration => ({
  valid: false,
  issues: ["static_definition"],
  receiver_interface: receiverIface,
  name: null,
  description: null,
  input_schema: "absent",
  output_schema: "absent",
  read_only_hint: null,
  untrusted_content_hint: null,
  effect_hint: null,
  output_trust_hint: null,
  exposed_to: [],
  registration_signal: false,
});

// Anchored; each comment ends at its first `*/` or line end: linear.
const leadingComments = /^(?:\s*(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*(?:\n|$)))+/;

/** The entry without the comments before its key. */
const withoutLeadingComments = (entry: string): string =>
  trim(Str.replace(entry, leadingComments, ""));

/**
 * An entry that is a method with the name: `NAME(`, `async NAME(`, `*NAME(`,
 * also with a quoted name. A getter or a setter is no method.
 */
const isMethod = (entry: string, name: string): boolean => {
  const start = methodNameStart(entry);
  const end = keyEnd(Str.slice(entry, start), name);
  return end !== -1 && entry[skipSpacesForward(entry, start + end)] === "(";
};

// Anchored; `async` and `*` each match at most one time: linear.
const methodPrefix = new RegExp(
  `^${asciiSpace}*(?:async(?=${asciiSpace}|["'*])${asciiSpace}*)?(?:\\*${asciiSpace}*)?`,
);

const methodNameStart = (entry: string): number => methodPrefix.exec(entry)?.[0].length ?? 0;

/** An `execute` property wins over a method: a later property replaces the method. */
const hasExecute = (
  entries: ReadonlyArray<string>,
  rule: CheckerRules["webMcpExecute"],
): boolean => {
  const property = propertyValue(entries, "execute");
  return property === undefined && rule === "property_or_method"
    ? Arr.some(entries, (entry) => isMethod(entry, "execute"))
    : isExecutable(property);
};

const optionExposedOrigins = (
  optionProperties: ReadonlyArray<string>,
  receiverIface: WebMcpInterface,
): ReadonlyArray<string> =>
  receiverIface === "window.toolManager"
    ? [
        ...exposedOrigins(propertyValue(optionProperties, "exposedToOrigins")),
        ...exposedOrigins(propertyValue(optionProperties, "exposedTo")),
      ]
    : exposedOrigins(propertyValue(optionProperties, "exposedTo"));

const isSchemaIssue = (status: InputSchemaStatus, required: boolean): boolean =>
  status === "invalid" || (required && status === "absent");

const cleanEntries = (parts: ReadonlyArray<string>, strip: boolean): ReadonlyArray<string> =>
  strip ? Arr.map(parts, withoutLeadingComments) : parts;

const definitionIssues = (
  name: string | null,
  description: string | null,
  executable: boolean,
  inputSchema: InputSchemaStatus,
  outputSchema: InputSchemaStatus,
  isToolManager: boolean,
): ReadonlyArray<RegistrationIssue> => [
  ...(name === null ? ["name" as const] : []),
  ...(name !== null && !isValidToolName(name) ? ["name_format" as const] : []),
  ...(description === null ? ["description" as const] : []),
  ...(executable ? [] : ["execute" as const]),
  ...(isSchemaIssue(inputSchema, isToolManager) ? ["input_schema" as const] : []),
  ...(isSchemaIssue(outputSchema, isToolManager) ? ["output_schema" as const] : []),
];

const analyzeDefinition = (
  body: string,
  options: string | undefined,
  budget: Budget,
  executeRule: CheckerRules["webMcpExecute"],
  receiverIface: WebMcpInterface,
): Registration => {
  const stripComments = executeRule === "property_or_method";
  const entries = cleanEntries(splitTopLevel(body, budget), stripComments);
  const isToolManager = receiverIface === "window.toolManager";
  const metadataEntries = isToolManager
    ? cleanEntries(
        nestedProperties(propertyValue(entries, "naturalLanguageProperties"), budget),
        stripComments,
      )
    : entries;
  const name = stringValue(propertyValue(entries, "name"));
  const description = stringValue(propertyValue(metadataEntries, "description"));
  const executable = hasExecute(entries, executeRule);
  const inputSchema = inputSchemaStatus(propertyValue(metadataEntries, "inputSchema"));
  const outputSchema = isToolManager
    ? inputSchemaStatus(propertyValue(metadataEntries, "outputSchema"))
    : "absent";
  const annotations = cleanEntries(
    nestedProperties(propertyValue(metadataEntries, "annotations"), budget),
    stripComments || isToolManager,
  );
  const optionProperties = nestedProperties(options, budget);
  const issues = definitionIssues(
    name,
    description,
    executable,
    inputSchema,
    outputSchema,
    isToolManager,
  );
  return {
    valid: issues.length === 0,
    issues,
    receiver_interface: receiverIface,
    name,
    description,
    input_schema: inputSchema,
    output_schema: outputSchema,
    read_only_hint: isToolManager ? null : booleanValue(propertyValue(annotations, "readOnlyHint")),
    untrusted_content_hint: isToolManager
      ? null
      : booleanValue(propertyValue(annotations, "untrustedContentHint")),
    effect_hint: isToolManager
      ? enumStringValue(propertyValue(annotations, "effectHint"), effectHints)
      : null,
    output_trust_hint: isToolManager
      ? enumStringValue(propertyValue(annotations, "outputTrustHint"), outputTrustHints)
      : null,
    exposed_to: optionExposedOrigins(optionProperties, receiverIface),
    registration_signal: propertyValue(optionProperties, "signal") !== undefined,
  };
};

const analyzeArguments = (
  argumentsText: string,
  budget: Budget,
  executeRule: CheckerRules["webMcpExecute"],
  receiverIface: WebMcpInterface,
): Registration => {
  const [definition, options] = splitTopLevel(argumentsText, budget);
  const body = objectBody(definition, budget);
  return body === undefined
    ? invalidRegistration(receiverIface)
    : analyzeDefinition(body, options, budget, executeRule, receiverIface);
};

/**
 * The end of each `(` group that an argument scan read in code state: the
 * index of its `)`, or -1 when the source ended first. A scan that starts
 * after such a `(` is in code state there too, so it reads the same tokens
 * and ends at the same `)`. A later call inside an earlier scan therefore
 * costs no new scan, and many unclosed calls stay linear.
 */
type GroupEnds = Map<number, number>;

/** One code character of an argument scan. Returns the end of the root group, or `undefined`. */
const groupStep = (
  character: string | undefined,
  index: number,
  open: Array<number>,
  ends: GroupEnds,
): number | undefined => {
  if (character === "(") {
    open.push(index);
    return undefined;
  }
  if (character !== ")") {
    return undefined;
  }
  ends.set(open.pop() ?? -1, index);
  return open.length === 0 ? index : undefined;
};

/** `find_balanced_end/7` for the arguments that start at `start`, recording every group end. */
const scanGroups = (
  source: string,
  start: number,
  budget: Budget,
  ends: GroupEnds,
): number | undefined | "exhausted" => {
  const lexer: Lexer = { state: "code", escaped: false };
  const open: Array<number> = [start - 1];
  let index = start;
  while (index < source.length) {
    if (budget.remaining <= 0) {
      return "exhausted";
    }
    budget.remaining -= 1;
    const next = lexStep(lexer, source, index);
    const end = next === -1 ? groupStep(source[index], index, open, ends) : undefined;
    if (end !== undefined) {
      return end;
    }
    index = next === -1 ? index + 1 : next;
  }
  for (const position of open) {
    ends.set(position, -1);
  }
  return undefined;
};

/** The arguments of a call, from the recorded group ends or from a new scan. */
const callArguments = (
  source: string,
  argumentsStart: number,
  budget: Budget,
  ends: GroupEnds,
): Balanced => {
  const end = ends.get(argumentsStart - 1) ?? scanGroups(source, argumentsStart, budget, ends);
  if (end === "exhausted") {
    return { kind: "exhausted" };
  }
  return end === undefined || end === -1
    ? { kind: "unclosed" }
    : { kind: "closed", text: Str.slice(source, argumentsStart, end) };
};

/** `JavaScriptAnalyzer.registrations/1`: each statically visible WebMCP tool registration. */
export const registrations = (
  source: string,
  executeRule: CheckerRules["webMcpExecute"] = "property",
): ReadonlyArray<Registration> => {
  const budget: Budget = { remaining: budgetFactor * source.length + budgetFloor };
  const ends: GroupEnds = new Map();
  const found: Array<Registration> = [];
  for (const site of callSites(source)) {
    const receiverIface = receiverInterface(site.receiver, source, site.start);
    if (receiverIface !== undefined) {
      const argumentsText = callArguments(source, site.argumentsStart, budget, ends);
      if (argumentsText.kind === "exhausted") {
        return found;
      }
      if (argumentsText.kind === "closed") {
        const registration = analyzeArguments(
          argumentsText.text,
          budget,
          executeRule,
          receiverIface,
        );
        if (budget.remaining < 0) {
          return found;
        }
        found.push(registration);
      }
    }
  }
  return found;
};
