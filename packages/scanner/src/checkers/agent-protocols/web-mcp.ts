/**
 * Port of `AgentProtocols.WebMCP`: 4.1 WebMCP API, 4.7 Declarative Form
 * Quality, 4.9 Interactive Surface Coverage, and the scan of same-origin
 * scripts.
 *
 * `JavaScriptAnalyzer.registrations/1` is the shared foundation file
 * `webmcp-registrations.ts`.
 *
 * Each pattern on page or script text runs in linear time:
 *
 * - The adapter pattern, `navigator\.modelContext` and
 *   `\.modelContext\.provideContext\s*\(` have a fixed length or one
 *   whitespace run after a literal. Each whitespace run follows one literal,
 *   so the engine reads it a constant number of times.
 * - `document\s*\.\s*modelContext\s*\??\.\s*registerTool\s*\(` and
 *   `addEventListener\s*\(\s*['"]toolcall['"]` are literals with whitespace
 *   runs between them. The same argument holds.
 * - `hasNearbyRegistration` reads at most 212 bytes after each
 *   `modelContext`.
 * - The script `src` pattern of Elixir has an open `[^>]*` before `src`. A
 *   regex engine takes quadratic time on many unclosed script tags, so
 *   `scriptSources` finds the same matches with a linear scan.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { type Checkpoint, type CheckpointReference, reasonCode } from "../../checkpoint.ts";
import { length, round, takeBytes, trim } from "../../elixir.ts";
import { Fetcher } from "../../fetcher.ts";
import {
  detectActionButtons,
  detectFilterControls,
  detectSearchInputs,
  extractForms,
  type HtmlDocument,
  isValidToolName,
} from "../../html-analyzer.ts";
import type { CheckerRules } from "../../checker-rules.ts";
import { documentBaseUrl, resolveUrlAttribute } from "../../html/document-url.ts";
import type { HtmlElement } from "../../html/parser.ts";
import { filterOut, find, getAttribute } from "../../html/query.ts";
import { sameOrigin } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";
import { parseUri } from "../../uri.ts";
import { type WebMcpInterface, registrations } from "../../webmcp-registrations.ts";
import type { Probe } from "./module.ts";
import { skipCheckpoint } from "./support.ts";

const maxExternalScripts = 5;
const maxJsCheckBytes = 500_000;
const priorityScriptPattern = /webmcp|modelcontext|toolmanager/i;

// Slashes may be JSON-escaped (`\/`) inside the inline loader.
const knownAdapters: ReadonlyArray<readonly [RegExp, string]> = [
  [/cdn\.shopify\.com\\?\/storefront\\?\/webmcp\\?\//i, "Shopify's storefront WebMCP adapter"],
];

const webmcpReferences: ReadonlyArray<CheckpointReference> = [
  { title: "WebMCP specification", url: "https://webmachinelearning.github.io/webmcp/" },
  { title: "WebMCP Chrome Early Preview", url: "https://developer.chrome.com/blog/webmcp-epp" },
];

const explainerNote =
  "The WebMCP explainer describes declarative forms. The specification removed them on 2026-10-08.";
export const labelExplainer = (checkpoint: Checkpoint, declarative: boolean): Checkpoint =>
  declarative && checkpoint.status !== "skip" ? { ...checkpoint, why: explainerNote } : checkpoint;
const adapterDetails =
  "Shopify WebMCP adapter present. The scanner did not verify a tool definition.";
const declarativeWhy =
  "WebMCP is the W3C proposal for exposing website functionality directly to AI agents. Declarative tool annotations on forms let agents perform actions (search, purchase, book) without screen scraping.";

const webmcpExample =
  '<form toolname="search" tooldescription="Search products by keyword">\n  <input type="text" name="query" toolparamdescription="Search query">\n  <button type="submit">Search</button>\n</form>\n<script>\ndocument.modelContext.registerTool({ name: "search", description: "Search products", inputSchema: { type: "object" }, execute: async (input) => ({ content: [] }) });\n</script>';

// ── Source patterns ─────────────────────────────────────────────────────────

const s = asciiSpace;
const windowToolManagerSource = `(?<![A-Za-z0-9_$.])window${s}*\\??\\.${s}*toolManager`;
const canonicalImperative = new RegExp(
  `(?:document${s}*\\.${s}*modelContext|${windowToolManagerSource})${s}*\\??\\.${s}*registerTool${s}*\\(`,
);
const imperativeContextPattern = new RegExp(`modelContext|${windowToolManagerSource}`, "g");

/**
 * `~r/(?:modelContext|(?<![A-Za-z0-9_$.])window\s*\??\.\s*toolManager).{0,200}?registerTool/s`:
 * at most 200 bytes between the context reference and `registerTool`. The
 * Elixir pattern has no `u` flag, so it counts bytes, not characters.
 * `registerTool` is ASCII, so it fits in the first 212 bytes after the match
 * exactly when its gap is at most 200 bytes. Each occurrence reads at most 212
 * bytes, so the scan is linear.
 */
