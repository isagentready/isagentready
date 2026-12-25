/**
 * Checkpoint 1.10 (Content-Usage preferences) of `DiscoveryChecker`: the
 * AIPREF `Content-Usage` header and robots.txt rule, and the legacy
 * `Content-Signal` rule.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { ScanTarget } from "../../checker.ts";
import type { Checkpoint } from "../../checkpoint.ts";
import { downcase } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";
import {
  type RobotBlocks,
  type RobotRule,
  effectiveRobotAccess,
  parseRobotsBlocks,
  parseRobotsRecord,
  robotGroupForAgent,
  robotMatchTarget,
  robotPathMatch,
  robotsLineAgent,
  robotsLines,
  type RobotsReading,
} from "../../helpers.ts";
import { parseDictionary } from "../../structured-fields.ts";
import { aiUserAgents, decideOnce, newWorkBudget, pageAccess } from "./robots.ts";
import { discoveryPoints } from "./points.ts";

const why =
  "Content-Usage is an AIPREF working-group draft for declaring content-use preferences. It is descriptive preference metadata, not crawler access control.";
const references = [
  {
    title: "AIPREF Content-Usage attachment draft (work in progress)",
    url: "https://ietf-wg-aipref.github.io/drafts/draft-ietf-aipref-attach.html",
  },
  {
    title: "AIPREF vocabulary draft (work in progress)",
    url: "https://ietf-wg-aipref.github.io/drafts/draft-ietf-aipref-vocab.html",
  },
  {
    title: "RFC 9651 - Structured Field Values for HTTP",
    url: "https://www.rfc-editor.org/rfc/rfc9651",
  },
];
const codeExample = `# HTTP response header (RFC 9651 dictionary)
Content-Usage: train-ai=n, search=y

# robots.txt, optionally scoped by path and user-agent group
User-agent: *
Content-Usage: /articles train-ai=n, search=y`;

type UsageState = "valid" | "unknown" | "invalid" | "absent";

/** `parse_usage_dictionary/1`: the count of understood preferences, or `undefined` for `:error`. */
const understoodPreferences = (value: string): number | undefined => {
  const dictionary = parseDictionary(value);
  if (dictionary === undefined) {
    return undefined;
  }
  return Arr.filter(["train-ai", "search"], (label) => {
    const item = dictionary.get(label);
    return item?.kind === "token" && (item.value === "y" || item.value === "n");
  }).length;
};

const dictionaryState = (value: string): UsageState => {
  const count = understoodPreferences(value);
  if (count === undefined) {
    return "invalid";
  }
  return count > 0 ? "valid" : "unknown";
};

// ── robots.txt rules ──────────────────────────────────────────────────────

/**
 * One user-agent group of robots.txt. The lowercase names are a set, so a
 * lookup costs the same for a group of any size.
 */
interface AgentGroup {
  readonly names: Array<string>;
  readonly lowered: Set<string>;
}

interface UsageEntry {
  readonly agents: AgentGroup;
  readonly path: string;
  readonly state: UsageState;
}

const pathSplit = /[\t\n\v\f\r ]+/;

/** `parse_robots_usage_entry/2`: an optional path scope, then the dictionary. */
const usageEntry = (agents: AgentGroup, value: string): UsageEntry => {
  if (!Str.startsWith(value, "/")) {
    return { agents, path: "/", state: dictionaryState(value) };
  }
  const match = pathSplit.exec(value);
  return match === null
    ? { agents, path: value, state: dictionaryState("") }
    : {
        agents,
        path: Str.slice(value, 0, match.index),
        state: dictionaryState(Str.slice(value, match.index + match[0].length)),
      };
};

interface UsageCollector {
  readonly entries: Array<UsageEntry>;
  agents: AgentGroup | undefined;
  rulesStarted: boolean;
}

/**
 * A user-agent line. A new group starts after a rule; before a rule, the line
 * joins the group. An entry only refers to a group after a rule, so a group
 * that an entry refers to stays unchanged.
 */
const addAgent = (state: UsageCollector, value: string): void => {
  const group =
    state.rulesStarted || state.agents === undefined
      ? { names: [], lowered: new Set<string>() }
      : state.agents;
  group.names.push(value);
  group.lowered.add(downcase(value));
  state.agents = group;
  state.rulesStarted = false;
};

/** One record of `collect_content_usage/4`. */
const collectRecord = (
  state: UsageCollector,
  label: string,
  value: string,
  reading: RobotsReading,
): void => {
  if (label === "user-agent") {
    const agent = robotsLineAgent(value, reading);
    if (agent !== undefined) {
      addAgent(state, agent);
    }
    return;
  }
  if (state.agents === undefined) {
    return;
  }
  if (label === "content-usage") {
    state.entries.push(usageEntry(state.agents, value));
  }
  if (label === "content-usage" || label === "allow" || label === "disallow") {
    state.rulesStarted = true;
  }
};

