/**
 * 5.10 Tool Definition Security and 5.11 Auto-submit Risk Assessment. Both
 * skip with a maximum of 0 when the page has no tool definitions or forms.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { type Checkpoint, type CheckpointStatus, reasonCode } from "../../checkpoint.ts";
import { downcase, length, round, trim } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";
import { type Message, detailsOf, message } from "../../messages.ts";
import { type Form, isRiskyForm, scanSensitiveData } from "../../html-analyzer.ts";
import { asciiSpace } from "../../regex.ts";
import { parseUri } from "../../uri.ts";
import type { CheckerRules } from "../../checker-rules.ts";
import { type Registration, registrations } from "../../webmcp-registrations.ts";
import { points } from "./definitions.ts";
import { headerValue } from "./headers.ts";

/** `skip_checkpoint/2`. */
const skipCheckpoint = (id: string, name: string): Checkpoint => ({
  id,
  name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Skipped - no tool definitions found.",
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});

const webmcpReference = {
  title: "WebMCP W3C Proposal",
  url: "https://webmachinelearning.github.io/webmcp/",
};

/** `non_empty_attr?/2`: an attribute with this exact name whose trimmed value is not empty and not the name. */
const nonEmptyAttribute = (form: Form, name: string): boolean =>
  Arr.some(form.node?.attributes ?? [], ([key, value]) => {
    if (key !== name) {
      return false;
    }
    const trimmed = trim(value);
    return trimmed !== "" && trimmed !== name;
  });

/** `current_webmcp_form?/1`: the current `toolname` and `tooldescription` attributes, both filled. */
const isCurrentWebmcpForm = (form: Form): boolean =>
  nonEmptyAttribute(form, "toolname") && nonEmptyAttribute(form, "tooldescription");

/** `potentially_trustworthy_origin?/1`. */
const isTrustworthyOrigin = (origin: string): boolean => {
  const uri = parseUri(origin);
  if (uri.scheme === "https") {
    return uri.host !== undefined;
  }
  return (
    uri.scheme === "http" &&
    (uri.host === "localhost" || uri.host === "127.0.0.1" || uri.host === "::1")
  );
};

// `(?:^|[,;]\s*)tools\s*=\s*(?:\*|\(\s*\*\s*\))` with the `i` flag. Each start is the
// header start or one `,` or `;`, and its whitespace run ends at the next character: linear.
const broadToolsPolicy = new RegExp(
  `(?:^|[,;]${asciiSpace}*)tools${asciiSpace}*=${asciiSpace}*(?:\\*|\\(${asciiSpace}*\\*${asciiSpace}*\\))`,
  "i",
);

const isBroadToolsPolicy = (headers: Headers): boolean =>
  broadToolsPolicy.test(headerValue(headers, "permissions-policy") ?? "");

// The ASCII whitespace of PCRE without the `u` flag, plus `_` and `-`.
const nameSeparator = /[_\-\t\n\v\f\r ]+/;

interface Definition {
  readonly name: string | null | undefined;
  readonly description: string | null | undefined;
}

/** A definition is consistent when one name word of 3 or more characters occurs in the description. */
const isConsistent = (definition: Definition): boolean => {
  const words = Arr.filter(
    Str.split(definition.name ?? "", nameSeparator),
    (word) => length(word) > 2,
  );
  const description = downcase(definition.description ?? "");
  return words.length === 0 || Arr.some(words, (word) => Str.includes(description, downcase(word)));
};

const formText = (form: Form): string =>
  `${form.tool_name ?? ""} ${form.tool_description ?? ""} ${Arr.join(
    Arr.map(form.fields, (field) => `${field.name ?? ""} ${field.tool_param_description ?? ""}`),
    " ",
  )}`;

const toolText = (tool: Registration): string => `${tool.name ?? ""} ${tool.description ?? ""}`;

const isBoolean = (value: boolean | null): boolean => typeof value === "boolean";

const hasExplicitTrustAnnotations = (tool: Registration): boolean =>
  (isBoolean(tool.read_only_hint) && isBoolean(tool.untrusted_content_hint)) ||
  (tool.effect_hint !== null && tool.output_trust_hint !== null);

/** The counts that 5.10 scores. */
interface ToolFacts {
  readonly total: number;
  readonly consistent: number;
  readonly imperative: number;
  readonly annotated: number;
  readonly signalled: number;
  readonly insecureOrigins: number;
  readonly broadPermissions: boolean;
  readonly sensitivePatterns: ReadonlyArray<string>;
}

