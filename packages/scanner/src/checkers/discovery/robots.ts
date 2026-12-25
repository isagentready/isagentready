/**
 * Checkpoints 1.1 (robots.txt present) and 1.2 (AI crawler directives) of
 * `DiscoveryChecker`, and the robots.txt helpers that the other checkpoints
 * share.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { type CheckerRules, notMeasuredCheckpoint, probeFaultOf } from "../../checker-rules.ts";
import type { Checkpoint } from "../../checkpoint.ts";
import { type FetchError, inspectReason, pageFailure } from "../../fetch-errors.ts";
import { robotsFailureTexts } from "./plain-texts.ts";
import type { TextResult } from "../../fetcher.ts";
import {
  effectiveRobotRule,
  type RobotBlocks,
  type RobotRule,
  effectiveRobotAccess,
  effectiveDisallowTest,
  maxRobotMatchOctets,
  parseRobotsBlocks,
  parseRobotsRecord,
  robotGroupForAgent,
  robotsLines,
  type RobotsReading,
} from "../../helpers.ts";
import { sameOrigin } from "../../origin.ts";
import { newUri } from "../../uri.ts";
import { asciiSpace } from "../../regex.ts";
import { byteSize, trim } from "../../elixir.ts";
import type { Fetched } from "./fetch.ts";
import { isHtmlErrorPage, jsonObjectOf, mediaType } from "./text.ts";
import { discoveryPoints } from "./points.ts";

/** `@ai_user_agents`: the AI crawler product tokens that the scanner evaluates. */
export const aiUserAgents: ReadonlyArray<string> = [
  "GPTBot",
  "Google-Extended",
  "ChatGPT-User",
  "ClaudeBot",
  "Amazonbot",
  "Claude-User",
  "Bytespider",
  "CCBot",
  "PerplexityBot",
  "Applebot-Extended",
  "meta-externalagent",
  "Claude-SearchBot",
  "OAI-SearchBot",
];

const trainingAgents: ReadonlyArray<string> = [
  "GPTBot",
  "Google-Extended",
  "ClaudeBot",
  "Bytespider",
  "CCBot",
  "Applebot-Extended",
  "meta-externalagent",
];

/** `(@ai_user_agents -- @training_agents) ++ ["*", "Perplexity-User"]`. */
const readinessAgents: ReadonlyArray<string> = [
  ...Arr.filter(aiUserAgents, (agent) => !Arr.contains(trainingAgents, agent)),
  "*",
  "Perplexity-User",
];

const textPlain = (contentType: string): boolean => mediaType(contentType) === "text/plain";

/** `extract_robots_body/1`: a 200 text/plain body that is not an HTML page, else `null`. */
export const robotsBody = (result: Fetched<TextResult>): string | null =>
  result.ok &&
  result.value.status === 200 &&
  textPlain(result.value.content_type) &&
  !isHtmlErrorPage(result.value.body)
    ? result.value.body
    : null;

/**
 * The body of robots.txt under a 1.1 rule: Elixir reads only a 200
 * text/plain body; RFC 9309 (section 2.2.2) lets crawlers parse any 2xx
 * body that is no HTML page, whatever its media type.
 */
