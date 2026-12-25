/**
 * Port of `TrainingExposureChecker`: five informational checks of how
 * exposed a site is to AI training data collection. The checks are not
 * scored.
 *
 * 1. te.1 Common Crawl presence (the scanner skips it).
 * 2. te.2 Training crawler blocking in robots.txt.
 * 3. te.3 A TDMRep declaration.
 * 4. te.4 An ai.txt policy file.
 * 5. te.5 A Web Bot Auth signature key directory.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { TrainingExposureChecker, TrainingExposureInput } from "../checker.ts";
import { homepageUrl } from "../homepage-url.ts";
import type { TrainingExposure, TrainingExposureCheck } from "../checkpoint.ts";
import { downcase, trim } from "../elixir.ts";
import { Fetcher } from "../fetcher.ts";
import {
  type RobotBlocks,
  type RobotRule,
  extractBaseUrl,
  isHtmlDocument,
  parseRobotsBlocks,
  type RobotsReading,
  runParallel,
} from "../helpers.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../json.ts";
import { parseUri } from "../uri.ts";
import { pushReversed } from "../stack.ts";
import { checkContentUsage } from "./discovery/content-usage.ts";

const cdxApiBase = "https://index.commoncrawl.org";
export const trainingExposureTimeout = "12 seconds";

/**
 * `@training_crawlers`. Elixir iterates this small map in key order (UTF-8
 * bytes), so the list holds that order.
 */
const trainingCrawlers: ReadonlyArray<readonly [agent: string, label: string]> = [
  ["Amazonbot", "Amazon"],
  ["Applebot-Extended", "Apple AI"],
  ["Bytespider", "ByteDance"],
  ["CCBot", "Common Crawl"],
  ["ClaudeBot", "Anthropic"],
  ["GPTBot", "OpenAI"],
  ["Google-Extended", "Google AI"],
  ["meta-externalagent", "Meta"],
];

/** The defect of a TDMRep or Common Crawl document that makes the Elixir check crash. */
class UnexpectedDocumentShape extends Schema.TaggedError<UnexpectedDocumentShape>()(
  "@isagentready/scanner/UnexpectedDocumentShape",
  { check: Schema.String },
) {}

const textPlain = (contentType: string): boolean =>
  Str.includes(downcase(contentType), "text/plain");

const textPlainOrMarkdown = (contentType: string): boolean => {
  const lowered = downcase(contentType);
  return Str.includes(lowered, "text/plain") || Str.includes(lowered, "text/markdown");
};

const pluralize = (count: number, singular: string, plural: string): string =>
  count === 1 ? singular : plural;

const check = (
  id: string,
  name: string,
  status: TrainingExposureCheck["status"],
  details: string,
  extra: JsonValue | null,
  bindings?: Readonly<Record<string, string>> | null,
): TrainingExposureCheck =>
  bindings === undefined
    ? { id, name, status, details, extra }
    : { id, name, status, details, details_bindings: bindings, extra };

// ── te.1 Common Crawl presence ────────────────────────────────────────────

const ccName = "Common Crawl presence";

const skippedCommonCrawl = check(
  "te.1",
  ccName,
  "unknown",
  "Common Crawl presence was not checked during this scan.",
  null,
);

const hexDigits = "0123456789ABCDEF";

/** `URI.encode_www_form/1`: unreserved characters stay, a space is `+`, the rest is `%XX`. */
const encodeWwwForm = (value: string): string =>
  Arr.join(
    Arr.map(Array.from(new TextEncoder().encode(value)), (byte) => {
      const character = String.fromCharCode(byte);
      if (/^[A-Za-z0-9~_.-]$/.test(character)) {
        return character;
      }
      return byte === 0x20 ? "+" : `%${hexDigits[byte >> 4] ?? ""}${hexDigits[byte & 15] ?? ""}`;
    }),
    "",
  );