/** `parse_robots_content_usage/1` with `collect_content_usage/4`. */
const robotsUsageEntries = (
  body: string | null,
  reading: RobotsReading,
): ReadonlyArray<UsageEntry> => {
  const state: UsageCollector = { entries: [], agents: undefined, rulesStarted: false };
  for (const line of body === null ? [] : robotsLines(body, reading)) {
    const record = parseRobotsRecord(Str.split(line, "#")[0] ?? "");
    if (record.kind === "record") {
      collectRecord(state, record.label, record.value, reading);
    }
  }
  return state.entries;
};

/** `entries_for_agent/2`: the groups that name the agent, else the `*` groups. */
const entriesForAgent = (
  entries: ReadonlyArray<UsageEntry>,
  agent: string,
): ReadonlyArray<UsageEntry> => {
  const lowered = downcase(agent);
  const specific = Arr.filter(entries, (entry) => entry.agents.lowered.has(lowered));
  // The `*` group matches the exact name; `downcase("*")` is `*`.
  return specific.length > 0
    ? specific
    : Arr.filter(entries, (entry) => entry.agents.lowered.has("*"));
};

/** `longest_path_entries/2`: the entries whose path matches with the highest specificity. */
const longestPathEntries = (
  entries: ReadonlyArray<UsageEntry>,
  specificityOf: (entry: UsageEntry) => number | undefined,
): ReadonlyArray<UsageEntry> => {
  const matched = Arr.flatMap(entries, (entry) => {
    const specificity = specificityOf(entry);
    return specificity === undefined ? [] : [[entry, specificity] as const];
  });
  const longest = Arr.reduce(matched, -1, (max, [, specificity]) => Math.max(max, specificity));
  return Arr.map(
    Arr.filter(matched, ([, specificity]) => specificity === longest),
    ([entry]) => entry,
  );
};

const strongestState = (states: ReadonlyArray<UsageState>): UsageState =>
  Arr.findFirst(["valid", "invalid", "unknown"] as const, (state) =>
    Arr.contains(states, state),
  ).pipe((found) => (found._tag === "Some" ? found.value : "absent"));

/**
 * `robots_content_usage_state/3`: the rules of each AI agent that may fetch
 * the page. A page target has a work budget for the matcher, as 1.2 has. When
 * a limit decides, the state is `unknown`.
 */
const robotsUsageState = (
  url: string,
  entries: ReadonlyArray<UsageEntry>,
  blocks: RobotBlocks,
  target: ScanTarget,
  reading: RobotsReading,
): UsageState => {
  if (entries.length === 0) {
    return "absent";
  }
  const path = robotMatchTarget(url);
  const budget = newWorkBudget(reading);
  const accessOf = decideOnce((rules: ReadonlyArray<RobotRule>) =>
    target === "page"
      ? pageAccess(rules, [path], budget)
      : effectiveRobotAccess(rules, path, reading),
  );
  const specificityOf = decideOnce((entry: UsageEntry) => {
    budget.left -= entry.path.length * (path.length + 1);
    return target === "page" && budget.left < 0
      ? undefined
      : robotPathMatch(entry.path, path, reading);
  });
  let isLimited = false;
  const states = Arr.flatMap(aiUserAgents, (agent) => {
    const access = accessOf(robotGroupForAgent(blocks, agent)[1]);
    isLimited ||= access === "unknown";
    return access === "allow"
      ? Arr.map(
          longestPathEntries(entriesForAgent(entries, agent), specificityOf),
          (entry) => entry.state,
        )
      : [];
  });
  return isLimited || (target === "page" && budget.left < 0) ? "unknown" : strongestState(states);
};

// ── Legacy Content-Signal ─────────────────────────────────────────────────

const signalLine = /(?:^|\n)content-signal:/gi;
const asciiSpaceCharacter = /^[\t\n\v\f\r ]$/;
const legacyKeys = /(?:ai-train|search|ai-input)=(?:yes|no)/iy;

const isSpace = (character: string | undefined): boolean =>
  character !== undefined && asciiSpaceCharacter.test(character);

const skipSpaces = (body: string, from: number): number => {
  let index = from;
  while (isSpace(body[index])) {
    index += 1;
  }
  return index;
};

/** After a key: `\s*,` or `\s*$` with the `m` flag (an end of line or of the input). */
const keyEnds = (body: string, from: number): boolean => {
  const end = skipSpaces(body, from);
  return end === body.length || body[end] === "," || Str.includes(Str.slice(body, from, end), "\n");
};

/** A key at the first non-space character after `from`. */
const keyAt = (body: string, from: number): boolean => {
  legacyKeys.lastIndex = skipSpaces(body, from);
  return legacyKeys.exec(body) !== null && keyEnds(body, legacyKeys.lastIndex);
};

/**
 * Position tables for the item chains, each built in one pass: the next
 * comma at or after each index, the last LF before each index, and the last
 * non-space character before each index.
 */
interface ItemTables {
  readonly comma: Int32Array;
  readonly newline: Int32Array;
  readonly nonSpace: Int32Array;
}