const hasNearbyRegistration = (html: string): boolean => {
  for (const match of Str.matchAll(html, imperativeContextPattern)) {
    const after = (match.index ?? 0) + match[0].length;
    if (Str.includes(takeBytes(Str.slice(html, after, after + 212), 212), "registerTool")) {
      return true;
    }
  }
  return false;
};
const currentImperativeContext = new RegExp(
  `(?:document${s}*\\.${s}*modelContext|${windowToolManagerSource})`,
);
const navigatorModelContext = /navigator\.modelContext/;
const provideContext = new RegExp(`\\.modelContext\\.provideContext${s}*\\(`);
const toolcallListener = new RegExp(`addEventListener${s}*\\(${s}*['"]toolcall['"]`);

const knownAdapter = (html: string): string | undefined =>
  Option.getOrUndefined(Arr.findFirst(knownAdapters, ([pattern]) => pattern.test(html)))?.[1];

/**
 * `has_current_webmcp_imperative_api?/1`: the canonical call, or a
 * feature-detected registration. A bare `navigator.modelContext` without a
 * `document.modelContext` or `window.toolManager` fallback stays legacy.
 */
const hasCurrentImperativeApi = (html: string): boolean =>
  canonicalImperative.test(html) ||
  (hasNearbyRegistration(html) &&
    (currentImperativeContext.test(html) || !navigatorModelContext.test(html)));

const hasLegacyImperativeApi = (html: string): boolean =>
  navigatorModelContext.test(html) || provideContext.test(html) || toolcallListener.test(html);

type ImperativeStatus =
  | { readonly kind: "valid"; readonly interface: WebMcpInterface | "adapter" }
  | { readonly kind: "invalid" }
  | { readonly kind: "none" };

/** `imperative_status/1`. */
const imperativeStatus = (
  html: string,
  executeRule: CheckerRules["webMcpExecute"],
): ImperativeStatus => {
  if (knownAdapter(html) !== undefined) {
    return { kind: "valid", interface: "adapter" };
  }
  const found = registrations(html, executeRule);
  const valid = Arr.filter(found, (registration) => registration.valid);
  const keys = Arr.map(
    valid,
    (registration) => `${registration.receiver_interface}:${registration.name ?? ""}`,
  );
  const uniqueNames = new Set(keys).size === keys.length;
  if (found.length > 0 && valid.length === found.length && uniqueNames) {
    const hasModelContext = Arr.some(
      valid,
      (registration) => registration.receiver_interface === "document.modelContext",
    );
    return {
      kind: "valid",
      interface: hasModelContext ? "document.modelContext" : "window.toolManager",
    };
  }
  return found.length > 0 || hasCurrentImperativeApi(html) ? { kind: "invalid" } : { kind: "none" };
};

// ── Declarative attributes ──────────────────────────────────────────────────

/** `exact_non_empty_attr?/2`: an attribute with the exact name, not empty and not the name. */
const exactNonEmptyAttr = (element: HtmlElement, name: string): boolean =>
  Arr.some(element.attributes, ([key, value]) => {
    if (key !== name) {
      return false;
    }
    const trimmed = trim(value);
    return trimmed !== "" && trimmed !== name;
  });

const isCurrentWebmcpElement = (element: HtmlElement): boolean =>
  exactNonEmptyAttr(element, "toolname") && exactNonEmptyAttr(element, "tooldescription");

/** `current_declarative?/1`: a form with `toolname` and `tooldescription`. */
export const isCurrentDeclarative = (doc: HtmlDocument | undefined): boolean =>
  doc !== undefined && Arr.some(find(doc, "form"), isCurrentWebmcpElement);

const hasLegacyToolAttributes = (doc: HtmlDocument | undefined): boolean =>
  doc !== undefined &&
  Arr.some(find(doc, "form, input, select, textarea"), (element) => {
    const legacyName = exactNonEmptyAttr(element, "tool-name");
    const legacyDescription = exactNonEmptyAttr(element, "tool-description");
    const hasName = legacyName || exactNonEmptyAttr(element, "toolname");
    const hasDescription = legacyDescription || exactNonEmptyAttr(element, "tooldescription");
    return hasName && hasDescription && (legacyName || legacyDescription);
  });

const hasCurrentToolParamDescription = (doc: HtmlDocument | undefined): boolean =>
  doc !== undefined &&
  Arr.some(find(doc, "input, select, textarea"), (element) =>
    exactNonEmptyAttr(element, "toolparamdescription"),
  );

// ── 4.1 WebMCP API (25 points) ──────────────────────────────────────────────

