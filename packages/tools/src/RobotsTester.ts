/**
 * Port of `Isagentready.Tools.RobotsTester`: tests a robots.txt file against
 * the AI crawlers that the scanner evaluates.
 *
 * The tester reuses the RFC 9309 parser and matcher of the scanner, so the
 * free tool and checkpoint 1.2 always agree. Each entry point parses its
 * input and spends the quota before it fetches or evaluates.
 */
import { takeBytes, trim } from "@isagentready/scanner/elixir";
import type { Fetcher } from "@isagentready/scanner/fetcher";
import { robotMatchTarget } from "@isagentready/scanner/helpers";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type {
  EmptyInput,
  InputTooLarge,
  InvalidTarget,
  RequestBudgetExceeded,
  ToolRateLimited,
  ToolTimeout,
} from "./Errors.ts";
import { capInput } from "./internal/Input.ts";
import { checkPaste } from "./internal/Paste.ts";
import {
  evaluateBounded,
  fetchRobots,
  type RobotsFetchError,
  type Verdict,
} from "./internal/Robots.ts";
import { spendToolQuota, type ToolCaller, type ToolQuota } from "./Quota.ts";
import { parseTarget, type Target } from "./Target.ts";

export type { RobotsFetchError, Verdict };

/** The most bytes of a path that the tester matches. */
export const maxPathBytes = 2_048;

/** The most bytes of pasted robots.txt text. */
export const maxPasteBytes = 64 * 1024;

/**
 * `normalize_path/1`: the RFC 9309 match target (path and query). Blank
 * input means the site root.
 */
export const normalizePath = (path: string | null | undefined): string => {
  if (path === null || path === undefined) {
    return "/";
  }
  const value = takeBytes(trim(capInput(path)), maxPathBytes);
  if (value === "") {
    return "/";
  }
  if (/^https?:\/\//i.test(value)) {
    return robotMatchTarget(value);
  }
  return Str.startsWith(value, "/") ? value : `/${value}`;
};

/** The result of a test: the target, the path and the verdicts. */
export interface RobotsTest {
  /** The parsed target, or `null` for pasted text. Its `host` names the robots.txt. */
  readonly target: Target | null;
  /** `false` when the site has no robots.txt (a 4xx answer). */
  readonly found: boolean;
  readonly path: string;
  readonly verdicts: ReadonlyArray<Verdict>;
}

const blank = (value: string | null): boolean => value === null || trim(capInput(value)) === "";

/**
 * Fetch mode: parses the domain or URL, spends one fetch unit, reads
 * `/robots.txt` of the host and evaluates it. A blank path takes the path of
 * the URL.
 */
export const testFetchedRobots = (input: {
  readonly caller: ToolCaller;
  readonly url: string;
  readonly path: string | null;
}): Effect.Effect<
  RobotsTest,
  InvalidTarget | ToolRateLimited | RobotsFetchError | ToolTimeout | RequestBudgetExceeded,
  ToolQuota | Fetcher
> =>
  Effect.gen(function* () {
    const target = yield* parseTarget(input.url);
    yield* spendToolQuota("fetch", input.caller);
    const path = normalizePath(blank(input.path) ? target.path : input.path);
    const file = yield* fetchRobots(target.origin);
    const verdicts = yield* evaluateBounded(file.kind === "body" ? file.body : "", path);
    return { target, found: file.kind === "body", path, verdicts };
  });

/** Paste mode: checks the text, spends one paste unit and evaluates the text. */
export const testPastedRobots = (input: {
  readonly caller: ToolCaller;
  readonly body: string;
  readonly path: string | null;
}): Effect.Effect<
  RobotsTest,
  EmptyInput | InputTooLarge | ToolRateLimited | ToolTimeout,
  ToolQuota
> =>
  Effect.gen(function* () {
    yield* checkPaste(input.body, maxPasteBytes);
    yield* spendToolQuota("paste", input.caller);
    const path = normalizePath(input.path);
    const verdicts = yield* evaluateBounded(input.body, path);
    return { target: null, found: true, path, verdicts };
  });