/**
 * `extract_index_id/1` of the first collection: the index id, `null` when the
 * collection has no `cdx-api`, a crash (as in Elixir) for another shape.
 */
const indexOfCollection = (latest: JsonValue | undefined): Effect.Effect<string | null> => {
  if (!isJsonObject(latest)) {
    return Effect.die(new UnexpectedDocumentShape({ check: "te.1" }));
  }
  const cdxApi = latest["cdx-api"] ?? null;
  if (cdxApi === null) {
    return Effect.succeed(null);
  }
  return typeof cdxApi === "string"
    ? Effect.succeed(/CC-MAIN-[0-9]+-[0-9]+/.exec(cdxApi)?.[0] ?? null)
    : Effect.die(new UnexpectedDocumentShape({ check: "te.1" }));
};

/** `fetch_latest_cc_index/1`: `undefined` for `:error`, else the index id or `null`. */
const latestIndex = (): Effect.Effect<string | null | undefined, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(fetcher.fetchJson(`${cdxApiBase}/collinfo.json`));
    const collections =
      Result.isSuccess(result) && isJsonArray(result.success) ? result.success : [];
    return collections.length === 0 ? undefined : yield* indexOfCollection(collections[0]);
  });

/** The check for a 200 CDX answer: the first line names a captured URL, or the index has none. */
const cdxAnswer = (indexId: string, body: string): TrainingExposureCheck => {
  if (body === "") {
    return check(
      "te.1",
      ccName,
      "not_found",
      "Domain not found in Common Crawl %{index_id}. Your content does not appear in the latest crawl archive.",
      { index: indexId },
      { index_id: indexId },
    );
  }
  const decoded = decodeJson(trim(Str.split(body, "\n")[0] ?? ""));
  const value = Result.isSuccess(decoded) ? decoded.success : null;
  return isJsonObject(value) && Rec.has<string, JsonValue>(value, "url")
    ? check(
        "te.1",
        ccName,
        "found",
        "Domain found in Common Crawl %{index_id}. Your public content is included in Common Crawl's web archive, which is used by many AI training pipelines.",
        { index: indexId, sample_url: value["url"] ?? null },
        { index_id: indexId },
      )
    : check("te.1", ccName, "unknown", "Could not parse Common Crawl index response.", {
        index: indexId,
      });
};

/** `query_cc_index/3`: one CDX lookup of the domain in the index. */
const queryIndex = (
  domain: string,
  indexId: string,
): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const url = `${cdxApiBase}/${indexId}-index?url=${encodeWwwForm(`${domain}/*`)}&output=json&limit=1`;
    const result = yield* Effect.result(fetcher.fetchText(url));
    const status = Result.isSuccess(result) ? result.success.status : 0;
    if (Result.isSuccess(result) && status === 200) {
      return cdxAnswer(indexId, result.success.body);
    }
    return status === 404
      ? check("te.1", ccName, "not_found", "Domain not found in Common Crawl index.", null)
      : check(
          "te.1",
          ccName,
          "unknown",
          "Could not query Common Crawl index. The service may be temporarily unavailable.",
          null,
        );
  });

/** `check_common_crawl/2`. */
const checkCommonCrawl = (baseUrl: string): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const index = yield* latestIndex();
    if (index === undefined) {
      return check(
        "te.1",
        ccName,
        "unknown",
        "Could not determine the latest Common Crawl index.",
        null,
      );
    }
    if (index === null) {
      return check(
        "te.1",
        ccName,
        "unknown",
        "Could not parse Common Crawl index identifier.",
        null,
      );
    }
    const domain = parseUri(baseUrl).host;
    if (domain === undefined) {
      return yield* Effect.die(new UnexpectedDocumentShape({ check: "te.1" }));
    }
    return yield* queryIndex(domain, index);
  });

// ── te.2 Training crawler blocking ────────────────────────────────────────

const crawlersName = "Training crawler blocking";

