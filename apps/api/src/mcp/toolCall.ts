/** What the tool modules share: the request of a call, the burst limit and the report arguments. */
import type { Locale } from "@isagentready/report/routes";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { Site } from "../discovery/sites.ts";
import { ApiRateLimit } from "../http/handlers/scanHandlers.ts";
import type { InitiationSettings } from "../scans/initiation.ts";
import type { McpScope } from "./agentContract.ts";
import { rateLimited } from "./results.ts";

/** What a tool call knows of its request. */
export interface ToolContext {
  readonly site: Site;
  readonly clientIp: string;
  /** `bearer_token/1`: the token of `Authorization: Bearer <token>`, or `""`. */
  readonly bearer: string;
  readonly scope: McpScope;
  readonly settings: InitiationSettings;
  /** `_meta["openai/locale"]` of the tool call: the language of the person, when the host gives it. */
  readonly callLocale?: string | undefined;
}

export const BURST_LIMITED = rateLimited(60);

/**
 * Logs a tool call that a limit refused. The answer to the client is an HTTP 200 with a tool error,
 * so no status shows it. `hourly` is the scan quota of the client address, and `domain` is the budget of a domain for page
 * scans. The line holds no address and no domain.
 */
export const logRefused = (
  tool: "scan_website" | "compare_websites" | "scan_page",
  bucket: "burst" | "hourly" | "domain",
): Effect.Effect<void> =>
  Effect.logInfo("MCP call refused").pipe(Effect.annotateLogs({ tool, bucket }));

/** The burst limit of the scan endpoints, with the key of `POST /api/v1/scan`. */
export const burstAllowed = (context: ToolContext): Effect.Effect<boolean, never, ApiRateLimit> =>
  Effect.flatMap(Effect.service(ApiRateLimit), (limiter) =>
    limiter.allow(`scan:${context.clientIp}`),
  );

export const parseLocale = (value: unknown): Result.Result<Locale, string> => {
  if (value === undefined || value === "en") {
    return Result.succeed("en");
  }
  return value === "nl" ? Result.succeed("nl") : Result.fail("locale must be en or nl");
};

export const parseOnlyFailing = (value: unknown): Result.Result<boolean, string> =>
  value === undefined || typeof value === "boolean"
    ? Result.succeed(value === true)
    : Result.fail("only_failing must be a boolean");

export const isFailingStatus = (status: string): boolean =>
  status === "fail" || status === "partial";
