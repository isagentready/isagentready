/**
 * The public configuration of the shell, from the Worker environment. A port of the `:posthog`
 * and `:contact_email` configuration of the Elixir application. The values are configuration of
 * the deployment. The repository contains no token.
 */
import {
  currentCategoryCount,
  currentCheckpointCount,
  currentMethodologyVersion,
} from "@isagentready/scanner/current-version";
import type {
  AnalyticsConfig,
  BrowserCoverageConfig,
  MethodologyFacts,
  ShellConfig,
} from "./context.ts";
import type { SiteKey } from "./site.ts";

const analyticsHosts = new Set(["https://eu.i.posthog.com"]);
const DEFAULT_FALLOW_ENDPOINT = "https://api.fallow.cloud";
const DEFAULT_FALLOW_PROJECT_ID = "isagentready/isagentready";
const PUBLISHABLE_KEY_PREFIX = "fallow_pub_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

const isAllowedCoverageEndpoint = (endpoint: string): boolean => {
  if (!URL.canParse(endpoint)) {
    return false;
  }
  const url = new URL(endpoint);
  if (url.origin === DEFAULT_FALLOW_ENDPOINT) {
    return true;
  }
  return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
};

const trimmedOrDefault = (env: object, key: string, fallback: string): string => {
  const trimmed = stringValue(env, key)?.trim() ?? "";
  return trimmed === "" ? fallback : trimmed;
};

const validPublishableKey = (env: object): string | null => {
  const apiKey = stringValue(env, "FALLOW_BROWSER_INGEST_KEY");
  return apiKey !== null && apiKey.startsWith(PUBLISHABLE_KEY_PREFIX) ? apiKey : null;
};

const validCommitSha = (env: object): string | null => {
  const commitSha = stringValue(env, "FALLOW_COMMIT_SHA");
  return commitSha !== null && COMMIT_SHA.test(commitSha) ? commitSha : null;
};

const isBrowserCoverageOptedIn = (env: object): boolean => {
  const flag = stringValue(env, "FALLOW_BROWSER_COVERAGE");
  return flag === "1" || flag === "true";
};

/**
 * The Fallow Cloud browser coverage configuration: only the main site, an explicit opt-in
 * (`FALLOW_BROWSER_COVERAGE` set to `true` or `1`), a publishable ingest key (`fallow_pub_k1_`),
 * a 40-hex commit SHA, and an allowed ingest endpoint. Server keys and full keys are refused so
 * they never reach page HTML.
 */
const browserCoverageConfig = (env: object, siteKey: SiteKey): BrowserCoverageConfig | null => {
  if (siteKey !== "isagentready" || !isBrowserCoverageOptedIn(env)) {
    return null;
  }
  const apiKey = validPublishableKey(env);
  const commitSha = validCommitSha(env);
  const endpoint = trimmedOrDefault(env, "FALLOW_API_URL", DEFAULT_FALLOW_ENDPOINT);
  if (apiKey === null || commitSha === null || !isAllowedCoverageEndpoint(endpoint)) {
    return null;
  }
  return {
    apiKey,
    commitSha,
    endpoint,
    projectId: trimmedOrDefault(env, "FALLOW_PROJECT_ID", DEFAULT_FALLOW_PROJECT_ID),
  };
};

const stringValue = (env: object, key: string): string | null => {
  const value: unknown = Reflect.get(env, key);
  return typeof value === "string" && value !== "" ? value : null;
};

/**
 * The PostHog configuration of `IsagentreadyWeb.Analytics.config/1`: only the main site, a token
 * with the `phc_` prefix and an allowed ingestion host. Each other value turns analytics off.
 */
const analyticsConfig = (env: object, siteKey: SiteKey): AnalyticsConfig | null => {
  const token = stringValue(env, "POSTHOG_PROJECT_TOKEN");
  const host = stringValue(env, "POSTHOG_HOST") ?? "https://eu.i.posthog.com";
  return siteKey === "isagentready" &&
    token !== null &&
    token.startsWith("phc_") &&
    analyticsHosts.has(host)
    ? { token, host }
    : null;
};

/** The facts of the methodology of every new scan (2027-01). */
const methodology: MethodologyFacts = {
  version: currentMethodologyVersion,
  checkpointCount: currentCheckpointCount,
  categoryCount: currentCategoryCount,
};

export const shellConfig = (env: object, siteKey: SiteKey): ShellConfig => ({
  siteKey,
  methodology,
  analytics: analyticsConfig(env, siteKey),
  browserCoverage: browserCoverageConfig(env, siteKey),
  contactEmail: stringValue(env, "CONTACT_EMAIL"),
  rankingsRebuildNotice: stringValue(env, "RANKINGS_REBUILD_NOTICE") === "true",
  publishedBenchmark: false,
});