const itemTables = (body: string): ItemTables => {
  const size = body.length;
  const comma = new Int32Array(size + 1).fill(-1);
  const newline = new Int32Array(size + 1).fill(-1);
  const nonSpace = new Int32Array(size + 1).fill(-1);
  for (let index = size - 1; index >= 0; index -= 1) {
    comma[index] = body[index] === "," ? index : (comma[index + 1] ?? -1);
  }
  for (let index = 1; index <= size; index += 1) {
    const before = body[index - 1];
    newline[index] = before === "\n" ? index - 1 : (newline[index - 1] ?? -1);
    nonSpace[index] = isSpace(before) ? (nonSpace[index - 1] ?? -1) : index - 1;
  }
  return { comma, newline, nonSpace };
};

/**
 * One item `[^\n,]+,` from `from`: optional whitespace (also newlines), then
 * a non-empty run without a newline up to the next comma. Returns the index
 * after the comma, or -1. Each call costs a fixed number of steps.
 */
const nextItem = (tables: ItemTables, from: number): number => {
  const comma = tables.comma[from] ?? -1;
  if (comma === -1) {
    return -1;
  }
  const newline = tables.newline[comma] ?? -1;
  if (newline < from) {
    return comma > from ? comma + 1 : -1;
  }
  const spacesOnly = (tables.nonSpace[newline + 1] ?? -1) < from;
  return spacesOnly && comma > newline + 1 ? comma + 1 : -1;
};

/**
 * `legacy_content_signal?/1`: the pattern
 * `^Content-Signal:\s*(?:[^\n,]+,\s*)*(?:ai-train|search|ai-input)=(?:yes|no)(?:\s*,|\s*$)`
 * with the `i` and `m` flags. A regex backtracks exponentially on many items
 * with leading spaces. The items of one line form a forced chain, so this
 * scan walks each chain once and stops at a comma that an earlier chain
 * already walked.
 */
export const legacyContentSignal = (body: string | null): boolean => {
  if (body === null) {
    return false;
  }
  const walked = new Set<number>();
  let tables: ItemTables | undefined;
  signalLine.lastIndex = 0;
  for (let line = signalLine.exec(body); line !== null; line = signalLine.exec(body)) {
    for (
      let from = signalLine.lastIndex;
      from !== -1 && !walked.has(from);
      from = nextItem((tables ??= itemTables(body)), from)
    ) {
      walked.add(from);
      if (keyAt(body, from)) {
        return true;
      }
    }
  }
  return false;
};

// ── Checkpoint ────────────────────────────────────────────────────────────

const usageCheckpoint = (
  status: "pass" | "partial" | "fail" | "skip",
  score: number,
  details: string,
  recommendation: string | null,
  example: string | null,
  maxScore: number = discoveryPoints["1.10"].max,
): Checkpoint => ({
  id: "1.10",
  name: "Content-Usage preferences",
  status,
  score,
  max_score: maxScore,
  reason_code:
    status === "partial"
      ? "content_usage_legacy_signal"
      : status === "fail"
        ? "content_usage_missing"
        : null,
  observed: {},
  details,
  recommendation,
  why,
  code_example: example,
  references,
});

/** `check_content_usage/3`: checkpoint 1.10. */
export const checkContentUsage = (
  url: string,
  headers: Headers,
  robotsBody: string | null,
  target: ScanTarget = "site",
  reading: RobotsReading = "elixir",
): Checkpoint => {
  const headerValue = headers["content-usage"];
  const headerState = headerValue === undefined ? "absent" : dictionaryState(headerValue);
  const blocks: RobotBlocks =
    robotsBody === null ? new Map() : parseRobotsBlocks(robotsBody, reading);
  const entries = robotsUsageEntries(robotsBody, reading);
  const robotsState = robotsUsageState(url, entries, blocks, target, reading);
  if (headerState === "valid" || robotsState === "valid") {
    return usageCheckpoint(
      "pass",
      discoveryPoints["1.10"].max,
      "A valid applicable Content-Usage preference was found.",
      null,
      null,
    );
  }
  const signalBody = robotsBody === null ? null : Arr.join(robotsLines(robotsBody, reading), "\n");
  if (legacyContentSignal(signalBody)) {
    return usageCheckpoint(
      "partial",
      discoveryPoints["1.10"].partial,
      "A legacy Content-Signal preference was found, but no valid current Content-Usage preference applies.",
      "Migrate to Content-Usage with exact train-ai or search labels and y or n token values.",
      codeExample,
    );
  }
  if (
    headerState === "invalid" ||
    headerState === "unknown" ||
    robotsState === "invalid" ||
    robotsState === "unknown"
  ) {
    return usageCheckpoint(
      "skip",
      0,
      "Content-Usage evidence was present but no understood preference could be derived, so the preference is unknown.",
      "Use an RFC 9651 dictionary with exact train-ai or search labels and y or n token values.",
      codeExample,
      0,
    );
  }
  if (robotsBody === null && headerValue === undefined) {
    return usageCheckpoint(
      "skip",
      0,
      "No response-header or robots.txt evidence was available for Content-Usage.",
      null,
      null,
      0,
    );
  }
  return usageCheckpoint(
    "fail",
    0,
    "No valid applicable Content-Usage preference was found.",
    "Use the exact train-ai or search labels with y or n token values and a matching path scope.",
    codeExample,
  );
};