const declarativeForm = (doc: HtmlDocument | undefined, explainer: boolean): Checkpoint => ({
  id: "4.1",
  name: "WebMCP Declarative API",
  status: "pass",
  score: 25,
  max_score: 25,
  details: explainer
    ? "The form uses tool annotations from the WebMCP explainer."
    : hasCurrentToolParamDescription(doc)
      ? "Found current WebMCP declarative tool annotations (toolname/tooldescription attributes on form elements). Inputs include parameter descriptions (toolparamdescription) for richer agent context."
      : "Found current WebMCP declarative tool annotations (toolname/tooldescription attributes on form elements).",
  details_bindings: null,
  recommendation: null,
  why: explainer ? explainerNote : declarativeWhy,
  code_example: null,
  references: webmcpReferences,
});

const imperativeTool = (
  html: string,
  explainer: boolean,
  receiverIface: WebMcpInterface | "adapter",
): Checkpoint => {
  const adapter = knownAdapter(html);
  const inlineCall =
    receiverIface === "window.toolManager"
      ? "window.toolManager.registerTool"
      : "document.modelContext.registerTool";
  return {
    id: "4.1",
    name: "WebMCP API",
    status: "pass",
    score: 25,
    max_score: 25,
    details:
      adapter === undefined
        ? `Found current WebMCP Imperative API usage in inline scripts (${inlineCall}).`
        : explainer
          ? adapterDetails
          : `Found a source signature for ${adapter}. Runtime tool registration and task execution were not verified.`,
    recommendation: null,
    why: "WebMCP is the W3C proposal for exposing website functionality directly to AI agents. The Imperative API lets sites register tools programmatically via JavaScript.",
    code_example: null,
    references: webmcpReferences,
  };
};

const imperativeRecommendation = "Register tools with document.modelContext.registerTool().";
const guidance = {
  explainer: {
    legacyWhy: explainerNote,
    missingWhy: explainerNote,
    legacyFix: imperativeRecommendation,
    missingFix: imperativeRecommendation,
  },
  legacy: {
    legacyWhy:
      "Current WebMCP exposes website functionality through declarative form attributes or document.modelContext.registerTool(). Legacy signals do not register current-conformant tools.",
    missingWhy: declarativeWhy,
    legacyFix:
      "Use toolname and tooldescription attributes, or register tools with document.modelContext.registerTool().",
    missingFix:
      "Implement WebMCP with toolname and tooldescription attributes, or register tools with document.modelContext.registerTool().",
  },
};

const inspectSource = (
  html: string,
  doc: HtmlDocument | undefined,
  explainer: boolean,
  executeRule: CheckerRules["webMcpExecute"],
): Checkpoint => {
  const copy = explainer ? guidance.explainer : guidance.legacy;
  if (isCurrentDeclarative(doc)) {
    return declarativeForm(doc, explainer);
  }
  const status = imperativeStatus(html, executeRule);
  if (status.kind === "valid") {
    return imperativeTool(html, explainer, status.interface);
  }
  if (status.kind === "invalid") {
    return {
      id: "4.1",
      name: "WebMCP API",
      status: "partial",
      score: 10,
      max_score: 25,
      reason_code: "webmcp_tool_definition_invalid",
      observed: { source: "inline" },
      details:
        "Found current WebMCP registerTool usage, but missing required or statically verifiable name, description, execute, or inputSchema fields.",
      recommendation:
        "Register a complete tool with a valid name, non-empty description, execute callback, and object inputSchema when provided.",
      why: "A registerTool call only exposes a usable WebMCP tool when its required definition satisfies the current API contract.",
      code_example:
        'document.modelContext.registerTool({ name: "search", description: "Search products", inputSchema: { type: "object" }, execute: async (input) => ({ results: [] }) });',
      references: webmcpReferences,
    };
  }
  const legacyAttributes = hasLegacyToolAttributes(doc);
  if (legacyAttributes || hasLegacyImperativeApi(html)) {
    const signal = legacyAttributes ? "hyphenated tool annotations" : "imperative API syntax";
    return {
      id: "4.1",
      name: "WebMCP Declarative API",
      status: "partial",
      score: 15,
      max_score: 25,
      reason_code: "webmcp_legacy_syntax",
      observed: { source: "inline", legacy_signal: signal },
      details: `Found Legacy WebMCP ${signal}, but no current WebMCP API usage.`,
      recommendation: copy.legacyFix,
      why: copy.legacyWhy,
      code_example: webmcpExample,
      references: webmcpReferences,
    };
  }
  return {
    id: "4.1",
    name: "WebMCP Declarative API",
    status: "fail",
    score: 0,
    max_score: 25,
    reason_code: "webmcp_missing",
    observed: {},
    details: "No WebMCP signals found.",
    recommendation: copy.missingFix,
    why: copy.missingWhy,
    code_example: webmcpExample,
    references: webmcpReferences,
  };
};