const toolFacts = (
  forms: ReadonlyArray<Form>,
  tools: ReadonlyArray<Registration>,
  headers: Headers,
): ToolFacts => {
  const definitions: ReadonlyArray<Definition> = [
    ...Arr.map(forms, (form) => ({ name: form.tool_name, description: form.tool_description })),
    ...Arr.map(tools, (tool) => ({ name: tool.name, description: tool.description })),
  ];
  const allText = `${Arr.join(Arr.map(forms, formText), " ")} ${Arr.join(Arr.map(tools, toolText), " ")}`;
  return {
    total: definitions.length,
    consistent: Arr.filter(definitions, isConsistent).length,
    imperative: tools.length,
    annotated: Arr.filter(tools, hasExplicitTrustAnnotations).length,
    signalled: Arr.filter(tools, (tool) => tool.registration_signal).length,
    insecureOrigins: Arr.filter(
      Arr.flatMap(tools, (tool) => tool.exposed_to),
      (origin) => !isTrustworthyOrigin(origin),
    ).length,
    broadPermissions: isBroadToolsPolicy(headers),
    sensitivePatterns: Arr.map(scanSensitiveData(allText), (match) => match.pattern),
  };
};

/** Every item of a non-empty set passes. */
const allOf = (passing: number, total: number): boolean => total > 0 && passing === total;

interface ToolScores {
  readonly sensitive: number;
  readonly consistency: number;
  readonly scope: number;
  readonly annotation: number;
  readonly lifecycle: number;
}

const toolPoints = points.toolDefinitions;

const toolScores = (facts: ToolFacts): ToolScores => ({
  sensitive: facts.sensitivePatterns.length === 0 ? toolPoints.noSensitiveData : 0,
  consistency: allOf(facts.consistent, facts.total) ? toolPoints.consistentIntent : 0,
  scope: facts.insecureOrigins === 0 && !facts.broadPermissions ? toolPoints.safeScope : 0,
  annotation: allOf(facts.annotated, facts.imperative) ? toolPoints.trustAnnotations : 0,
  lifecycle: allOf(facts.signalled, facts.imperative) ? toolPoints.lifecycleSignal : 0,
});

/** The issues of 5.10 in the order of the Elixir checker: a test and the issue text. */
const issueRules: ReadonlyArray<
  readonly [(facts: ToolFacts, scores: ToolScores) => boolean, (facts: ToolFacts) => string]
> = [
  [
    (facts) => facts.sensitivePatterns.length > 0,
    (facts) => `sensitive data found (${Arr.join(facts.sensitivePatterns, ", ")})`,
  ],
  [
    (facts, scores) => scores.consistency === 0 && facts.total > 0,
    () => "tool name/description inconsistency",
  ],
  [
    (facts, scores) => facts.imperative > 0 && scores.annotation === 0,
    () => "imperative tools missing explicit trust annotations",
  ],
  [
    (facts, scores) => facts.imperative > 0 && scores.lifecycle === 0,
    () => "imperative tools missing registration AbortSignal lifecycle",
  ],
  [(facts) => facts.insecureOrigins > 0, () => "insecure exposedTo origins"],
  [(facts) => facts.broadPermissions, () => "Permissions-Policy exposes tools to every origin"],
];

/** The score on 10: the imperative checks apply only to imperative tools. */
const toolScore = (facts: ToolFacts, scores: ToolScores): number => {
  const raw =
    scores.sensitive + scores.consistency + scores.scope + scores.annotation + scores.lifecycle;
  return round(
    (raw / (facts.imperative > 0 ? toolPoints.max : toolPoints.declarativeMax)) * toolPoints.max,
  );
};

const scoreStatus = (score: number): CheckpointStatus =>
  score === toolPoints.max ? "pass" : score > 0 ? "partial" : "fail";

const toolDetails = (total: number, issues: ReadonlyArray<string>): Message =>
  issues.length === 0
    ? message(
        "All %{total} tool definition(s) pass security checks: no sensitive data, consistent intent, explicit trust metadata where supported, and safe origin exposure.",
        { total: String(total) },
      )
    : message("Checked %{total} tool definition(s): %{issues}.", {
        total: String(total),
        issues: Arr.join(issues, ", "),
      });

