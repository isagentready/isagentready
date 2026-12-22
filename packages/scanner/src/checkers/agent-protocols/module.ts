/**
 * The contract between the composition of the `agent_protocols` checker
 * (`AgentProtocolChecker`) and its protocol modules (`AgentProtocols.*`).
 *
 * Each protocol module is one Elixir module. Its interface below names the
 * public functions that the composition calls, with the Elixir arguments in
 * the same order. The `fetcher` argument of Elixir is the `Fetcher` service
 * in the requirements of the effect. A probe does not fail: it turns each
 * fetch error into a checkpoint or into evidence, as the Elixir function
 * turns `{:error, reason}` into a map. The composition runs the probes with
 * `runParallel` and gives a timed out probe the timeout checkpoint.
 *
 * A module that the Elixir code calls in two steps (a probe in stage 1 and a
 * checkpoint in a later stage) returns a builder from its probe. The builder
 * holds the probe evidence, so the composition does not read its shape.
 *
 * How to add a module:
 *
 * 1. Implement the interface in `agent-protocols/<module>.ts`.
 * 2. In `checkers/agent-protocols.ts`, change the entry of the module in
 *    `protocolModules` from the `notPorted` stub to the implementation.
 *
 * Do not change this file to add a module. A change of an interface needs
 * an agreement between both units.
 */
import type { CheckerRules } from "../../checker-rules.ts";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../checkpoint.ts";
import type { Fetcher, Headers } from "../../fetcher.ts";
import type { HtmlDocument } from "../../html-analyzer.ts";
import type { JsonValue } from "../../json.ts";

/** A probe of a protocol module: a fetch through the scan cache that does not fail. */
export type Probe<A> = Effect.Effect<A, never, Fetcher>;

/** A decoded JSON object (an Elixir map from `Jason.decode/1`). */
export type JsonObject = Readonly<Record<string, JsonValue>>;

/**
 * `LiveVerification.mcp_session()`: the read-only MCP session of a passed
 * 4.20 check. Later checks (4.25, 4.26) read the listed tools and resources.
 */
export interface McpSession {
  readonly base_url: string;
  readonly endpoint: string;
  readonly era: "modern" | "legacy";
  /** The session headers for later requests (`Mcp-Session-Id`, `MCP-Protocol-Version`). */
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly tools: ReadonlyArray<JsonObject>;
  readonly resources: ReadonlyArray<JsonObject>;
}

/**
 * One page of `DocsAnswer.probe/3`. `status` is `null` when the fetch failed.
 * `html` is `""` when the response has no text body.
 */
export interface DocsPage {
  readonly url: string;
  readonly status: number | null;
  readonly html: string;
}

// ── Modules of the core unit ────────────────────────────────────────────────

/** `AgentProtocols.A2A`: 4.3. The JSON is the valid Agent Card, for 4.16 (AP2). */
export interface A2AModule {
  readonly check: (
    baseUrl: string,
    domain: string,
  ) => Probe<{ readonly checkpoint: Checkpoint; readonly json: JsonObject | null }>;
}

// ── Modules of the extended unit ────────────────────────────────────────────

/** `AgentProtocols.ApiHygiene`: 4.22, 4.23 and 4.24. */
export interface ApiHygieneModule {
  /** `error_responses/3`: 4.22. `openapi` is the OpenAPI document of 4.5, or `null`. */
  readonly errorResponses: (
    baseUrl: string,
    openapi: JsonObject | null,
    texts?: CheckerRules["evidenceTexts"],
    probeBase?: CheckerRules["errorProbeBase"],
  ) => Probe<Checkpoint>;
  /** `rate_limit_headers/1`: 4.23 from the checkpoints of 4.19 and 4.22, in that order. */
  readonly rateLimitHeaders: (probes: ReadonlyArray<Checkpoint>) => Checkpoint;
  /** `docs_discoverability/5`: 4.24. `doc` is `undefined` when the page does not parse. */
  readonly docsDiscoverability: (
    doc: HtmlDocument | undefined,
    headers: Headers,
    pageUrl: string,
    apiSurface: boolean,
    pageAvailable: boolean,
  ) => Checkpoint;
  /** `docs_link_url/3`: the docs link of the home page, or `null`. */
  readonly docsLinkUrl: (
    doc: HtmlDocument | undefined,
    headers: Headers,
    pageUrl: string,
  ) => string | null;
}

