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
import type { AnalyticsConfig, MethodologyFacts, ShellConfig } from "./context.ts";
import type { SiteKey } from "./site.ts";

const analyticsHosts = new Set(["https://eu.i.posthog.com"]);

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
  contactEmail: stringValue(env, "CONTACT_EMAIL"),
  rankingsRebuildNotice: stringValue(env, "RANKINGS_REBUILD_NOTICE") === "true",
  publishedBenchmark: false,
});