const noRobots = check(
  "te.2",
  crawlersName,
  "not_found",
  "No robots.txt found. Training crawlers can freely access your content.",
  { blocked: [], allowed: Arr.map(trainingCrawlers, ([agent]) => agent) },
);

/** `find_agent_rules/2`: the exact group, else the first group in key order with the same name in any case. */
const agentRules = (blocks: RobotBlocks, agent: string): ReadonlyArray<RobotRule> | undefined => {
  const exact = blocks.get(agent);
  if (exact !== undefined) {
    return exact;
  }
  const lowered = downcase(agent);
  const key = Arr.findFirst(
    [...blocks.keys()].sort(),
    (candidate) => downcase(candidate) === lowered,
  );
  return key._tag === "Some" ? blocks.get(key.value) : undefined;
};

const hasRule = (rules: ReadonlyArray<RobotRule>, directive: RobotRule[0]): boolean =>
  Arr.some(rules, ([kind, path]) => kind === directive && path === "/");

/** `analyze_training_crawler_rules/1`. */
const analyzeTrainingCrawlers = (body: string, reading: RobotsReading): TrainingExposureCheck => {
  const blocks = parseRobotsBlocks(body, reading);
  const wildcardBlocksAll = hasRule(blocks.get("*") ?? [], "disallow");
  const isBlocked = (agent: string): boolean => {
    const rules = agentRules(blocks, agent);
    return rules === undefined
      ? wildcardBlocksAll
      : hasRule(rules, "disallow") && !hasRule(rules, "allow");
  };
  const blocked = Arr.filter(
    Arr.map(trainingCrawlers, ([agent]) => agent),
    isBlocked,
  );
  const allowed = Arr.filter(
    Arr.map(trainingCrawlers, ([agent]) => agent),
    (agent) => !isBlocked(agent),
  );
  const total = trainingCrawlers.length;
  const extra = { blocked, allowed };
  if (blocked.length === total) {
    return check(
      "te.2",
      crawlersName,
      "found",
      "All %{total} training crawlers are blocked in robots.txt. Your content is protected from known AI training bots.",
      extra,
      { total: String(total) },
    );
  }
  if (blocked.length === 0) {
    return check(
      "te.2",
      crawlersName,
      "not_found",
      "No training crawlers are blocked in robots.txt. All known AI training bots can access your content.",
      extra,
      null,
    );
  }
  return check(
    "te.2",
    crawlersName,
    "partial",
    "%{blocked_count} of %{total} training crawlers blocked: %{blocked_names}. Still allowed: %{allowed_names}.",
    extra,
    {
      blocked_count: String(blocked.length),
      total: String(total),
      blocked_names: Arr.join(blocked, ", "),
      allowed_names: Arr.join(allowed, ", "),
    },
  );
};

/** The robots.txt fetch of the training checks, as a result. */
const robotsResponse = (baseUrl: string) =>
  Effect.flatMap(Effect.service(Fetcher), (fetcher) =>
    Effect.result(fetcher.fetchText(`${baseUrl}/robots.txt`)),
  );

const checkTrainingCrawlers = (
  baseUrl: string,
  reading: RobotsReading,
): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const result = yield* robotsResponse(baseUrl);
    return Result.isSuccess(result) &&
      result.success.status === 200 &&
      textPlain(result.success.content_type) &&
      !isHtmlDocument(result.success.body)
      ? analyzeTrainingCrawlers(result.success.body, reading)
      : noRobots;
  });

// ── te.3 TDMRep ───────────────────────────────────────────────────────────

const tdmrepName = "TDMRep declaration";

/** A string, or an integer that is a code point: the text of one iodata leaf. */
const iodataLeaf = (value: JsonValue): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0x10ffff
    ? String.fromCodePoint(value)
    : undefined;
};

/**
 * `List.to_string/1` of iodata: strings join, integers are code points, lists
 * nest. The walk uses its own stack, so deep site JSON does not overflow the
 * call stack.
 */