/** 5.10 Tool Definition Security (10 points, conditional). */
export const checkToolDefinitionSecurity = (
  forms: ReadonlyArray<Form>,
  rawHtml: string,
  headers: Headers,
  executeRule: CheckerRules["webMcpExecute"] = "property",
): Checkpoint => {
  const annotatedForms = Arr.filter(forms, isCurrentWebmcpForm);
  const tools = Arr.filter(registrations(rawHtml, executeRule), (tool) => tool.valid);
  if (annotatedForms.length === 0 && tools.length === 0) {
    return skipCheckpoint("5.10", "Tool Definition Security");
  }
  const facts = toolFacts(annotatedForms, tools, headers);
  const scores = toolScores(facts);
  const issues = Arr.flatMap(issueRules, ([applies, text]) =>
    applies(facts, scores) ? [text(facts)] : [],
  );
  const score = toolScore(facts, scores);
  const status = scoreStatus(score);
  return {
    id: "5.10",
    name: "Tool Definition Security",
    status,
    score,
    max_score: toolPoints.max,
    reason_code: reasonCode(status, "tool_definition_security_issues"),
    observed: { tools: facts.total, issues },
    ...detailsOf(toolDetails(facts.total, issues)),
    recommendation:
      status === "pass"
        ? null
        : "Remove sensitive data, align names with descriptions, add explicit readOnlyHint and untrustedContentHint values to imperative tools, use an AbortSignal for registration lifecycle, and keep tool exposure on trustworthy origins.",
    why: "Tool definitions are visible to AI agents and may be cached or logged. Explicit trust metadata, bounded origin exposure, and lifecycle cancellation help agents invoke tools safely.",
    code_example:
      'const controller = new AbortController();\ndocument.modelContext.registerTool({\n  name: "search-products",\n  description: "Search products by keyword",\n  annotations: { readOnlyHint: true, untrustedContentHint: true },\n  execute: async ({ query }, { signal }) => search(query, { signal })\n}, { signal: controller.signal });',
    references: [
      webmcpReference,
      {
        title: "OWASP Sensitive Data Exposure",
        url: "https://owasp.org/www-project-web-security-testing-guide/",
      },
    ],
  };
};

const autosubmitWhy =
  "The toolautosubmit attribute allows AI agents to submit forms without user confirmation. This is safe for search/filter forms but risky for payment, account deletion, or password forms.";

/** A risky form with a password type or a field name with `card` or `password`. */
const hasPasswordOrCard = (form: Form): boolean =>
  Arr.some(form.fields, (field) => {
    const name = downcase(field.name ?? "");
    return (
      field.type === "password" || Str.includes(name, "card") || Str.includes(name, "password")
    );
  });

/** 5.11 Auto-submit Risk Assessment (10 points, conditional). */
export const checkAutosubmitRisk = (forms: ReadonlyArray<Form>): Checkpoint => {
  if (forms.length === 0) {
    return skipCheckpoint("5.11", "Auto-submit Risk Assessment");
  }
  const autoSubmit = Arr.filter(forms, (form) => form.tool_auto_submit);
  if (autoSubmit.length === 0) {
    return {
      id: "5.11",
      name: "Auto-submit Risk Assessment",
      status: "pass",
      score: points.autoSubmit.max,
      max_score: points.autoSubmit.max,
      details: "No forms with current toolautosubmit annotations found. Safe by default.",
      recommendation: null,
      why: autosubmitWhy,
      code_example: null,
      references: [webmcpReference],
    };
  }
  const risky = Arr.filter(autoSubmit, isRiskyForm);
  if (Arr.some(risky, hasPasswordOrCard)) {
    return {
      id: "5.11",
      name: "Auto-submit Risk Assessment",
      status: "fail",
      score: 0,
      max_score: points.autoSubmit.max,
      reason_code: "auto_submit_sensitive_form",
      observed: { risky_forms: risky.length },
      details:
        "Auto-submit enabled on forms with password or credit card inputs. This is a security risk.",
      recommendation:
        "Remove toolautosubmit from forms that handle sensitive data (passwords, credit cards, payments).",
      why: "The toolautosubmit attribute allows AI agents to submit forms without user confirmation. Forms with sensitive inputs should never auto-submit.",
      code_example: null,
      references: [webmcpReference],
    };
  }
  if (risky.length > 0) {
    return {
      id: "5.11",
      name: "Auto-submit Risk Assessment",
      status: "partial",
      score: points.autoSubmit.riskyForm,
      max_score: points.autoSubmit.max,
      reason_code: "auto_submit_risky_form",
      observed: { risky_forms: risky.length },
      details:
        "Auto-submit enabled on %{count} form(s) with risky actions (payment, delete, account). Consider adding user confirmation.",
      details_bindings: { count: String(risky.length) },
      recommendation:
        "Review forms with toolautosubmit that perform destructive or financial actions. Consider removing auto-submit or adding confirmation steps.",
      why: autosubmitWhy,
      code_example: null,
      references: [webmcpReference],
    };
  }
  return {
    id: "5.11",
    name: "Auto-submit Risk Assessment",
    status: "pass",
    score: points.autoSubmit.max,
    max_score: points.autoSubmit.max,
    details: "Auto-submit enabled on %{count} form(s), all appear safe (search/filter only).",
    details_bindings: { count: String(autoSubmit.length) },
    recommendation: null,
    why: autosubmitWhy,
    code_example: null,
    references: [webmcpReference],
  };
};