/** `declarative/2`: 4.1 from the page source, with the static verification scope. */
export const webMcpDeclarative = (
  html: string,
  doc: HtmlDocument | undefined,
  explainer = false,
  executeRule: CheckerRules["webMcpExecute"] = "property",
): Checkpoint => ({
  ...inspectSource(html, doc, explainer, executeRule),
  evidence: {
    verification_scope: "static_source_inspection",
    tools_executed: false,
    task_success: "unknown",
  },
});

/** The result of the external script scan (`external_js/2`). */
export type ExternalJs =
  | "adapter"
  | "current"
  | "current_tool_manager"
  | "invalid"
  | "legacy"
  | "none";

const externalPassDetails = (external: "adapter" | "current" | "current_tool_manager"): string => {
  switch (external) {
    case "adapter":
      return adapterDetails;
    case "current":
      return "Found current WebMCP Imperative API usage in external JavaScript (document.modelContext.registerTool).";
    case "current_tool_manager":
      return "Found current WebMCP Imperative API usage in external JavaScript (window.toolManager.registerTool).";
    default: {
      const exhaustive: never = external;
      return exhaustive;
    }
  }
};

/** `merge_external_js/2`: 4.1 with the evidence of the same-origin scripts. */
export const mergeExternalJs = (checkpoint: Checkpoint, external: ExternalJs): Checkpoint => {
  if (
    (external === "current" || external === "current_tool_manager" || external === "adapter") &&
    checkpoint.status !== "pass"
  ) {
    return {
      ...checkpoint,
      status: "pass",
      score: 25,
      reason_code: null,
      observed: {},
      details: externalPassDetails(external),
      recommendation: null,
    };
  }
  if (external === "legacy" && checkpoint.status === "fail") {
    return {
      ...checkpoint,
      status: "partial",
      score: 15,
      reason_code: "webmcp_legacy_syntax",
      observed: { source: "external_js" },
      details: "Found Legacy WebMCP syntax in external JavaScript, but no current API usage.",
    };
  }
  if (external === "invalid" && checkpoint.status === "fail") {
    return {
      ...checkpoint,
      status: "partial",
      score: 10,
      reason_code: "webmcp_tool_definition_invalid",
      observed: { source: "external_js" },
      details:
        "Found current WebMCP registerTool usage in external JavaScript, but it is missing required or statically verifiable tool definition fields.",
      recommendation:
        "Register a statically verifiable tool with a valid name, non-empty description, execute callback, and object inputSchema when provided.",
    };
  }
  return checkpoint;
};

// ── External scripts ────────────────────────────────────────────────────────

const isWordCharacter = (character: string | undefined): boolean =>
  character !== undefined && /^[A-Za-z0-9_]$/.test(character);

const isAsciiSpaceCharacter = (character: string | undefined): boolean =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\v" ||
  character === "\f" ||
  character === "\r";

const isQuote = (character: string | undefined): boolean => character === '"' || character === "'";

interface SrcCandidate {
  /** The index of `s` in `src`. */
  readonly start: number;
  /** The captured value, or `undefined` when the rest of the pattern fails. */
  readonly value: string | undefined;
  /** The index after the `>` that ends the match. */
  readonly end: number;
}

const skipSpaces = (html: string, from: number): number => {
  let index = from;
  while (isAsciiSpaceCharacter(html[index])) {
    index += 1;
  }
  return index;
};

/** The index of the first quote at or after `from`, or the text length. */
const nextQuote = (html: string, from: number): number => {
  let index = from;
  while (index < html.length && !isQuote(html[index])) {
    index += 1;
  }
  return index;
};

/**
 * `\s*=\s*["']([^"']+)["']` after `src`: the bounds of the value, or
 * `undefined` when the pattern fails.
 */
const quotedValue = (
  html: string,
  afterSrc: number,
): { readonly start: number; readonly end: number } | undefined => {
  const equals = skipSpaces(html, afterSrc);
  if (html[equals] !== "=") {
    return undefined;
  }
  const quote = skipSpaces(html, equals + 1);
  if (!isQuote(html[quote])) {
    return undefined;
  }
  const end = nextQuote(html, quote + 1);
  return end === quote + 1 || end >= html.length ? undefined : { start: quote + 1, end };
};

/**
 * The rest of the pattern after `<script\b[^>]*`:
 * `\bsrc\s*=\s*["']([^"']+)["'][^>]*>`, from a `src` at `start`. `nextGt`
 * gives the first `>` at or after an index.
 */