/** `AgentProtocols.Commerce`: 4.12 to 4.16. */
export interface CommerceModule {
  /** `site?/1`: the storefront heuristic. */
  readonly isSite: (html: string) => boolean;
  readonly x402: (baseUrl: string, commerce: boolean) => Probe<Checkpoint>;
  readonly mpp: (baseUrl: string, commerce: boolean) => Probe<Checkpoint>;
  readonly ucp: (baseUrl: string, commerce: boolean) => Probe<Checkpoint>;
  readonly acp: (baseUrl: string, commerce: boolean) => Probe<Checkpoint>;
  /** `ap2/2`: 4.16 from the Agent Card of 4.3, or `null`. */
  readonly ap2: (
    a2a: JsonObject | null,
    commerce: boolean,
    rule?: "legacy" | "capabilities",
  ) => Checkpoint;
}

/** `AgentProtocols.AgentCheckout`: 4.27. */
export interface AgentCheckoutModule {
  /**
   * `probe/4`. The builder is `checkpoint/1` of the probe result. With
   * `commerce` false, the probe sends no request and the builder gives the
   * skip of `checkpoint(:not_commerce)`.
   */
  readonly probe: (baseUrl: string, html: string, commerce: boolean) => Probe<() => Checkpoint>;
  /** `checkpoint(:not_commerce)`: the skip when the final surfaces have no commerce. */
  readonly notCommerce: () => Checkpoint;
}

/** `AgentProtocols.Skills`: 4.11. */
export interface SkillsModule {
  readonly check: (baseUrl: string) => Probe<Checkpoint>;
}

/** `AgentProtocols.AICatalog`: 4.21. */
export interface AiCatalogModule {
  readonly check: (
    baseUrl: string,
    headers: Headers,
    html: string,
    pageUrl: string,
  ) => Probe<Checkpoint>;
}

/** `AgentProtocols.NLWeb`: 4.26. */
export interface NlwebModule {
  /** `probe/2`. The builder is `checkpoint/2` of the probe result and the 4.20 session. */
  readonly probe: (baseUrl: string) => Probe<(session: McpSession | null) => Checkpoint>;
}

/** The builder of 4.28: `SdkCli.check/3` with the probe sources. */
export type SdkCliBuilder = (homeHtml: string, docsPages: ReadonlyArray<DocsPage>) => Checkpoint;

/** `AgentProtocols.SdkCli`: 4.28. */
export interface SdkCliModule {
  /** `probe/3`. `docsUrl` is the docs link of the home page, or `null`. */
  readonly probe: (baseUrl: string, docsUrl: string | null) => Probe<SdkCliBuilder>;
  /** `check/3` with empty sources (`%{}`), after the probe timed out. */
  readonly withoutSources: SdkCliBuilder;
}

/** `AgentProtocols.DocsAnswer`: 4.30. */
export interface DocsAnswerModule {
  /** `probe/3`. `siteUrl` is the scanned page. */
  readonly probe: (docsUrl: string | null, siteUrl: string) => Probe<ReadonlyArray<DocsPage>>;
  /**
   * `checkpoint/2` with the 4.24 checkpoint and the pages. The composition
   * handles the timeout clause itself: it passes the timeout checkpoint on.
   */
  readonly checkpoint: (docsLink: Checkpoint | null, pages: ReadonlyArray<DocsPage>) => Checkpoint;
}

/** `AgentProtocols.AgentTaskAccess`: 4.29. It sends no requests. */
export interface AgentTaskAccessModule {
  /** `check/3` with the surfaces, the 4.20 checkpoint and the 4.28 checkpoint. */
  readonly check: (
    surfaces: ReadonlyArray<string>,
    mcpLive: Checkpoint | null,
    sdkCli: Checkpoint | null,
  ) => Checkpoint;
}

/**
 * The modules of the extended unit, as the composition reads them. The core
 * unit implements the other modules (`Support`, `Discovery`, `WebMCP`, `MCP`,
 * `MCPResponse`, `MCPApps`, `OpenAPI`, `LiveVerification`, `A2A`) and calls
 * them directly.
 */
export interface ProtocolModules {
  readonly apiHygiene: ApiHygieneModule;
  readonly commerce: CommerceModule;
  readonly agentCheckout: AgentCheckoutModule;
  readonly skills: SkillsModule;
  readonly docsAnswer: DocsAnswerModule;
  readonly sdkCli: SdkCliModule;
  readonly aiCatalog: AiCatalogModule;
  readonly nlweb: NlwebModule;
  readonly agentTaskAccess: AgentTaskAccessModule;
}