const iodataText = (value: JsonValue): string | undefined => {
  let output = "";
  const stack: Array<JsonValue> = [value];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (isJsonArray(item)) {
      pushReversed(stack, item);
      continue;
    }
    const leaf = iodataLeaf(item);
    if (leaf === undefined) {
      return undefined;
    }
    output += leaf;
  }
  return output;
};

/**
 * `Kernel.to_string/1` of an assigner inside `Enum.join/2`. A list is iodata.
 * A map, or a list that is not iodata, makes the Elixir check crash, so the
 * port dies, and the check becomes the timeout result.
 */
const assignerText = (value: JsonValue): Effect.Effect<string> => {
  if (typeof value === "number" || typeof value === "boolean") {
    return Effect.succeed(String(value));
  }
  const text = iodataText(value);
  return text === undefined
    ? Effect.die(new UnexpectedDocumentShape({ check: "te.3" }))
    : Effect.succeed(text);
};

/** A step of `termKey`: a value to write, or a fixed part of the key. */
type KeyStep = { readonly value: JsonValue } | { readonly text: string };

/** The key of a text: a length prefix, then the text. */
const textKey = (text: string): string => `s${text.length}:${text}`;

/** The key of a scalar. A list or an object never comes here. */
const scalarKey = (value: JsonValue): string => {
  if (typeof value === "string") {
    return textKey(value);
  }
  return typeof value === "number" || typeof value === "boolean"
    ? `${typeof value}:${value}`
    : "null";
};

/** The steps of a list or an object, or undefined for a scalar. */
const containerSteps = (item: JsonValue): ReadonlyArray<KeyStep> | undefined => {
  if (isJsonArray(item)) {
    return [
      { text: "[" },
      ...Arr.flatMap(item, (child): ReadonlyArray<KeyStep> => [{ text: "," }, { value: child }]),
      { text: "]" },
    ];
  }
  if (isJsonObject(item)) {
    return [
      { text: "{" },
      ...Arr.flatMap(Rec.toEntries(item), ([key, child]): ReadonlyArray<KeyStep> => [
        { text: `,${textKey(key)}=` },
        { value: child },
      ]),
      { text: "}" },
    ];
  }
  return undefined;
};

/**
 * A key that keeps JSON values apart as Elixir terms: `"1"` and `1` differ.
 * Each text has a length prefix, so two different values never share a key.
 * The walk uses its own stack, so deep site JSON does not overflow the call
 * stack.
 */
const termKey = (value: JsonValue): string => {
  let key = "";
  const stack: Array<KeyStep> = [{ value }];
  for (let step = stack.pop(); step !== undefined; step = stack.pop()) {
    if ("text" in step) {
      key += step.text;
      continue;
    }
    const steps = containerSteps(step.value);
    if (steps !== undefined) {
      pushReversed(stack, steps);
    } else {
      key += scalarKey(step.value);
    }
  }
  return key;
};