const matchSrc = (html: string, start: number, nextGt: (from: number) => number): SrcCandidate => {
  const value = quotedValue(html, start + 3);
  const gt = value === undefined ? -1 : nextGt(value.end + 1);
  return value === undefined || gt === -1
    ? { start, value: undefined, end: -1 }
    : { start, value: Str.slice(html, value.start, value.end), end: gt + 1 };
};

const srcPattern = /src/gi;
const gtPattern = />/g;
const scriptStartPattern = /<script(?![A-Za-z0-9_])/gi;

/**
 * The first `>` at or after an index, for calls with indexes that do not go
 * down. Each call reads only text after the previous result, so all calls
 * together read the text once.
 */
const forwardGtFinder = (html: string): ((from: number) => number) => {
  let cachedFrom = -1;
  let cached = -1;
  return (from) => {
    if (cachedFrom === -1 || from < cachedFrom || (cached !== -1 && from > cached)) {
      cached = indexFrom(gtPattern, html, from);
      cachedFrom = from;
    }
    return cached;
  };
};

/** Every `src` at a word boundary, with the result of the rest of the pattern. */
const srcCandidates = (html: string): ReadonlyArray<SrcCandidate> => {
  const valueGt = forwardGtFinder(html);
  const candidates: Array<SrcCandidate> = [];
  for (const match of Str.matchAll(html, srcPattern)) {
    const start = match.index ?? 0;
    if (!isWordCharacter(html[start - 1])) {
      candidates.push(matchSrc(html, start, valueGt));
    }
  }
  return candidates;
};

/** The index of the last successful candidate at or before each index, or -1. */
const lastSuccessIndexes = (candidates: ReadonlyArray<SrcCandidate>): ReadonlyArray<number> => {
  const indexes: Array<number> = [];
  for (const [index, candidate] of candidates.entries()) {
    indexes.push(candidate.value === undefined ? (indexes[index - 1] ?? -1) : index);
  }
  return indexes;
};

/** The number of candidates that start before `end`, from a count that does not go down. */
const candidatesBelow = (
  candidates: ReadonlyArray<SrcCandidate>,
  from: number,
  end: number,
): number => {
  let below = from;
  while ((candidates[below]?.start ?? end) < end) {
    below += 1;
  }
  return below;
};

/** The index of the next `<script` tag name at or after `from`, or -1. */
const scriptStart = (html: string, from: number): number =>
  from >= html.length ? -1 : indexFrom(scriptStartPattern, html, from);

/**
 * The `src` values of `Regex.scan(~r/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/is, html)`.
 *
 * The greedy `[^>]*` stops before the first `>` after `<script`, and the
 * engine then tries the last `src` in that region first. The rest of the
 * pattern after a `src` does not depend on the tag, so the scan evaluates
 * each `src` one time. The values of two candidates never overlap, so the
 * whole scan is linear.
 */
export const scriptSources = (html: string): ReadonlyArray<string> => {
  const candidates = srcCandidates(html);
  const lastSuccess = lastSuccessIndexes(candidates);
  const tagGt = forwardGtFinder(html);
  const sources: Array<string> = [];
  let position = 0;
  let below = 0;
  for (
    let tagStart = scriptStart(html, position);
    tagStart !== -1;
    tagStart = scriptStart(html, position)
  ) {
    const gt = tagGt(tagStart + 7);
    below = candidatesBelow(candidates, below, gt === -1 ? html.length : gt);
    const best = candidates[lastSuccess[below - 1] ?? -1];
    if (best?.value !== undefined && best.start >= tagStart + 7) {
      sources.push(best.value);
      position = best.end;
    } else {
      position = tagStart + 1;
    }
  }
  return sources;
};

/** The WebMCP scripts first, at most five. */
const firstScripts = (urls: ReadonlyArray<string>): ReadonlyArray<string> => {
  const priority = Arr.filter(urls, (url) => priorityScriptPattern.test(url));
  const other = Arr.filter(urls, (url) => !priorityScriptPattern.test(url));
  return Arr.take([...priority, ...other], maxExternalScripts);
};

const resolveElixirScriptUrl = (src: string, baseUrl: string): string =>
  parseUri(src).host === undefined ? baseUrl + src : src;

/** `script_urls/2`: same-origin `<script src>` URLs, the WebMCP ones first, at most five. */
export const scriptUrls = (html: string, baseUrl: string): ReadonlyArray<string> =>
  firstScripts(
    Arr.filter(
      Arr.map(scriptSources(html), (src) => resolveElixirScriptUrl(src, baseUrl)),
      (url) => sameOrigin(url, baseUrl),
    ),
  );

/**
 * The script types that hold data and not a program: JSON, an import map,
 * speculation rules, a template or plain text (a script that waits for
 * consent). An unknown type stays: a loader such as Rocket Loader changes the
 * type and runs the script later.
 */