/** The names of all protocol modules, with the unit that owns the port. */
export const protocolModuleNames = [
  { name: "support", elixir: "Support", unit: "core" },
  { name: "discovery", elixir: "Discovery", unit: "core" },
  { name: "webMcp", elixir: "WebMCP", unit: "core" },
  { name: "mcp", elixir: "MCP", unit: "core" },
  { name: "mcpResponse", elixir: "MCPResponse", unit: "core" },
  { name: "mcpApps", elixir: "MCPApps", unit: "core" },
  { name: "openApi", elixir: "OpenAPI", unit: "core" },
  { name: "liveVerification", elixir: "LiveVerification", unit: "core" },
  { name: "a2a", elixir: "A2A", unit: "core" },
  { name: "apiHygiene", elixir: "ApiHygiene", unit: "extended" },
  { name: "commerce", elixir: "Commerce", unit: "extended" },
  { name: "agentCheckout", elixir: "AgentCheckout", unit: "extended" },
  { name: "skills", elixir: "Skills", unit: "extended" },
  { name: "docsAnswer", elixir: "DocsAnswer", unit: "extended" },
  { name: "sdkCli", elixir: "SdkCli", unit: "extended" },
  { name: "aiCatalog", elixir: "AICatalog", unit: "extended" },
  { name: "nlweb", elixir: "NLWeb", unit: "extended" },
  { name: "agentTaskAccess", elixir: "AgentTaskAccess", unit: "extended" },
] as const satisfies ReadonlyArray<{
  readonly name: string;
  readonly elixir: string;
  readonly unit: "core" | "extended";
}>;

// ── The not ported result ───────────────────────────────────────────────────

/**
 * The result of a module that is not ported yet: a skip with the checkpoint
 * id and maximum score of the Elixir module, and the skip reason
 * `not_ported`. A scan with a stub gives a complete category result.
 */
export const notPortedCheckpoint = (id: string, maxScore: number): Checkpoint => ({
  id,
  name: "Not ported",
  status: "skip",
  score: 0,
  max_score: maxScore,
  details: "Skipped - prerequisite check not met.",
  evidence: { skip_reason: "not_ported" },
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});

const stub = (id: string, maxScore: number): Probe<Checkpoint> =>
  Effect.sync(() => notPortedCheckpoint(id, maxScore));

/**
 * The stubs of the extended unit. Each entry gives the not ported result.
 * The registry in `checkers/agent-protocols.ts` uses a stub until the module
 * is ported.
 */
export const notPortedModules: ProtocolModules = {
  apiHygiene: {
    errorResponses: () => stub("4.22", 10),
    rateLimitHeaders: () => notPortedCheckpoint("4.23", 5),
    docsDiscoverability: () => notPortedCheckpoint("4.24", 5),
    docsLinkUrl: () => null,
  },
  commerce: {
    isSite: () => false,
    x402: (_baseUrl, commerce) => stub("4.12", commerce ? 5 : 0),
    mpp: (_baseUrl, commerce) => stub("4.13", commerce ? 5 : 0),
    ucp: (_baseUrl, commerce) => stub("4.14", commerce ? 5 : 0),
    acp: (_baseUrl, commerce) => stub("4.15", commerce ? 5 : 0),
    ap2: (_a2a, commerce) => notPortedCheckpoint("4.16", commerce ? 5 : 0),
  },
  agentCheckout: {
    probe: (_baseUrl, _html, commerce) =>
      Effect.sync(() => () => notPortedCheckpoint("4.27", commerce ? 5 : 0)),
    notCommerce: () => notPortedCheckpoint("4.27", 0),
  },
  skills: { check: () => stub("4.11", 10) },
  docsAnswer: {
    probe: () => Effect.sync((): ReadonlyArray<DocsPage> => []),
    checkpoint: () => notPortedCheckpoint("4.30", 10),
  },
  sdkCli: {
    probe: () => Effect.sync(() => () => notPortedCheckpoint("4.28", 5)),
    withoutSources: () => notPortedCheckpoint("4.28", 5),
  },
  aiCatalog: { check: () => stub("4.21", 10) },
  nlweb: { probe: () => Effect.sync(() => () => notPortedCheckpoint("4.26", 0)) },
  agentTaskAccess: { check: () => notPortedCheckpoint("4.29", 5) },
};