/** `Enum.uniq/1`: the first value of each term, in order. Each key is built once. */
const uniqueTerms = (values: ReadonlyArray<JsonValue>): ReadonlyArray<JsonValue> => {
  const seen = new Set<string>();
  return Arr.filter(values, (value) => {
    const key = termKey(value);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

const tdmrepPolicies = (policies: ReadonlyArray<JsonValue>): Effect.Effect<TrainingExposureCheck> =>
  Effect.gen(function* () {
    if (!Arr.every(policies, isJsonObject)) {
      return yield* Effect.die(new UnexpectedDocumentShape({ check: "te.3" }));
    }
    // `Enum.uniq/1` compares the terms, then `Enum.join/2` prints them.
    const assigners = yield* Effect.forEach(
      uniqueTerms(
        Arr.filter(
          Arr.map(policies, (policy) =>
            isJsonObject(policy) ? (policy["assigner"] ?? null) : null,
          ),
          (assigner): assigner is JsonValue => assigner !== null,
        ),
      ),
      assignerText,
    );
    const count = policies.length;
    const word = pluralize(count, "policy", "policies");
    const extra = { policy_count: count, policies };
    return assigners.length === 0
      ? check(
          "te.3",
          tdmrepName,
          "found",
          "TDMRep found with %{policy_count} %{policy_word}.",
          extra,
          { policy_count: String(count), policy_word: word },
        )
      : check(
          "te.3",
          tdmrepName,
          "found",
          "TDMRep found with %{policy_count} %{policy_word}. Assigners: %{assigners}.",
          extra,
          { policy_count: String(count), policy_word: word, assigners: Arr.join(assigners, ", ") },
        );
  });

const checkTdmrep = (baseUrl: string): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(fetcher.fetchJson(`${baseUrl}/.well-known/tdmrep.json`));
    const value = Result.isSuccess(result) ? result.success : null;
    const policies = isJsonObject(value) ? value["policies"] : undefined;
    if (isJsonArray(policies) && policies.length > 0) {
      return yield* tdmrepPolicies(policies);
    }
    if (isJsonObject(value)) {
      return check(
        "te.3",
        tdmrepName,
        "found",
        "TDMRep file found at /.well-known/tdmrep.json. The TDM Reservation Protocol declares your data mining preferences to compliant crawlers.",
        { policy_count: 0, policies: [] },
      );
    }
    return check(
      "te.3",
      tdmrepName,
      "not_found",
      "No TDMRep file found at /.well-known/tdmrep.json. The TDM Reservation Protocol (W3C) lets you declare whether you reserve text and data mining rights. See https://www.w3.org/community/reports/tdmrep/CG-FINAL-tdmrep-20240510/ for the specification.",
      null,
    );
  });

// ── te.4 ai.txt ───────────────────────────────────────────────────────────

const aiTxtName = "ai.txt policy";

const aiTxtFound = (body: string): TrainingExposureCheck => {
  const lines = Str.split(body, "\n").length;
  return check(
    "te.4",
    aiTxtName,
    "found",
    "ai.txt found with %{line_count} %{line_word} of AI usage policy. This file declares your preferences for AI systems interacting with your content.",
    { line_count: lines },
    { line_count: String(lines), line_word: pluralize(lines, "line", "lines") },
  );
};

const checkAiTxt = (baseUrl: string): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(fetcher.fetchText(`${baseUrl}/ai.txt`));
    if (Result.isFailure(result) || result.success.status !== 200) {
      return check(
        "te.4",
        aiTxtName,
        "not_found",
        "No ai.txt file found. ai.txt lets you declare AI usage preferences for your content.",
        null,
      );
    }
    const { body, content_type: contentType } = result.success;
    if (!textPlainOrMarkdown(contentType)) {
      return check(
        "te.4",
        aiTxtName,
        "not_found",
        "ai.txt returned HTML instead of plain text (Content-Type: %{content_type}). The file should be served as text/plain.",
        null,
        { content_type: contentType },
      );
    }
    if (isHtmlDocument(body)) {
      return check(
        "te.4",
        aiTxtName,
        "not_found",
        "ai.txt returned an HTML page instead of a plain text policy file. This usually means the server serves a fallback page for unknown routes.",
        null,
      );
    }
    return trim(body) === ""
      ? check(
          "te.4",
          aiTxtName,
          "not_found",
          "ai.txt exists but is empty. Add AI usage policy directives to declare your preferences.",
          null,
        )
      : aiTxtFound(body);
  });

// ── te.5 Web Bot Auth ─────────────────────────────────────────────────────

const webBotAuthName = "Web Bot Auth";
const webBotAuthMissing = check(
  "te.5",
  webBotAuthName,
  "not_found",
  "No Web Bot Auth signature key directory found. Bots cannot prove their identity to origins via signed HTTP requests.",
  null,
);