const dataBlockType =
  /^(?:[a-z]+\/(?:[a-z.-]+\+)?json|importmap|speculationrules|text\/(?:plain|html|template|(?:x|ng)-[a-z-]*))$/iu;

/** A browser does not fetch the source of a data block, or of a classic `nomodule` script. */
const isFetchedScript = (script: HtmlElement): boolean => {
  const type = trim(getAttribute(script, "type") ?? "");
  return (
    !dataBlockType.test(type) &&
    (getAttribute(script, "nomodule") === undefined || /^module$/iu.test(type))
  );
};

/**
 * Same-origin `<script src>` URLs of the parsed page, the WebMCP ones first,
 * at most five. Each source resolves against the base URL of the page, as a
 * browser resolves it. Scripts and base elements inside a `<template>` do not
 * run, so they do not count. An empty source, a source that does not
 * resolve, a data block and a repeated URL are left out. A browser fetches a
 * script when it reads the element, so a base element changes only the
 * scripts after it.
 */
export const documentScriptUrls = (doc: HtmlDocument, pageUrl: string): ReadonlyArray<string> => {
  const pageOrigin = URL.parse(pageUrl)?.origin;
  const live = filterOut(doc, "template");
  let base: string | undefined;
  const seen = new Set<string>();
  const urls: Array<string> = [];
  for (const element of find(live, "base[href], script[src]")) {
    if (element.tag === "base") {
      base ??= documentBaseUrl([element], pageUrl);
      continue;
    }
    if (!isFetchedScript(element)) {
      continue;
    }
    const url = resolveUrlAttribute(getAttribute(element, "src") ?? "", base ?? pageUrl);
    const key = url === undefined ? undefined : `${url.origin}${url.pathname}${url.search}`;
    if (url !== undefined && key !== undefined && url.origin === pageOrigin && !seen.has(key)) {
      seen.add(key);
      urls.push(key);
    }
  }
  return firstScripts(urls);
};

/** The classification after one more script: a current result ends the scan. */
const classifyScript = (
  content: string,
  previous: ExternalJs,
  explainer: boolean,
  executeRule: CheckerRules["webMcpExecute"],
): ExternalJs => {
  const imperative = imperativeStatus(content, executeRule);
  if (imperative.kind === "valid") {
    if (explainer && knownAdapter(content) !== undefined) {
      return "adapter";
    }
    return imperative.interface === "window.toolManager" ? "current_tool_manager" : "current";
  }
  if (imperative.kind === "invalid") {
    return previous === "legacy" ? "legacy" : "invalid";
  }
  return hasLegacyImperativeApi(content) ? "legacy" : previous;
};

/**
 * The first 500 000 bytes of a script with a 2xx response, or `undefined`.
 * The same-origin rule applies to the URL in the page. After a redirect to
 * another origin, a browser still runs a classic script. It runs a module
 * script, or a script with `crossorigin`, only when that origin allows it
 * (CORS). The scanner does not check that.
 */
const scriptContent = (url: string): Probe<string | undefined> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const response = yield* Effect.result(fetcher.fetchText(url));
    if (Result.isFailure(response)) {
      return undefined;
    }
    const { body, status } = response.success;
    return Number.isInteger(status) && status >= 200 && status <= 299
      ? takeBytes(body, maxJsCheckBytes)
      : undefined;
  });

/** `external_js/2`: fetches the scripts and classifies current or legacy WebMCP syntax. */
export const externalJs = (
  urls: ReadonlyArray<string>,
  explainer = false,
  executeRule: CheckerRules["webMcpExecute"] = "property",
): Probe<ExternalJs> =>
  Effect.gen(function* () {
    let result: ExternalJs = "none";
    for (const url of urls) {
      const content = yield* scriptContent(url);
      result =
        content === undefined ? result : classifyScript(content, result, explainer, executeRule);
      if (result === "current" || result === "current_tool_manager" || result === "adapter") {
        return result;
      }
    }
    return result;
  });

// ── 4.7 Declarative Form Quality (20 points) ────────────────────────────────

/** The counts that 4.7 scores. */
interface FormCounts {
  readonly total: number;
  readonly validNames: number;
  readonly uniqueNames: number;
  readonly goodDescriptions: number;
  readonly totalFields: number;
  readonly withName: number;
  readonly withLabel: number;
  readonly withParamDescription: number;
}

const countWhere = <A>(items: ReadonlyArray<A>, predicate: (item: A) => boolean): number =>
  Arr.filter(items, predicate).length;

