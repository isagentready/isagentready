/**
 * The evaluation and the fetch of the robots.txt tester. Only the quota
 * checked entry points of `RobotsTester.ts` call them.
 */
import { aiUserAgents } from "@isagentready/scanner/checkers/discovery/robots";
import type { Fetcher } from "@isagentready/scanner/fetcher";
import {
  effectiveRobotRule,
  isHtmlDocument,
  parseRobotsBlocks,
  type RobotDirective,
  type RobotRule,
  robotGroupForAgent,
} from "@isagentready/scanner/helpers";
import * as Arr from "effect/Array";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import {
  NotRobotsTxt,
  type RequestBudgetExceeded,
  RobotsServerError,
  type ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "../Errors.ts";
import { deadlineAfter, runSteps, type ToolBudget, withToolBudget } from "./Budget.ts";

/** The time budget of one evaluation (`@evaluate_timeout_ms`). */
const evaluateTimeout = "5 seconds";

/** The rules that one evaluation step matches before the deadline check. */
const rulesPerStep = 32;

/** One fetch of `/robots.txt`. The fetcher default limits the body to 2 MB. */
const robotsFetchBudget: ToolBudget = {
  maxRequests: 1,
  deadline: "25 seconds",
  maxBodyBytes: 2_000_000,
};

export interface Verdict {
  readonly agent: string;
  /** The group that applies: the crawler token, `*`, or `null` when no group applies. */
  readonly group: string | null;
  readonly access: RobotDirective;
  /** The rule that decided, or `null` for an implicit allow. */
  readonly rule: { readonly directive: RobotDirective; readonly pattern: string } | null;
}

/** A fetched robots.txt: a usable body, or a 4xx answer that RFC 9309 reads as "crawl everything". */
type RobotsFile = { readonly kind: "body"; readonly body: string } | { readonly kind: "missing" };

export type RobotsFetchError = Unreachable | NotRobotsTxt | RobotsServerError | UnexpectedStatus;

/**
 * Groups match case-insensitively, so a crawler-specific group shows the
 * canonical crawler token, not the spelling in the file.
 */
const displayGroup = (group: string | null, agent: string): string | null => {
  if (group === null) {
    return null;
  }
  return group === "*" ? "*" : agent;
};

const verdict = (
  agent: string,
  group: string | null,
  decision: readonly [RobotDirective, string | null],
): Verdict => {
  const [access, pattern] = decision;
  return {
    agent,
    group: displayGroup(group, agent),
    access,
    rule: pattern === null ? null : { directive: access, pattern },
  };
};

/** `evaluate/2`: one verdict per AI crawler of the scanner. */
export const evaluate = (body: string, path: string): ReadonlyArray<Verdict> => {
  const blocks = parseRobotsBlocks(body, "rfc9309");
  return Arr.map(aiUserAgents, (agent) => {
    const [group, rules] = robotGroupForAgent(blocks, agent);
    return verdict(agent, group, effectiveRobotRule(rules, path, "rfc9309"));
  });
};

/**
 * The winner of each chunk is the first rule with the highest key in that
 * chunk. The first highest key of all rules is then the first highest key of
 * the chunk winners, so a second `effectiveRobotRule` over the winners gives
 * the decision of the complete list.
 */
const chunkWinner = (rules: ReadonlyArray<RobotRule>, path: string): ReadonlyArray<RobotRule> => {
  const [directive, pattern] = effectiveRobotRule(rules, path, "rfc9309");
  return pattern === null ? [] : [[directive, pattern]];
};

interface ChunkResult {
  readonly rules: ReadonlyArray<RobotRule>;
  readonly winner: ReadonlyArray<RobotRule>;
}

/**
 * `evaluate_bounded/3`: the verdicts of `evaluate/2`, with one deadline for
 * the whole evaluation. The deadline is checked before the parse and before
 * each step of at most 32 rules. The result is equal to `evaluate/2`.
 */
export const evaluateBounded = (
  body: string,
  path: string,
  timeout: Duration.Input = evaluateTimeout,
): Effect.Effect<ReadonlyArray<Verdict>, ToolTimeout> =>
  Effect.gen(function* () {
    const deadline = yield* deadlineAfter(timeout);
    const [blocks] = yield* runSteps([() => parseRobotsBlocks(body, "rfc9309")], deadline);
    if (blocks === undefined) {
      return [];
    }
    const groups = Arr.map(aiUserAgents, (agent) => robotGroupForAgent(blocks, agent));
    const distinct = Arr.dedupeWith(groups, (left, right) => left[1] === right[1]);
    const chunks = Arr.flatMap(distinct, ([, rules]) =>
      Arr.map(Arr.chunksOf(rules, rulesPerStep), (chunk) => ({ rules, chunk })),
    );
    const winners = yield* runSteps<ChunkResult>(
      Arr.map(chunks, ({ rules, chunk }) => (): ChunkResult => ({
        rules,
        winner: chunkWinner(chunk, path),
      })),
      deadline,
    );
    return Arr.map(groups, ([group, rules], index) => {
      const finalists: Array<RobotRule> = [];
      for (const entry of winners) {
        if (entry.rules === rules) {
          finalists.push(...entry.winner);
        }
      }
      return verdict(
        aiUserAgents[index] ?? "",
        group,
        effectiveRobotRule(finalists, path, "rfc9309"),
      );
    });
  });

/** `fetch_robots/2`: reads `/robots.txt` of an origin and classifies the answer. */
export const fetchRobots = (
  origin: string,
): Effect.Effect<RobotsFile, RobotsFetchError | ToolTimeout | RequestBudgetExceeded, Fetcher> =>
  withToolBudget(robotsFetchBudget, (fetches) =>
    Effect.gen(function* () {
      const result = yield* fetches.text(`${origin}/robots.txt`);
      if (Result.isFailure(result)) {
        return yield* new Unreachable();
      }
      const { status, body } = result.success;
      if (status === 200) {
        if (isHtmlDocument(body)) {
          return yield* new NotRobotsTxt();
        }
        return { kind: "body", body } satisfies RobotsFile;
      }
      if (status >= 400 && status <= 499) {
        return { kind: "missing" } satisfies RobotsFile;
      }
      return yield* status >= 500
        ? Effect.fail(new RobotsServerError({ status }))
        : Effect.fail(new UnexpectedStatus({ status }));
    }),
  );