/** `web_bot_auth_directory?/1`: JSON, or text that names keys, Ed25519 or RSA. Not HTML. */
const webBotAuthDirectory = (body: string): boolean => {
  const trimmed = trim(body);
  const lower = downcase(trimmed);
  if (Str.startsWith(trimmed, "<!") || Str.startsWith(trimmed, "<html")) {
    return false;
  }
  return (
    Result.isSuccess(decodeJson(trimmed)) ||
    Str.includes(lower, "keys") ||
    Str.includes(lower, "ed25519") ||
    Str.includes(body, "RSA")
  );
};

const checkWebBotAuth = (baseUrl: string): Effect.Effect<TrainingExposureCheck, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(
      fetcher.fetchText(`${baseUrl}/.well-known/http-message-signatures-directory`),
    );
    return Result.isSuccess(result) &&
      result.success.status === 200 &&
      result.success.body !== "" &&
      webBotAuthDirectory(result.success.body)
      ? check(
          "te.5",
          webBotAuthName,
          "found",
          "Web Bot Auth signature key directory found at /.well-known/http-message-signatures-directory. Origins can verify your agent's HTTP request signatures.",
          null,
        )
      : webBotAuthMissing;
  });

// ── Summary ───────────────────────────────────────────────────────────────

// te.1 is exposure, not protection. te.5 is bot identity, not training protection.
const protectionCheckIds = ["te.2", "te.3", "te.4"];

/** `build_summary/1`. The summary is plain English text, not a message id. */
const summary = (checks: ReadonlyArray<TrainingExposureCheck>): string => {
  const protection = Arr.filter(checks, (item) => Arr.contains(protectionCheckIds, item.id));
  const active = Arr.filter(
    protection,
    (item) => item.status === "found" || item.status === "partial",
  ).length;
  const total = protection.length;
  const commonCrawl = Arr.findFirst(checks, (item) => item.id === "te.1");
  const note =
    commonCrawl._tag === "Some" && commonCrawl.value.status === "found"
      ? " Your domain appears in Common Crawl's web archive."
      : "";
  if (active === 0) {
    return `No AI training protections detected. Your content may be freely used for AI model training.${note}`;
  }
  if (active === total) {
    return `Strong AI training protections in place across all ${total} protection mechanisms.${note}`;
  }
  return `${active} of ${total} AI training protection mechanisms active.${note}`;
};

const timeoutResult = (id: string, name: string): TrainingExposureCheck =>
  check(id, name, "unknown", "Check timed out.", null);

// ── te.6 and te.7: AI usage preferences of 2027-01 ────────────────────────

const usageName = "Content-Usage preferences";
const tokenName = "Shared AI training token";
/** The user agent of the shared AI training token of the IETF AI preferences work. */
const trainingToken = "__usage_ai-training";

const robotsBodyOf = (baseUrl: string): Effect.Effect<string | null, never, Fetcher> =>
  Effect.gen(function* () {
    const result = yield* robotsResponse(baseUrl);
    return Result.isSuccess(result) &&
      result.success.status === 200 &&
      !isHtmlDocument(result.success.body)
      ? result.success.body
      : null;
  });

/** te.6: the declared Content-Usage preference (header or robots.txt), with no pass or fail. */
const checkUsagePreference = (
  input: TrainingExposureInput,
  robots: string | null,
): TrainingExposureCheck => {
  const usage = checkContentUsage(
    input.url,
    input.headers,
    robots,
    input.target,
    input.rules.robotsTxt,
  );
  const status: TrainingExposureCheck["status"] =
    usage.status === "pass" ? "found" : usage.status === "partial" ? "partial" : "not_found";
  return check("te.6", usageName, status, usage.details, usage.observed ?? null, null);
};