const formCounts = (annotated: ReturnType<typeof extractForms>): FormCounts => {
  const fields = Arr.flatMap(annotated, (form) => form.fields);
  return {
    total: annotated.length,
    validNames: countWhere(annotated, (form) => isValidToolName(form.tool_name)),
    uniqueNames: new Set(Arr.map(annotated, (form) => form.tool_name)).size,
    goodDescriptions: countWhere(
      annotated,
      (form) => form.tool_description !== undefined && length(form.tool_description) >= 10,
    ),
    totalFields: fields.length,
    withName: countWhere(fields, (field) => field.name !== undefined && field.name !== ""),
    withLabel: countWhere(fields, (field) => field.has_label),
    withParamDescription: countWhere(fields, (field) => field.tool_param_description !== undefined),
  };
};

/** The points of 4.7: names 5, descriptions 5, field names 3, labels 3, parameter descriptions 4. */
const formScores = (counts: FormCounts) => {
  const allFields = (count: number): boolean =>
    counts.totalFields > 0 && count === counts.totalFields;
  const someParams = counts.withParamDescription > 0 ? 2 : 0;
  return {
    names: counts.validNames === counts.total && counts.uniqueNames === counts.total ? 5 : 0,
    descriptions: counts.goodDescriptions === counts.total ? 5 : 0,
    fieldNames: allFields(counts.withName) ? 3 : 0,
    labels: allFields(counts.withLabel) ? 3 : 0,
    params: allFields(counts.withParamDescription) ? 4 : someParams,
  };
};

const formIssues = (
  counts: FormCounts,
  scores: ReturnType<typeof formScores>,
): ReadonlyArray<string> => {
  const hasFields = counts.totalFields > 0;
  const checks: ReadonlyArray<readonly [boolean, string]> = [
    [
      counts.validNames !== counts.total,
      "tool names must use 1 to 128 ASCII letters, digits, dots, hyphens, or underscores",
    ],
    [counts.uniqueNames !== counts.total, "duplicate tool names"],
    [scores.descriptions === 0, "tool descriptions shorter than 10 chars"],
    [scores.fieldNames === 0 && hasFields, "fields missing name attribute"],
    [scores.labels === 0 && hasFields, "fields missing associated labels"],
    [scores.params === 0 && hasFields, "no toolparamdescription on inputs"],
  ];
  return Arr.map(
    Arr.filter(checks, ([failed]) => failed),
    ([, issue]) => issue,
  );
};

const scoreStatus = (score: number, full: number): "pass" | "partial" | "fail" => {
  if (score === full) {
    return "pass";
  }
  return score > 0 ? "partial" : "fail";
};

const formQualityCheckpoint = (counts: FormCounts): Checkpoint => {
  const scores = formScores(counts);
  const score =
    scores.names + scores.descriptions + scores.fieldNames + scores.labels + scores.params;
  const issues = formIssues(counts, scores);
  const status = scoreStatus(score, 20);
  const total = String(counts.total);
  return {
    id: "4.7",
    name: "Declarative Form Quality",
    status,
    score,
    max_score: 20,
    reason_code: reasonCode(status, "webmcp_form_annotations_weak"),
    observed: { forms: counts.total, score, issues: [...issues] },
    ...(issues.length === 0
      ? {
          details:
            "All %{total} declarative forms have valid tool names, descriptions, labelled fields, and parameter descriptions.",
          details_bindings: { total },
        }
      : {
          details: "Checked %{total} annotated form(s): %{issues}.",
          details_bindings: { total, issues: Arr.join(issues, ", ") },
        }),
    recommendation:
      status === "pass"
        ? null
        : "Use a unique 1 to 128 character WebMCP toolname, add a descriptive tooldescription, give every field a name and label, and add toolparamdescription to inputs.",
    why: "High-quality declarative annotations help AI agents understand form purpose, field semantics, and expected input - reducing errors and improving tool invocation accuracy.",
    code_example:
      '<form toolname="search_products" tooldescription="Search products by keyword and category">\n  <label for="q">Query</label>\n  <input id="q" name="q" type="text" toolparamdescription="Search keywords">\n</form>',
    references: webmcpReferences,
  };
};

const formQuality = (doc: HtmlDocument | undefined, current: boolean): Checkpoint => {
  const currentForms =
    doc === undefined || !current ? [] : Arr.filter(find(doc, "form"), isCurrentWebmcpElement);
  const annotated = extractForms([
    { kind: "element", tag: "div", attributes: [], children: currentForms },
  ]);
  return annotated.length === 0
    ? skipCheckpoint("4.7", "Declarative Form Quality", 0)
    : formQualityCheckpoint(formCounts(annotated));
};

// ── 4.9 Interactive Surface Coverage (20 points) ────────────────────────────

/** The points of one surface type: all covered, some covered, none covered. */
const coverageScore = (covered: number, total: number, full: number, some: number): number => {
  if (total === 0 || covered === 0) {
    return 0;
  }
  return covered === total ? full : some;
};