export const robotsBodyUnder = (
  result: Fetched<TextResult>,
  rule: CheckerRules["robotsTxt"],
): string | null => {
  switch (rule) {
    case "elixir":
      return robotsBody(result);
    case "rfc9309":
      return result.ok &&
        result.value.status >= 200 &&
        result.value.status <= 299 &&
        !isHtmlErrorPage(result.value.body)
        ? result.value.body
        : null;
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** True for a body without a rule: only blank lines and comments (an empty robots.txt). */
const isEmptyPolicy = (body: string): boolean =>
  Arr.every(robotsLines(body, "rfc9309"), (line) => {
    const content = trim(Str.split(line, "#")[0] ?? "");
    return content === "";
  });

// ── 1.1 robots.txt present ────────────────────────────────────────────────

const robotsWhy =
  "robots.txt is the standard for telling crawlers what they can access. Search crawlers and training crawlers have separate policies; training opt-outs do not prevent agent readiness.";
const robotsRefs = [
  {
    title: "Google robots.txt specification",
    url: "https://developers.google.com/search/docs/crawling-indexing/robots/intro",
  },
  { title: "RFC 9309 - Robots Exclusion Protocol", url: "https://www.rfc-editor.org/rfc/rfc9309" },
];

const robotsCodeExample = (domain: string): string => `# /robots.txt
User-agent: *
Allow: /

# Allow AI crawlers explicitly
User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Google-Extended
Allow: /

Sitemap: https://${domain}/sitemap.xml`;

const robotsBase = {
  id: "1.1",
  name: "robots.txt present",
  why: robotsWhy,
  references: robotsRefs,
};

const robotsContentFail = (
  domain: string,
  robotsUrl: string,
  reasonCode: string,
  details: string,
  recommendation: string,
): Checkpoint => ({
  ...robotsBase,
  status: "fail",
  score: 0,
  max_score: discoveryPoints["1.1"].max,
  reason_code: reasonCode,
  observed: { url: robotsUrl },
  details,
  recommendation,
  code_example: robotsCodeExample(domain),
});

const uncertainRobots = (
  details: string,
  bindings: Readonly<Record<string, string>>,
  domain: string,
  recommendation = "Retry the robots.txt check and confirm the server returns a stable text/plain response.",
): Checkpoint => ({
  ...robotsBase,
  status: "partial",
  score: discoveryPoints["1.1"].partial,
  max_score: discoveryPoints["1.1"].max,
  reason_code: "robots_txt_inconclusive",
  observed: bindings,
  details,
  details_bindings: bindings,
  recommendation,
  code_example: robotsCodeExample(domain),
});

const robotsFound = (
  response: TextResult,
  baseUrl: string,
  domain: string,
  reading: RobotsReading,
): Checkpoint => {
  const robotsUrl = `${baseUrl}/robots.txt`;
  if (!textPlain(response.content_type)) {
    return {
      ...robotsBase,
      status: "fail",
      score: 0,
      max_score: discoveryPoints["1.1"].max,
      reason_code: "robots_txt_wrong_content_type",
      observed: { url: robotsUrl, content_type: response.content_type },
      details: "robots.txt returned non-text/plain content type: %{content_type}",
      details_bindings: { content_type: response.content_type },
      recommendation: "Ensure your web server serves /robots.txt with Content-Type: text/plain.",
      code_example: robotsCodeExample(domain),
    };
  }
  if (isHtmlErrorPage(response.body)) {
    return robotsContentFail(
      domain,
      robotsUrl,
      "robots_txt_html_error_page",
      "robots.txt returned an HTML error page instead of valid robots.txt content.",
      "Configure your web server to serve a valid robots.txt file at /robots.txt.",
    );
  }
  if (parseRobotsBlocks(response.body, reading).size === 0) {
    return robotsContentFail(
      domain,
      robotsUrl,
      "robots_txt_no_user_agent_group",
      "robots.txt does not contain a parseable user-agent group.",
      "Add at least one valid User-agent group with RFC 9309 Allow or Disallow rules.",
    );
  }
  return {
    ...robotsBase,
    status: "pass",
    score: discoveryPoints["1.1"].max,
    max_score: discoveryPoints["1.1"].max,
    details: "Valid robots.txt found at %{url}.",
    details_bindings: { url: robotsUrl },
    recommendation: null,
    code_example: null,
  };
};

const isClientError = (status: number): boolean =>
  Number.isInteger(status) && status >= 400 && status <= 499;

const isSuccess = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

/**
 * 1.1 under RFC 9309 (`robotsTxt: "rfc9309"`): a 2xx robots.txt with
 * groups passes, a wrong media type is partial (section 2.2.2 lets crawlers
 * parse it anyway), a 2xx body that is no robots.txt file fails with
 * `robots_txt_not_a_policy`.
 */
const robotsFoundRfc9309 = (response: TextResult, baseUrl: string, domain: string): Checkpoint => {
  if (!isHtmlErrorPage(response.body) && isEmptyPolicy(response.body)) {
    // RFC 9309: a file without rules allows every crawler, as a missing file does.
    return {
      ...robotsBase,
      status: "pass",
      score: discoveryPoints["1.1"].max,
      max_score: discoveryPoints["1.1"].max,
      details: "robots.txt at %{url} has no rules, so RFC 9309 allows every crawler.",
      details_bindings: { url: `${baseUrl}/robots.txt` },
      recommendation: null,
      code_example: null,
    };
  }
  const robotsUrl = `${baseUrl}/robots.txt`;
  if (isHtmlErrorPage(response.body)) {
    return robotsContentFail(
      domain,
      robotsUrl,
      "robots_txt_not_a_policy",
      "robots.txt returned a page that is not a robots.txt file, for example an HTML or challenge page.",
      "Serve a plain robots.txt file at /robots.txt to every crawler, also behind a CDN or WAF.",
    );
  }
  const found = robotsFound(
    { ...response, content_type: "text/plain" },
    baseUrl,
    domain,
    "rfc9309",
  );
  if (found.status !== "pass" || textPlain(response.content_type)) {
    return found;
  }
  return {
    ...found,
    status: "partial",
    score: discoveryPoints["1.1"].partial,
    reason_code: "robots_txt_wrong_content_type",
    observed: { url: robotsUrl, content_type: response.content_type },
    details:
      trim(response.content_type) === ""
        ? "robots.txt has valid groups, but the Content-Type header is missing or empty. Crawlers parse it anyway."
        : "robots.txt has valid groups, but its content type is %{content_type}; crawlers parse it anyway.",
    details_bindings: { content_type: response.content_type },
    recommendation: "Ensure your web server serves /robots.txt with Content-Type: text/plain.",
    code_example: robotsCodeExample(domain),
  };
};

/** 1.1 under RFC 9309: the status rules of sections 2.3.1.3 and 2.3.1.4. */
const checkRobotsTxtRfc9309 = (
  response: TextResult,
  baseUrl: string,
  domain: string,
): Checkpoint => {
  const status = response.status;
  if (isSuccess(status)) {
    return robotsFoundRfc9309(response, baseUrl, domain);
  }
  if (isClientError(status)) {
    return {
      ...robotsBase,
      status: "pass",
      score: discoveryPoints["1.1"].max,
      max_score: discoveryPoints["1.1"].max,
      observed: { http_status: status },
      details:
        "robots.txt is unavailable (HTTP %{status}); RFC 9309 allows every crawler when the file is unavailable.",
      details_bindings: { status: String(status) },
      recommendation: null,
      code_example: null,
    };
  }
  if (status >= 500) {
    return {
      ...robotsBase,
      status: "fail",
      score: 0,
      max_score: discoveryPoints["1.1"].max,
      reason_code: "robots_txt_server_error",
      observed: { http_status: status },
      details:
        "robots.txt returned HTTP %{status}; RFC 9309 tells crawlers to assume a complete disallow.",
      details_bindings: { status: String(status) },
      recommendation:
        "Make /robots.txt answer with HTTP 200 or a 4xx status, never a server error.",
      code_example: robotsCodeExample(domain),
    };
  }
  return checkRobotsTxtElixir(response, baseUrl, domain);
};

/** 1.1 without a response: the text names the cause under `evidenceTexts: "plain"`. */
const failedRobots = (
  error: FetchError,
  domain: string,
  texts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const reason = inspectReason(error);
  if (texts === "elixir") {
    return uncertainRobots("Fetching robots.txt was inconclusive: %{reason}.", { reason }, domain);
  }
  const { bodyLimit, cause } = pageFailure(error);
  const text = robotsFailureTexts[cause];
  return {
    ...uncertainRobots(text.details, { reason }, domain, text.recommendation),
    details_bindings: { reason, ...(bodyLimit === null ? {} : { limit: String(bodyLimit) }) },
  };
};

/** `check_robots_txt/3`: checkpoint 1.1 under the rule of the version. */
export const checkRobotsTxt = (
  result: Fetched<TextResult>,
  baseUrl: string,
  domain: string,
  rule: CheckerRules["robotsTxt"] = "elixir",
  texts: CheckerRules["evidenceTexts"] = "elixir",
): Checkpoint => {
  // A transport error is partial under every rule.
  if (!result.ok) {
    return failedRobots(result.error, domain, texts);
  }
  switch (rule) {
    case "elixir":
      return checkRobotsTxtElixir(result.value, baseUrl, domain);
    case "rfc9309":
      return checkRobotsTxtRfc9309(result.value, baseUrl, domain);
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** `check_robots_txt/3` of Elixir for a response: checkpoint 1.1. */
const checkRobotsTxtElixir = (
  response: TextResult,
  baseUrl: string,
  domain: string,
): Checkpoint => {
  const status = response.status;
  if (status === 200) {
    return robotsFound(response, baseUrl, domain, "elixir");
  }
  if (isClientError(status)) {
    return {
      ...robotsBase,
      status: "skip",
      score: 0,
      max_score: 0,
      details:
        "robots.txt is unavailable (HTTP %{status}); RFC 9309 allows crawling when the file is unavailable.",
      details_bindings: { status: String(status) },
      recommendation: null,
      code_example: null,
    };
  }
  if (status >= 500) {
    return uncertainRobots(
      "robots.txt returned HTTP %{status}.",
      { status: String(status) },
      domain,
    );
  }
  return {
    ...robotsBase,
    status: "fail",
    score: 0,
    max_score: discoveryPoints["1.1"].max,
    reason_code: "robots_txt_missing",
    observed: { http_status: status },
    details: "robots.txt returned HTTP %{status}.",
    details_bindings: { status: String(status) },
    recommendation: "Create a robots.txt file at the root of your website.",
    code_example: robotsCodeExample(domain),
  };
};

// ── 1.2 AI crawler directives ─────────────────────────────────────────────

const crawlersWhy =
  "robots.txt determines which paths crawlers may fetch. This checkpoint measures effective crawl access for common AI user agents; it does not infer training consent.";
const crawlersRefs = [
  {
    title: "Google robots.txt specification",
    url: "https://developers.google.com/search/docs/crawling-indexing/robots/intro",
  },
  { title: "RFC 9309 - Robots Exclusion Protocol", url: "https://www.rfc-editor.org/rfc/rfc9309" },
  { title: "OpenAI crawlers and user agents", url: "https://developers.openai.com/api/docs/bots" },
];
const crawlersCodeExample = `# Cover current and future agents with the default policy.
User-agent: *
Allow: /

# Training opt-outs do not block search or user-initiated fetching.
User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /`;

interface AgentClasses {
  readonly allowed: ReadonlyArray<string>;
  readonly disallowed: ReadonlyArray<string>;
  readonly restricted: ReadonlyArray<string>;
}

/** The class of a crawler that can fetch the root or the page: restricted on some path, or allowed. */
const restrictionClass = (
  rules: ReadonlyArray<RobotRule>,
  reading: RobotsReading,
): "restricted" | "allowed" => {
  const isEffective = effectiveDisallowTest(rules, reading);
  const targeted = Arr.some(
    rules,
    ([directive, pattern]) => directive === "disallow" && isEffective(pattern),
  );
  return targeted ? "restricted" : "allowed";
};

/** `classify_agent_rules/6`: disallowed at the root, restricted on some path, or allowed. */
const siteClass = (rules: ReadonlyArray<RobotRule>, reading: RobotsReading): keyof AgentClasses =>
  effectiveRobotAccess(rules, "/", reading) === "disallow"
    ? "disallowed"
    : restrictionClass(rules, reading);

/** `classify_ai_agents/2`. The fourth list (not mentioned) is always empty in Elixir. */
const classifyAgents = (
  blocks: RobotBlocks,
  agents: ReadonlyArray<string>,
  classOf: (rules: ReadonlyArray<RobotRule>) => keyof AgentClasses,
): AgentClasses => {
  const classes = Arr.map(
    agents,
    (agent) => [agent, classOf(robotGroupForAgent(blocks, agent)[1])] as const,
  );
  const of = (kind: keyof AgentClasses): ReadonlyArray<string> =>
    Arr.map(
      Arr.filter(classes, ([, value]) => value === kind),
      ([agent]) => agent,
    );
  return { allowed: of("allowed"), disallowed: of("disallowed"), restricted: of("restricted") };
};

const crawlerCheckpoint = (
  status: "pass" | "partial" | "fail" | "skip",
  score: number,
  details: string,
  fields: Partial<Checkpoint>,
): Checkpoint => ({
  id: "1.2",
  name: "AI crawler directives",
  status,
  score,
  max_score: discoveryPoints["1.2"].max,
  reason_code: null,
  observed: {},
  details,
  why: crawlersWhy,
  references: crawlersRefs,
  ...fields,
});

const joined = (values: ReadonlyArray<string>): string => Arr.join(values, ", ");

const mixedCheckpoint = (classes: AgentClasses): Checkpoint => {
  const { allowed, disallowed, restricted } = classes;
  const restrictedText =
    restricted.length > 0
      ? {
          details:
            "Mixed AI crawler policies. Effective access: %{allowed}. Disallowed: %{disallowed}. Partially restricted (%{restricted_count}): %{restricted}.",
          bindings: { restricted_count: String(restricted.length), restricted: joined(restricted) },
        }
      : {
          details:
            "Mixed AI crawler policies. Effective access: %{allowed}. Disallowed: %{disallowed}.",
          bindings: {},
        };
  return crawlerCheckpoint("fail", 0, restrictedText.details, {
    reason_code: "ai_crawlers_some_disallowed",
    observed: { allowed, disallowed, restricted },
    details_bindings: {
      disallowed: joined(disallowed),
      ...restrictedText.bindings,
      allowed: allowed.length === 0 ? "none" : joined(allowed),
    },
    recommendation:
      "%{disallowed_count} AI crawlers are blocked. Consider allowing them to improve AI discoverability.",
    recommendation_bindings: { disallowed_count: String(disallowed.length) },
    code_example: crawlersCodeExample,
  });
};

/**
 * The most rules of one group that the 1.2 rule `crawlerPaths:
 * "linked_paths"` reads. Above it the rule keeps the conservative result
 * (covered), so a hostile robots.txt cannot make the check slow.
 */
export const linkedPathRuleLimit = 5_000;

/**
 * The most matcher work of the 1.2 rule for one robots.txt: the sum of
 * pattern length times path length over every full match. Above it the rule
 * keeps the conservative result (covered). A rule that starts with `*`
 * matches every path, so the rule limit alone does not bound the work.
 */
export const linkedPathWorkBudget = 10_000_000;

/** The reading of one robots.txt and the matcher work that the check can still do for it. */
export interface WorkBudget {
  readonly reading: RobotsReading;
  left: number;
}

/** The budget of one check of one robots.txt. */
export const newWorkBudget = (reading: RobotsReading): WorkBudget => ({
  reading,
  left: linkedPathWorkBudget,
});

/** The first character of a rule path that is not literal ASCII text. */
const notLiteral = /[*$%\u0080-\uffff]/;

/** The literal start of a rule path: the part before the first `*`, `$`, `%` or non-ASCII character. */
const literalPrefix = (pattern: string): string => {
  const end = Str.search(pattern, notLiteral);
  return Option.isSome(end) ? Str.slice(pattern, 0, end.value) : pattern;
};

/** A rule with its literal start. */
type PrefixedRule = readonly [RobotRule, string];

/**
 * A linked path that robots.txt disallows for an agent, with the rule that
 * decides it. Both are `null` when a limit decides: the rule limit of a group
 * or the work budget (the conservative result).
 */
export type CoveredPath = {
  readonly path: string | null;
  readonly rule: string | null;
};

/** The result of a limit: covered, without a known path or rule. */
const coveredByLimit: CoveredPath = { path: null, rule: null };

/** One percent-encoded ASCII character. The group keeps it in the result of a split. */
const encodedAscii = /(%[0-7][0-9a-f])/i;

/**
 * The path with its percent-encoded ASCII characters decoded, only to select
 * rules. The matcher normalizes octets (RFC 9309, section 2.2.2), so
 * `/%6Eews` can match a rule that starts with `/news`. It keeps a reserved
 * character such as `%2F` encoded, so the selection can hold a rule that does
 * not match, but it never drops a rule that matches.
 */
const selectionPath = (path: string): string =>
  Arr.join(
    Arr.map(Str.split(path, encodedAscii), (part, index) =>
      index % 2 === 1 ? String.fromCharCode(Number.parseInt(Str.slice(part, 1), 16)) : part,
    ),
    "",
  );

/**
 * The covered path when the rules disallow `path`, else `undefined`. A rule
 * can match only a path that starts with its literal start, so the matcher
 * reads only those rules. Each match takes its work from the budget; past the
 * budget the path counts as covered (the conservative result).
 */
const coversPath = (
  rules: ReadonlyArray<PrefixedRule>,
  path: string,
  budget: WorkBudget,
): CoveredPath | undefined => {
  const selection = selectionPath(path);
  const candidates = Arr.flatMap(rules, ([rule, prefix]) =>
    Str.startsWith(selection, prefix) ? [rule] : [],
  );
  budget.left -= Arr.reduce(
    candidates,
    0,
    (total, [, pattern]) => total + pattern.length * (path.length + 1),
  );
  if (budget.left < 0) {
    return coveredByLimit;
  }
  const [directive, pattern] = effectiveRobotRule(candidates, path, budget.reading);
  return directive === "disallow" && pattern !== null
    ? { path, rule: `disallow ${pattern}` }
    : undefined;
};

/** A path of the evidence, cut at the path limit of the policy evidence. */
const shortened = (path: string): string =>
  path.length <= policyPathLimit ? path : `${Str.slice(path, 0, policyPathLimit)}...`;

/**
 * The homepage and its same-origin links, for the 1.2 rule
 * `crawlerPaths: "linked_paths"`: `covered` gives the first of these paths
 * that robots.txt disallows for the agent, or `undefined`.
 */
export interface LinkedPaths {
  readonly count: number;
  readonly covered: (agent: string) => CoveredPath | undefined;
}

/** The first of `paths` that the rules disallow, in link order. */
const firstCoveredPath = (
  rules: ReadonlyArray<PrefixedRule>,
  paths: ReadonlyArray<string>,
  budget: WorkBudget,
): CoveredPath | undefined => {
  for (const path of paths) {
    const found = coversPath(rules, path, budget);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
};

/** One decision for each key, for example a group of rules that many crawlers follow. */
export const decideOnce = <K, A>(decide: (key: K) => A): ((key: K) => A) => {
  const decided = new Map<K, { readonly value: A }>();
  return (key) => {
    const known = decided.get(key) ?? { value: decide(key) };
    decided.set(key, known);
    return known.value;
  };
};

/** The first of `paths` that a group disallows, within the rule limit and the work budget. */
const coveredByGroup = (
  rules: ReadonlyArray<RobotRule>,
  paths: ReadonlyArray<string>,
  budget: WorkBudget,
): CoveredPath | undefined =>
  rules.length > linkedPathRuleLimit
    ? coveredByLimit
    : firstCoveredPath(
        Arr.map(rules, (rule): PrefixedRule => [rule, literalPrefix(rule[1])]),
        paths,
        budget,
      );

/** The access of a crawler to a page. A limit gives `unknown`. */
export type PageAccess = "allow" | "disallow" | "unknown";

/**
 * The access of a group to the paths of a page target: `disallow` when a rule
 * blocks one of them. The matcher reads no path above its octet limit and
 * calls it allowed, so such a path gives `unknown` here.
 */
export const pageAccess = (
  rules: ReadonlyArray<RobotRule>,
  paths: ReadonlyArray<string>,
  budget: WorkBudget,
): PageAccess => {
  const readable = Arr.filter(paths, (path) => byteSize(path) <= maxRobotMatchOctets);
  const covered = coveredByGroup(rules, readable, budget);
  if (isMatched(covered)) {
    return "disallow";
  }
  return covered === undefined && (readable.length === paths.length || rules.length === 0)
    ? "allow"
    : "unknown";
};

/** The class of a crawler for each access to a page. Without a known access it counts as restricted. */
const pageClass = (
  rules: ReadonlyArray<RobotRule>,
  access: PageAccess,
  reading: RobotsReading,
): keyof AgentClasses => {
  switch (access) {
    case "allow":
      return restrictionClass(rules, reading);
    case "disallow":
      return "disallowed";
    case "unknown":
      return "restricted";
    default: {
      const exhaustive: never = access;
      return exhaustive;
    }
  }
};

/** The evidence of one covered path: the crawlers that follow the covering group. */
type CoveredEvidence = CoveredPath & { readonly agents: ReadonlyArray<string> };

/**
 * The covered paths of `agents`, one entry per full path and rule. The
 * entries group before the path and the rule are shortened, so two paths
 * with the same start stay two entries.
 */
const coveredEvidence = (
  agents: ReadonlyArray<string>,
  linked: LinkedPaths,
): ReadonlyArray<CoveredEvidence> => {
  // The key holds both values; a path never holds a line break.
  const entries = new Map<string, CoveredEvidence>();
  for (const agent of agents) {
    const covered = linked.covered(agent);
    if (covered !== undefined) {
      const key = `${covered.path ?? ""}\n${covered.rule ?? ""}`;
      const known = entries.get(key);
      entries.set(key, { ...covered, agents: [...(known?.agents ?? []), agent] });
    }
  }
  return Arr.map([...entries.values()], (entry) => ({
    path: entry.path === null ? null : shortened(entry.path),
    rule: entry.rule === null ? null : shortened(entry.rule),
    agents: entry.agents,
  }));
};

/** True when a rule decides the covered path, false when a limit decides it. */
const isMatched = (covered: CoveredPath | undefined): boolean =>
  covered !== undefined && covered.path !== null;

/** The agents that a rule blocks and the agents that a limit decides. */
const splitCovering = (
  covering: ReadonlyArray<string>,
  linked: LinkedPaths,
): { readonly matched: ReadonlyArray<string>; readonly limited: ReadonlyArray<string> } => {
  const matched = Arr.filter(covering, (agent) => isMatched(linked.covered(agent)));
  const limited = Arr.filter(covering, (agent) => !isMatched(linked.covered(agent)));
  return { matched, limited };
};

/**
 * 1.2 under `crawlerPaths: "linked_paths"`: a path restriction counts only
 * for an agent whose disallowed paths cover the homepage or a page that it
 * links.
 */
const linkedRestriction = (
  classes: AgentClasses,
  linked: LinkedPaths,
  texts: CrawlerTexts,
): Checkpoint => {
  const evidence = coveredEvidence(classes.restricted, linked);
  const covering = Arr.filter(classes.restricted, (agent) => linked.covered(agent) !== undefined);
  return covering.length === 0
    ? crawlerCheckpoint("pass", discoveryPoints["1.2"].max, texts.uncovered, {
        observed: { restricted: classes.restricted, linked_paths: linked.count },
        recommendation: null,
        code_example: null,
      })
    : linkedPartial(covering, splitCovering(covering, linked), evidence, texts);
};

/** The details of the partial result: which agents a rule blocks, and which the scan counts without a confirmed page. */
const partialDetails = (
  matched: ReadonlyArray<string>,
  limited: ReadonlyArray<string>,
  texts: CrawlerTexts,
): string => {
  if (matched.length === 0) {
    return "Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.";
  }
  return limited.length === 0 ? texts.covered : texts.coveredAndLimited;
};

/**
 * The partial result of 1.2 under the linked path rule. It names a covered
 * page and the rule that blocks it. `Allow: /` does not lift a longer
 * `Disallow` rule (RFC 9309: the most specific rule wins), so the advice is
 * to check the rule, not to add `Allow: /`. An agent that a limit decides
 * counts as restricted, but the text does not say that a rule blocks it.
 */
const linkedPartial = (
  restricted: ReadonlyArray<string>,
  agents: { readonly matched: ReadonlyArray<string>; readonly limited: ReadonlyArray<string> },
  evidence: ReadonlyArray<CoveredEvidence>,
  texts: CrawlerTexts,
): Checkpoint => {
  const { matched, limited } = agents;
  const example = Arr.findFirst(evidence, (entry) => entry.path !== null && entry.rule !== null);
  const path = Option.match(example, { onNone: () => "", onSome: (entry) => entry.path ?? "" });
  const rule = Option.match(example, { onNone: () => "", onSome: (entry) => entry.rule ?? "" });
  return crawlerCheckpoint(
    "partial",
    discoveryPoints["1.2"].partial,
    partialDetails(matched, limited, texts),
    {
      reason_code: "ai_crawlers_path_restricted",
      observed: { restricted, not_mentioned: [], covered_paths: evidence },
      code_example: crawlersCodeExample,
      details_bindings: {
        ...(matched.length === 0
          ? {}
          : {
              restricted_count: String(matched.length),
              restricted: joined(matched),
              example_path: path,
            }),
        ...(limited.length === 0
          ? {}
          : { limited_count: String(limited.length), limited: joined(limited) }),
      },
      ...(matched.length === 0
        ? { recommendation: "Check that robots.txt allows the pages that AI agents need." }
        : {
            recommendation:
              'Check that robots.txt allows the pages that AI agents need. The rule "%{example_rule}" blocks %{example_path}.',
            recommendation_bindings: { example_rule: rule, example_path: path },
          }),
    },
  );
};

/**
 * The mixed result of 1.2 under the linked path rule: some crawlers are
 * disallowed at the root, or at the page of a page target. A path restriction
 * counts only when it covers a linked page; the other crawlers have full
 * access.
 */
const linkedMixed = (
  classes: AgentClasses,
  linked: LinkedPaths,
  texts: CrawlerTexts,
): Checkpoint => {
  const covering = Arr.filter(classes.restricted, (agent) => linked.covered(agent) !== undefined);
  const free = [
    ...classes.allowed,
    ...Arr.filter(classes.restricted, (agent) => !Arr.contains(covering, agent)),
  ];
  const allowed = Arr.filter(readinessAgents, (agent) => Arr.contains(free, agent));
  const { matched, limited } = splitCovering(covering, linked);
  const key = `${allowed.length > 0 ? "a" : ""}${matched.length > 0 ? "r" : ""}${limited.length > 0 ? "u" : ""}`;
  return crawlerCheckpoint("fail", 0, texts.mixed[key] ?? texts.mixed["a"] ?? "", {
    reason_code: "ai_crawlers_some_disallowed",
    observed: {
      allowed,
      disallowed: classes.disallowed,
      restricted: covering,
      covered_paths: coveredEvidence(covering, linked),
    },
    details_bindings: {
      disallowed: joined(classes.disallowed),
      ...(allowed.length === 0 ? {} : { allowed: joined(allowed) }),
      ...(matched.length === 0
        ? {}
        : { restricted_count: String(matched.length), restricted: joined(matched) }),
      ...(limited.length === 0
        ? {}
        : { limited_count: String(limited.length), limited: joined(limited) }),
    },
    recommendation:
      "%{disallowed_count} AI crawlers are blocked. Consider allowing them to improve AI discoverability.",
    recommendation_bindings: { disallowed_count: String(classes.disallowed.length) },
    code_example: crawlersCodeExample,
  });
};

/**
 * The details of the mixed result, by the lists that are present: "a" for
 * full access, "r" for a confirmed blocked page, "u" for restricted without a
 * confirmed page. One list is always present: not every agent is disallowed.
 */
const mixedTexts: Readonly<Record<string, string>> = {
  a: "Some AI crawlers are disallowed at the root: %{disallowed}. Full access: %{allowed}.",
  ar: "Some AI crawlers are disallowed at the root: %{disallowed}. Full access: %{allowed}. Blocked from the homepage or a linked page (%{restricted_count}): %{restricted}.",
  au: "Some AI crawlers are disallowed at the root: %{disallowed}. Full access: %{allowed}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  aru: "Some AI crawlers are disallowed at the root: %{disallowed}. Full access: %{allowed}. Blocked from the homepage or a linked page (%{restricted_count}): %{restricted}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  r: "Some AI crawlers are disallowed at the root: %{disallowed}. Blocked from the homepage or a linked page (%{restricted_count}): %{restricted}.",
  u: "Some AI crawlers are disallowed at the root: %{disallowed}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  ru: "Some AI crawlers are disallowed at the root: %{disallowed}. Blocked from the homepage or a linked page (%{restricted_count}): %{restricted}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
};

/** The mixed texts of a page target: some crawlers cannot fetch the page. */
const pageMixedTexts: Readonly<Record<string, string>> = {
  a: "Some AI crawlers cannot fetch this page: %{disallowed}. Full access: %{allowed}.",
  ar: "Some AI crawlers cannot fetch this page: %{disallowed}. Full access: %{allowed}. Blocked from a linked page (%{restricted_count}): %{restricted}.",
  au: "Some AI crawlers cannot fetch this page: %{disallowed}. Full access: %{allowed}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  aru: "Some AI crawlers cannot fetch this page: %{disallowed}. Full access: %{allowed}. Blocked from a linked page (%{restricted_count}): %{restricted}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  r: "Some AI crawlers cannot fetch this page: %{disallowed}. Blocked from a linked page (%{restricted_count}): %{restricted}.",
  u: "Some AI crawlers cannot fetch this page: %{disallowed}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  ru: "Some AI crawlers cannot fetch this page: %{disallowed}. Blocked from a linked page (%{restricted_count}): %{restricted}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
};

/** The texts of 1.2 that name what the crawlers can or cannot fetch. */
interface CrawlerTexts {
  readonly allDisallowed: string;
  /** No restriction covers the page or a linked page. */
  readonly uncovered: string;
  readonly covered: string;
  readonly coveredAndLimited: string;
  readonly mixed: Readonly<Record<string, string>>;
}

const siteCrawlerTexts: CrawlerTexts = {
  allDisallowed: "All AI crawlers are explicitly disallowed: %{disallowed}.",
  uncovered:
    "AI crawlers have path restrictions, but none covers the homepage or a page that it links.",
  covered:
    "AI crawlers that cannot fetch the homepage or a page that it links (%{restricted_count}): %{restricted}. Example: %{example_path}.",
  coveredAndLimited:
    "AI crawlers that cannot fetch the homepage or a page that it links (%{restricted_count}): %{restricted}. Example: %{example_path}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  mixed: mixedTexts,
};

/** A restricted crawler can fetch the page itself, so the texts name the linked pages only. */
const pageCrawlerTexts: CrawlerTexts = {
  allDisallowed: "No evaluated AI crawler can fetch this page: %{disallowed}.",
  uncovered:
    "AI crawlers have path restrictions, but none covers this page or a page that it links.",
  covered:
    "AI crawlers that cannot fetch a page that this page links (%{restricted_count}): %{restricted}. Example: %{example_path}.",
  coveredAndLimited:
    "AI crawlers that cannot fetch a page that this page links (%{restricted_count}): %{restricted}. Example: %{example_path}. Counted as restricted without a confirmed blocked page (%{limited_count}): %{limited}.",
  mixed: pageMixedTexts,
};

const directiveCheckpoint = (
  classes: AgentClasses,
  linked: LinkedPaths | null,
  texts: CrawlerTexts,
): Checkpoint => {
  const { allowed, disallowed, restricted } = classes;
  if (allowed.length === readinessAgents.length) {
    return crawlerCheckpoint(
      "pass",
      discoveryPoints["1.2"].max,
      "All %{count} evaluated AI crawlers have effective access.",
      {
        details_bindings: { count: String(readinessAgents.length) },
        recommendation: null,
        code_example: null,
      },
    );
  }
  if (disallowed.length === readinessAgents.length) {
    return crawlerCheckpoint("fail", 0, texts.allDisallowed, {
      reason_code: "ai_crawlers_all_disallowed",
      observed: { disallowed },
      details_bindings: { disallowed: joined(disallowed) },
      recommendation:
        "Consider allowing AI crawlers to index your content by allowing search crawlers and user-initiated fetchers. Training opt-outs can remain in place.",
      code_example: crawlersCodeExample,
    });
  }
  if (disallowed.length === 0 && restricted.length === 0) {
    return crawlerCheckpoint(
      "pass",
      discoveryPoints["1.2"].max,
      "AI crawlers explicitly allowed: %{allowed}.",
      {
        details_bindings: { allowed: joined(allowed) },
        recommendation: null,
        code_example: null,
      },
    );
  }
  if (disallowed.length === 0 && linked !== null && restricted.length > 0) {
    return linkedRestriction(classes, linked, texts);
  }
  if (disallowed.length === 0) {
    return crawlerCheckpoint(
      "partial",
      discoveryPoints["1.2"].partial,
      "%{restricted_count} AI crawlers have targeted path restrictions: %{restricted}.",
      {
        reason_code: "ai_crawlers_path_restricted",
        observed: { restricted, not_mentioned: [] },
        details_bindings: {
          restricted_count: String(restricted.length),
          restricted: joined(restricted),
        },
        recommendation:
          "Some AI crawlers have partial access restrictions. Consider adding explicit Allow: / directives to signal full crawling intent.",
        code_example: crawlersCodeExample,
      },
    );
  }
  return mixedOf(classes, linked, texts);
};

/** The mixed result of 1.2: the old text, or the text of the linked path rule. */
const mixedOf = (
  classes: AgentClasses,
  linked: LinkedPaths | null,
  texts: CrawlerTexts,
): Checkpoint => (linked === null ? mixedCheckpoint(classes) : linkedMixed(classes, linked, texts));

/** The most rules of one group that 1.2 records in its evidence. */
export const policyRuleLimit = 20;

/**
 * The most rules of all groups that 1.2 records. With the path limit, the
 * groups stay inside the size limit of one checkpoint (`structureLimits`),
 * so the limit never cuts a group.
 */
export const policyRuleBudget = 30;

/** The longest rule path that 1.2 records. A longer rule counts in `rule_count` only. */
export const policyPathLimit = 64;

/**
 * One robots.txt group in the evidence of 1.2: the AI crawlers that follow
 * it and its first rules as `"<directive> <path>"`. `rule_count` counts every
 * rule of the group, so a reader sees when rules are left out.
 */
interface PolicyGroup {
  readonly user_agent: string | null;
  readonly agents: ReadonlyArray<string>;
  readonly rules: ReadonlyArray<string>;
  readonly rule_count: number;
}

/**
 * The groups that the readiness agents follow, in the order of the agents.
 * Agents that follow the same group share one entry. `user_agent` is `null`
 * for the agents that no group applies to. The groups share the rule budget
 * in their order.
 */
const policyGroups = (blocks: RobotBlocks): ReadonlyArray<PolicyGroup> => {
  const matched = Arr.map(readinessAgents, (agent) => {
    const [name, rules] = robotGroupForAgent(blocks, agent);
    return { agent, name, rules };
  });
  const names = Arr.dedupe(Arr.map(matched, (entry) => entry.name));
  let budget = policyRuleBudget;
  return Arr.flatMap(names, (name) => {
    const members = Arr.filter(matched, (entry) => entry.name === name);
    const rules = members[0]?.rules ?? [];
    const shown = Arr.take(
      Arr.filter(rules, ([, path]) => path.length <= policyPathLimit),
      Math.min(policyRuleLimit, budget),
    );
    budget -= shown.length;
    return members.length === 0
      ? []
      : [
          {
            user_agent: name,
            agents: Arr.map(members, (entry) => entry.agent),
            rules: Arr.map(shown, ([directive, path]) => `${directive} ${path}`),
            rule_count: rules.length,
          },
        ];
  });
};

/** The policy evidence of 1.2 under a rule: nothing more, or the groups. */
const policyEvidence = (
  blocks: RobotBlocks,
  rule: CheckerRules["robotsEvidence"],
): Readonly<Record<string, unknown>> => {
  switch (rule) {
    case "agent_classes":
      return {};
    case "policy_groups":
      return { policy_groups: policyGroups(blocks) };
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** `evaluate_ai_crawler_directives/1`: the readiness agents, with the training agents as evidence. */
const evaluateDirectives = (
  body: string,
  paths: ReadonlyArray<string> | null,
  evidence: CheckerRules["robotsEvidence"],
  pagePaths: ReadonlyArray<string> | null,
  reading: RobotsReading,
): Checkpoint => {
  const blocks = parseRobotsBlocks(body, reading);
  const budget = newWorkBudget(reading);
  const accessOf = decideOnce((rules: ReadonlyArray<RobotRule>) =>
    pageAccess(rules, pagePaths ?? [], budget),
  );
  const classOf = decideOnce((rules: ReadonlyArray<RobotRule>) =>
    pagePaths === null ? siteClass(rules, reading) : pageClass(rules, accessOf(rules), reading),
  );
  // The access decides the paths of the page, so they do not take work again.
  const otherPaths = Arr.filter(paths ?? [], (path) => !Arr.contains(pagePaths ?? [], path));
  const coveredOf = decideOnce((rules: ReadonlyArray<RobotRule>) =>
    pagePaths !== null && accessOf(rules) === "unknown"
      ? coveredByLimit
      : coveredByGroup(rules, otherPaths, budget),
  );
  const linked: LinkedPaths | null =
    paths === null
      ? null
      : {
          count: paths.length,
          covered: (agent) => coveredOf(robotGroupForAgent(blocks, agent)[1]),
        };
  const checkpoint = directiveCheckpoint(
    classifyAgents(blocks, readinessAgents, classOf),
    linked,
    pagePaths === null ? siteCrawlerTexts : pageCrawlerTexts,
  );
  const training = classifyAgents(blocks, trainingAgents, classOf);
  const observed = jsonObjectOf(checkpoint.observed);
  // `covered_paths` comes last: the size limit of a checkpoint cuts the last
  // fields first, so this evidence never cuts the policy groups.
  const { covered_paths: coveredPaths, ...rest } = observed;
  return {
    ...checkpoint,
    observed: {
      ...rest,
      training_disallowed: training.disallowed,
      training_restricted: training.restricted,
      evaluated_access_agents: readinessAgents,
      ...policyEvidence(blocks, evidence),
      ...(coveredPaths === undefined ? {} : { covered_paths: coveredPaths }),
    },
  };
};

const unavailablePolicy: Checkpoint = {
  id: "1.2",
  name: "AI crawler directives",
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Crawl policy could not be measured because robots.txt evidence is uncertain.",
  recommendation: "Retry the robots.txt check before drawing conclusions about crawler access.",
  why: crawlersWhy,
  code_example: crawlersCodeExample,
  references: crawlersRefs,
};

/**
 * `check_ai_crawler_directives/1`: checkpoint 1.2. `linkedPaths` holds the
 * homepage path and the paths of its same-origin links under the rule
 * `crawlerPaths: "linked_paths"`, else `null`. `pagePaths` holds the paths of
 * a page target, the requested path and the path after redirects: a crawler
 * is then disallowed when it cannot fetch one of them. Without them, a
 * crawler is disallowed when it cannot fetch the root.
 */
export const checkAiCrawlerDirectives = (
  result: Fetched<TextResult>,
  linkedPaths: ReadonlyArray<string> | null = null,
  rule: CheckerRules["robotsTxt"] = "elixir",
  evidence: CheckerRules["robotsEvidence"] = "agent_classes",
  pagePaths: ReadonlyArray<string> | null = null,
  probeTimeout: CheckerRules["probeTimeout"] = "fail",
): Checkpoint => {
  if (result.ok && isClientError(result.value.status)) {
    return crawlerCheckpoint(
      "pass",
      discoveryPoints["1.2"].max,
      "robots.txt is unavailable, so RFC 9309 permits crawlers by default.",
      { recommendation: null, code_example: null },
    );
  }
  const body = robotsBodyUnder(result, rule);
  if (body !== null) {
    return evaluateDirectives(body, linkedPaths, evidence, pagePaths, rule);
  }
  const fault = probeFaultOf(result);
  return fault === undefined
    ? unavailablePolicy
    : notMeasuredCheckpoint({ probeTimeout }, unavailablePolicy, fault);
};

// ── Sitemap directives ────────────────────────────────────────────────────

const sitemapDirective = new RegExp(`^sitemap:${asciiSpace}*`, "i");

const elixirSitemapValues = (body: string): ReadonlyArray<string> =>
  Arr.map(
    Arr.filter(Arr.map(Str.split(body, "\n"), trim), (line) => sitemapDirective.test(line)),
    (line) => trim(Str.replace(line, sitemapDirective, "")),
  );

/**
 * The `Sitemap` records, as crawlers read each line: a comment ends it, and a
 * CR ends a line too. A byte order mark before the first line does not count.
 */
const sitemapRecords = (body: string): ReadonlyArray<string> =>
  Arr.flatMap(Str.split(Str.replace(body, /^\uFEFF/, ""), /[\r\n]/), (line) => {
    const record = parseRobotsRecord(Str.split(line, "#")[0]);
    return record.kind === "record" && record.label === "sitemap" ? [record.value] : [];
  });

/** The values of the `Sitemap:` lines, in file order. */
const sitemapValues = (
  body: string | null,
  rule: CheckerRules["sitemap"],
): ReadonlyArray<string> => {
  switch (rule) {
    case "elixir":
      return elixirSitemapValues(body ?? "");
    case "protocol":
      return sitemapRecords(body ?? "");
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** The sitemap protocol limits a URL to less than 2,048 characters. */
const maxSitemapUrlLength = 2_047;

/** A full HTTP(S) URL of a sitemap, without credentials. */
const isSitemapUrl = (url: string): boolean => {
  const parsed = url.length > maxSitemapUrlLength ? undefined : newUri(url);
  return (
    parsed?.ok === true &&
    URL.canParse(url) &&
    (parsed.uri.scheme === "http" || parsed.uri.scheme === "https") &&
    (parsed.uri.host ?? "") !== "" &&
    parsed.uri.userinfo === undefined
  );
};

/** `robots_sitemap_urls/2`: the same-origin `Sitemap:` URLs of robots.txt, in order. */
export const robotsSitemapUrls = (
  baseUrl: string,
  body: string | null,
  rule: CheckerRules["sitemap"] = "elixir",
): ReadonlyArray<string> =>
  Arr.filter(sitemapValues(body, rule), (url) => url !== "" && sameOrigin(baseUrl, url));

/**
 * The `Sitemap:` URLs on another origin. The sitemap protocol permits them
 * (cross submits), but the scanner reads only the scanned origin.
 */
export const foreignSitemapUrls = (baseUrl: string, body: string | null): ReadonlyArray<string> =>
  Arr.filter(
    sitemapValues(body, "protocol"),
    (url) => isSitemapUrl(url) && !sameOrigin(baseUrl, url),
  );

/** `sitemap_urls/2`: the robots.txt sitemaps, then `/sitemap.xml` and `/sitemap_index.xml`. */
export const sitemapUrls = (
  baseUrl: string,
  body: string | null,
  rule: CheckerRules["sitemap"] = "elixir",
): ReadonlyArray<string> =>
  Arr.dedupe([
    ...robotsSitemapUrls(baseUrl, body, rule),
    `${baseUrl}/sitemap.xml`,
    `${baseUrl}/sitemap_index.xml`,
  ]);