/** te.7: a robots.txt group for the shared AI training token and its rules. */
const checkTrainingToken = (
  robots: string | null,
  reading: RobotsReading,
): TrainingExposureCheck => {
  const rules =
    robots === null ? undefined : agentRules(parseRobotsBlocks(robots, reading), trainingToken);
  return rules === undefined
    ? check(
        "te.7",
        tokenName,
        "not_found",
        "robots.txt has no group for the shared AI training token __usage_ai-training.",
        null,
      )
    : check(
        "te.7",
        tokenName,
        "found",
        "robots.txt has a group for the shared AI training token __usage_ai-training.",
        { rules: Arr.map(rules, ([directive, path]) => ({ directive, path })) },
      );
};

/** A check with the id and the name of its timeout result. */
type ExposureProbe = readonly [
  Effect.Effect<TrainingExposureCheck, never, Fetcher>,
  id: string,
  name: string,
];

const usagePreferenceProbes = (
  input: TrainingExposureInput,
  baseUrl: string,
): ReadonlyArray<ExposureProbe> => {
  switch (input.rules.usagePreferences) {
    case "training_exposure":
      return [];
    case "usage_preferences": {
      const robots = robotsBodyOf(baseUrl);
      return [
        [Effect.map(robots, (body) => checkUsagePreference(input, body)), "te.6", usageName],
        [
          Effect.map(robots, (body) => checkTrainingToken(body, input.rules.robotsTxt)),
          "te.7",
          tokenName,
        ],
      ];
    }
    default: {
      const exhaustive: never = input.rules.usagePreferences;
      return exhaustive;
    }
  }
};

/** The results of the probes in their order, within the time limit of the checker. */
const runProbes = (
  probes: ReadonlyArray<ExposureProbe>,
): Effect.Effect<ReadonlyArray<TrainingExposureCheck>, never, Fetcher> =>
  Effect.map(
    runParallel(
      Arr.map(probes, ([probe]) => probe),
      trainingExposureTimeout,
    ),
    (results) =>
      Arr.map(probes, ([, id, name], index) => {
        const result = results[index];
        return result?._tag === "Ok" ? result.value : timeoutResult(id, name);
      }),
  );

/**
 * The page target: te.6 judges the page after redirects, and each other check
 * judges the origin. The summary is the text of te.6, which has translations.
 */
const runPage = (input: TrainingExposureInput): Effect.Effect<TrainingExposure, never, Fetcher> =>
  Effect.map(
    runProbes(
      Arr.filter(
        usagePreferenceProbes(
          { ...input, url: input.finalUrl ?? input.url },
          extractBaseUrl(input.url),
        ),
        ([, id]) => id === "te.6",
      ),
    ),
    (checks) => ({ checks, summary: checks[0]?.details ?? "" }),
  );

const runSite = (input: TrainingExposureInput): Effect.Effect<TrainingExposure, never, Fetcher> =>
  Effect.gen(function* () {
    const requestedBaseUrl = extractBaseUrl(input.url);
    const baseUrl = extractBaseUrl(
      homepageUrl(input.rules.discoveryOrigin, input.url, input.finalUrl ?? input.url),
    );
    const checks = yield* runProbes([
      [
        input.includeCommonCrawl
          ? checkCommonCrawl(requestedBaseUrl)
          : Effect.succeed(skippedCommonCrawl),
        "te.1",
        ccName,
      ],
      [checkTrainingCrawlers(baseUrl, input.rules.robotsTxt), "te.2", crawlersName],
      [checkTdmrep(baseUrl), "te.3", tdmrepName],
      [checkAiTxt(baseUrl), "te.4", aiTxtName],
      ...(Arr.contains(input.rules.retired, "te.5")
        ? []
        : [[checkWebBotAuth(baseUrl), "te.5", webBotAuthName] as const]),
      ...usagePreferenceProbes(input, baseUrl),
    ]);
    return { checks, summary: summary(checks) };
  });

export const trainingExposureChecker: TrainingExposureChecker = {
  check: (input) => (input.target === "page" ? runPage(input) : runSite(input)),
};