/** Covered and total surfaces per type. */
interface SurfaceCounts {
  readonly forms: readonly [number, number];
  readonly search: readonly [number, number];
  readonly actions: readonly [number, number];
  readonly filters: readonly [number, number];
}

const surfaceCounts = (doc: HtmlDocument): SurfaceCounts => {
  const interactive = filterOut(
    filterOut(doc, "template, script, style, noscript, [hidden]"),
    "[inert]",
  );
  const forms = extractForms(interactive);
  const search = detectSearchInputs(interactive);
  const actions = detectActionButtons(interactive);
  const filters = detectFilterControls(interactive);
  return {
    forms: [
      countWhere(forms, (form) => form.node !== undefined && isCurrentWebmcpElement(form.node)),
      forms.length,
    ],
    search: [countWhere(search, (input) => input.has_tool_name), search.length],
    actions: [countWhere(actions, (button) => button.has_tool_name), actions.length],
    filters: [countWhere(filters, (control) => control.has_tool_name), filters.length],
  };
};

/** The score of 4.9, scaled to 20 over the surface types that the page has. */
const coveragePoints = (counts: SurfaceCounts, ratio: number): number => {
  const [annotatedForms, totalForms] = counts.forms;
  const formScore =
    annotatedForms > 0 && annotatedForms < totalForms
      ? round((6 * annotatedForms) / totalForms)
      : coverageScore(annotatedForms, totalForms, 6, 0);
  const rawScore =
    formScore +
    coverageScore(...counts.search, 4, 2) +
    coverageScore(...counts.actions, 4, 2) +
    coverageScore(...counts.filters, 3, 1) +
    (ratio >= 0.5 ? 3 : 0);
  const applicable = (total: number, points: number): number => (total > 0 ? points : 0);
  const applicableMax =
    applicable(totalForms, 6) +
    applicable(counts.search[1], 4) +
    applicable(counts.actions[1], 4) +
    applicable(counts.filters[1], 3) +
    3;
  return round((rawScore / applicableMax) * 20);
};

const coverageStatus = (ratio: number): "pass" | "partial" | "fail" => {
  if (ratio >= 0.75) {
    return "pass";
  }
  return ratio >= 0.25 ? "partial" : "fail";
};

const coverageCheckpoint = (
  counts: SurfaceCounts,
  covered: number,
  surfaces: number,
): Checkpoint => {
  const ratio = covered / surfaces;
  const status = coverageStatus(ratio);
  const pct = round(ratio * 100);
  return {
    id: "4.9",
    name: "Interactive Surface Coverage",
    status,
    score: coveragePoints(counts, ratio),
    max_score: 20,
    reason_code: reasonCode(status, "webmcp_surface_coverage_low"),
    observed: { covered, surfaces, coverage_percent: pct },
    details:
      "%{total_covered}/%{total_surfaces} interactive surfaces covered by WebMCP tool annotations (%{pct}%). Forms: %{annotated_forms}/%{total_forms}, Search: %{covered_search}/%{search_total}, Actions: %{covered_buttons}/%{action_total}, Filters: %{covered_filters}/%{filter_total}.",
    details_bindings: {
      total_covered: String(covered),
      total_surfaces: String(surfaces),
      pct: String(pct),
      annotated_forms: String(counts.forms[0]),
      total_forms: String(counts.forms[1]),
      covered_search: String(counts.search[0]),
      search_total: String(counts.search[1]),
      covered_buttons: String(counts.actions[0]),
      action_total: String(counts.actions[1]),
      covered_filters: String(counts.filters[0]),
      filter_total: String(counts.filters[1]),
    },
    recommendation:
      status === "pass"
        ? null
        : "Add toolname and tooldescription attributes to uncovered forms and interactive elements to increase agent coverage.",
    why: "Higher coverage of interactive surfaces with WebMCP annotations means AI agents can perform more actions on your site without screen scraping or brittle heuristics.",
    code_example: null,
    references: webmcpReferences,
  };
};

const surfaceCoverage = (doc: HtmlDocument | undefined): Checkpoint => {
  const counts = doc === undefined ? undefined : surfaceCounts(doc);
  const all =
    counts === undefined ? [] : [counts.forms, counts.search, counts.actions, counts.filters];
  const surfaces = Arr.reduce(all, 0, (sum, [, total]) => sum + total);
  const covered = Arr.reduce(all, 0, (sum, [count]) => sum + count);
  return counts === undefined || surfaces === 0
    ? skipCheckpoint("4.9", "Interactive Surface Coverage", 0)
    : coverageCheckpoint(counts, covered, surfaces);
};

/** `quality/2`: 4.7 and 4.9. */
export const webMcpQuality = (
  doc: HtmlDocument | undefined,
  current: boolean,
): readonly [Checkpoint, Checkpoint] => [formQuality(doc, current), surfaceCoverage(doc)];
