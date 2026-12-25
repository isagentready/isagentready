/**
 * Port of `AgentProtocolChecker`: the composition of the `agent_protocols`
 * checker (Agent Protocols, category 4). The scanner imports only the
 * checker and `applyFinalSurfaces`.
 *
 * Stage 1 runs the discovery probes at the same time. Stage 2 runs the live
 * checks that need the documents of stage 1. 4.25 runs after 4.20 in its own
 * budget. Each stage gets at most its budget and never more than the time
 * that is left before the category deadline, so a slow stage can only time
 * out its own checkpoints. A probe that times out or dies gives the timeout
 * checkpoint of its id.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import type { Checker, CheckerInput, FinalSurfacesHook } from "../checker.ts";
import {
  advertise,
  type CheckerRules,
  notMeasuredTimeout,
  probeTimeoutCheckpoint,
} from "../checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../checkpoint.ts";
import type { Fetcher } from "../fetcher.ts";
import { isFields } from "../fields.ts";
import { extractBaseUrl, extractDomain, runParallel } from "../helpers.ts";
import { type HtmlDocument, parseHtml } from "../html-analyzer.ts";
import { monotonicMillis } from "../nondeterminism.ts";
import { a2aModule } from "./agent-protocols/a2a.ts";
import { apiHygiene } from "./agent-protocols/api-hygiene.ts";
import { commerce } from "./agent-protocols/commerce.ts";
import { agentCheckout } from "./agent-protocols/agent-checkout.ts";
import { skills } from "./agent-protocols/skills.ts";
import { docsAnswer } from "./agent-protocols/docs-answer.ts";
import { sdkCli } from "./agent-protocols/sdk-cli.ts";
import { aiCatalog, type CatalogDiscovery, discoverCatalog } from "./agent-protocols/ai-catalog.ts";
import { nlweb } from "./agent-protocols/nlweb.ts";
import { agentTaskAccess } from "./agent-protocols/agent-task-access.ts";
import { agentsJson, apiCatalog } from "./agent-protocols/discovery.ts";
import {
  type McpVerification,
  verifyMcpSession,
  verifyOpenapi,
} from "./agent-protocols/live-verification.ts";
import { plainMcpLive } from "./agent-protocols/mcp-live-texts.ts";
import { mcpApps } from "./agent-protocols/mcp-apps.ts";
import {
  type McpDiscovery,
  mcpDiscovery,
  mcpQuality,
  discoverCatalogCard,
  discoveredQuality,
  liveProbeCard,
} from "./agent-protocols/mcp.ts";
import {
  type DocsPage,
  type JsonObject,
  type McpSession,
  type Probe,
  type ProtocolModules,
  type SdkCliBuilder,
} from "./agent-protocols/module.ts";
import { hasOperations, openApiCheck, openApiQuality } from "./agent-protocols/open-api.ts";
import {
  type ExternalJs,
  labelExplainer,
  externalJs,
  isCurrentDeclarative,
  mergeExternalJs,
  documentScriptUrls,
  scriptUrls,
  webMcpDeclarative,
  webMcpQuality,
} from "./agent-protocols/web-mcp.ts";
import { surfaceClassifier } from "./surfaces.ts";

/**
 * The protocol modules of the extended unit. Replace a stub entry with the
 * implementation when the module is ported. See `agent-protocols/module.ts`.
 */
export const protocolModules: ProtocolModules = {
  apiHygiene,
  commerce,
  agentCheckout,
  skills,
  docsAnswer,
  sdkCli,
  aiCatalog,
  nlweb,
  agentTaskAccess,
};

/** The budgets of the composition in milliseconds. Tests set smaller values. */
export interface AgentProtocolsTiming {
  /** The deadline of the category, 1 s below the 15 s scanner limit for one checker. */
  readonly categoryDeadline: number;
  /** The budget of one parallel stage. */
  readonly stageTimeout: number;
  /** The budget of 4.25 after 4.20 has its result. */
  readonly mcpAppsTimeout: number;
}

export const defaultTiming: AgentProtocolsTiming = {
  categoryDeadline: 14_000,
  stageTimeout: 14_000,
  mcpAppsTimeout: 4_000,
};

const clockLabel = "agent_protocols.clock";
const minMcpAppsBudget = 250;

/** The maximum score of the timeout checkpoint of each probe that can time out. */
const timeoutMaxScores = {
  a2a: 25,
  mcp: 10,
  openapi: 20,
  agentsJson: 10,
  apiCatalog: 10,
  skills: 10,
  commerce: 5,
  mcpQuality: 0,
  aiCatalog: 10,
  nlweb: 0,
  sdkCli: 5,
  docsPages: 10,
  openapiLive: 10,
  mcpLive: 10,
  errorResponses: 10,
  mcpApps: 10,
} as const;

/**
 * The stage budgets of the rule `protocolBudgets: "fixed"`. Each stage has
 * its own budget, so a slow discovery probe does not shorten a live check.
 * The discovery stage has 10 s (owner decision of 2026-12-05). The shadow
 * run with 7 s gave a discovery timeout in 7.8 percent of the scans.
 */
const fixedBudgets = { discovery: 10_000, live: 5_000, apps: 1_500 } as const;

/** The time for the scripts of a page target, the only requests of its agent protocols checker. */
export const pageProtocolBudgetMillis = fixedBudgets.discovery;

/**
 * The limit of the agent protocols checker under `protocolBudgets: "fixed"`:
 * the three stage budgets (16.5 s) plus 1.5 s for the work between the
 * stages. The other checkers keep the 15 s limit of the scanner.
 */
export const fixedProtocolCheckerTimeoutMillis =
  fixedBudgets.discovery + fixedBudgets.live + fixedBudgets.apps + 1_500;

const nonEmptyList = (value: unknown): boolean => Arr.isArray(value) && value.length > 0;

/**
 * The types of the security schemes of an OpenAPI document (`apiKey`,
 * `http`, `oauth2`, `openIdConnect`) when the document or one operation
 * requires a security scheme, sorted and without duplicates. The walk reads
 * each path item once.
 */
const usedSecuritySchemes = (json: Readonly<Record<string, unknown>>): Array<string> => {
  const components = json["components"];
  const schemes = isFields(components) ? components["securitySchemes"] : undefined;
  if (!isFields(schemes)) {
    return [];
  }
  const paths = json["paths"];
  const required =
    nonEmptyList(json["security"]) ||
    (isFields(paths) &&
      Arr.some(
        Rec.values(paths),
        (item) =>
          isFields(item) &&
          Arr.some(
            Rec.values(item),
            (operation) => isFields(operation) && nonEmptyList(operation["security"]),
          ),
      ));
  if (!required) {
    return [];
  }
  const types = Arr.flatMap(Rec.values(schemes), (scheme): ReadonlyArray<string> => {
    const type = isFields(scheme) ? scheme["type"] : undefined;
    return typeof type === "string" &&
      Arr.contains(["apiKey", "http", "oauth2", "openIdConnect"], type)
      ? [type]
      : [];
  });
  return Arr.sort(Arr.dedupe(types), Order.String);
};

/** 4.5 is partial for a document without operations (`openApiWithoutOperations: "partial"`). */
const withoutOperations = (
  rules: CheckerRules,
  checkpoint: Checkpoint,
  json: JsonObject | null,
): Checkpoint =>
  rules.openApiWithoutOperations === "partial" &&
  checkpoint.status === "pass" &&
  json !== null &&
  !hasOperations(json)
    ? {
        ...checkpoint,
        status: "partial",
        score: checkpoint.max_score / 2,
        reason_code: "openapi_no_operations",
        details: "OpenAPI document at %{url} has no callable operations under paths.",
      }
    : checkpoint;

/** 4.5: the operations rule, the security schemes and the `api` advertisement. */
const advertisedOpenApi = (
  rules: CheckerRules,
  checkpoint: Checkpoint,
  first: StageOne,
): Checkpoint => {
  const json = first.openapi.json;
  const adjusted = withoutOperations(rules, checkpoint, json);
  const withSchemes: Checkpoint =
    json === null
      ? adjusted
      : {
          ...adjusted,
          evidence: { ...adjusted.evidence, security_schemes: usedSecuritySchemes(json) },
        };
  // Only a parsed OpenAPI or Swagger document advertises a REST API: a
  // plain answer on an OpenAPI path is no interface.
  const found = json !== null;
  return found ? advertise(rules, withSchemes, ["api"]) : withSchemes;
};

/** 4.4: no `api` surface from an MCP card, and the `mcp` advertisement of a found card. */
const advertisedMcpCard = (
  rules: CheckerRules,
  checkpoint: Checkpoint,
  first: StageOne,
): Checkpoint => {
  const bindings = checkpoint.details_bindings ?? {};
  const withoutApi: Checkpoint =
    "surface_evidence" in bindings
      ? { ...checkpoint, details_bindings: { ...bindings, surface_evidence: ["mcp"] } }
      : checkpoint;
  return !first.mcpAdvertised ? withoutApi : advertise(rules, withoutApi, ["mcp"]);
};

const isMcpAdvertisement = (checkpoint: Checkpoint): boolean =>
  checkpoint.status === "pass" || checkpoint.evidence?.["http_auth_challenge"] === true;

/** 4.20: a working server advertises `mcp`; without an MCP server the check does not apply. */
const advertisedMcpLive = (
  rules: CheckerRules,
  checkpoint: Checkpoint,
  first: StageOne,
): Checkpoint => {
  if (isMcpAdvertisement(checkpoint)) {
    return advertise(rules, checkpoint, ["mcp"]);
  }
  if (first.mcp.checkpoint.reason_code === notMeasuredTimeout) {
    return probeTimeoutCheckpoint(rules, "4.20", 15);
  }
  if (first.mcpAdvertised && checkpoint.status === "skip" && checkpoint.reason_code == null) {
    return first.probeCard === null
      ? { ...checkpoint, reason_code: "not_measured_unsupported" }
      : judgedSkip(checkpoint, first.probeCard);
  }
  return !first.mcpAdvertised && checkpoint.reason_code !== notMeasuredTimeout
    ? {
        ...checkpoint,
        status: "skip",
        score: 0,
        max_score: 0,
        reason_code: null,
        details: "The site advertises no MCP server, so live MCP verification does not apply.",
        recommendation: null,
      }
    : checkpoint;
};

/**
 * 4.20 for an advertised MCP server that the live probe skipped (rule 2): a
 * card without an endpoint fails; a transport or an endpoint that our probe
 * does not support is not measured, so the server never escapes its category.
 */
const judgedSkip = (checkpoint: Checkpoint, card: JsonObject): Checkpoint => {
  const missing =
    checkpoint.evidence?.["skip_reason"] === "unsafe_or_missing_endpoint" &&
    card["transport"] === undefined &&
    typeof card["endpoint"] !== "string" &&
    typeof card["url"] !== "string";
  return missing
    ? {
        ...checkpoint,
        status: "fail",
        score: 0,
        max_score: 15,
        reason_code: "mcp_live_endpoint_missing",
        details: "The MCP server card names no endpoint, so an agent cannot reach the server.",
        recommendation: "Name the endpoint of the MCP server in the transport of the server card.",
      }
    : {
        ...checkpoint,
        reason_code: "not_measured_unsupported",
        details:
          "The MCP server card names a transport or an endpoint that the scanner does not probe, so the live check is not measured.",
      };
};

type Adjustment = (rules: CheckerRules, checkpoint: Checkpoint, first: StageOne) => Checkpoint;

/** The 2027-01 rules of the checkpoints of the stage results, by id. */
const adjustments: ReadonlyMap<string, Adjustment> = new Map<string, Adjustment>([
  ["4.5", advertisedOpenApi],
  ["4.4", advertisedMcpCard],
  [
    "4.10",
    (rules, checkpoint) =>
      checkpoint.status === "pass" && checkpoint.evidence?.["service_desc"] === true
        ? advertise(rules, checkpoint, ["api"])
        : checkpoint,
  ],
  [
    "4.20",
    (rules, checkpoint, first) => {
      const live = advertisedMcpLive(rules, checkpoint, first);
      return rules.evidenceTexts === "plain" ? plainMcpLive(live) : live;
    },
  ],
]);

/**
 * The 2027-01 rules on the stage results: 4.5 is partial for a document
 * without operations, 4.4 no longer marks the `api` surface, 4.20 skips
 * without an MCP surface, and each found interface document advertises its
 * surface. Under the rules of older versions each checkpoint stays the same.
 */
const advertised = (rules: CheckerRules, checkpoint: Checkpoint, first: StageOne): Checkpoint => {
  const adjust = rules.surfaces === "advertised" ? adjustments.get(checkpoint.id) : undefined;
  return adjust === undefined ? checkpoint : adjust(rules, checkpoint, first);
};

/** The page has a WebMCP signal: 4.1 found a declarative or imperative WebMCP use. */
export const hasWebMcpSignal = (checkpoints: ReadonlyArray<Checkpoint>): boolean =>
  Arr.some(
    checkpoints,
    (checkpoint) =>
      checkpoint.id === "4.1" &&
      checkpoint.status !== "skip" &&
      checkpoint.reason_code !== "webmcp_missing",
  );

const skipped = (checkpoint: Checkpoint, details: string): Checkpoint => ({
  ...checkpoint,
  status: "skip",
  score: 0,
  max_score: 0,
  reason_code: null,
  details,
  details_bindings: null,
  recommendation: null,
});

const taskAccessRecommendation =
  "Give agents a direct task path: serve a public MCP server that answers tools/list and lists a tool with an action. A CLI without a verified MCP server gives partial credit.";

/**
 * The applicability rules of `2027-01` on the checkpoints of this checker:
 * 4.9 applies only to a page with a WebMCP signal, and 4.29 skips when no
 * task surface exists. The recommendation of 4.29 offers no CLI alternative. Under older rules each checkpoint stays the same.
 */
const scopedTo2027 = (
  rules: CheckerRules,
  checkpoints: ReadonlyArray<Checkpoint>,
): ReadonlyArray<Checkpoint> => {
  const webMcp = hasWebMcpSignal(checkpoints);
  return Arr.map(checkpoints, (checkpoint) => {
    if (checkpoint.id === "4.9" && rules.webMcpScope === "webmcp_signal" && !webMcp) {
      return skipped(
        checkpoint,
        "The page has no WebMCP signal, so WebMCP surface coverage does not apply.",
      );
    }
    if (checkpoint.id === "4.29" && rules.taskAccessWithoutSurface === "skip") {
      return checkpoint.reason_code === "agent_task_scope_unknown"
        ? skipped(
            checkpoint,
            "The site has no task interface, so agent task access does not apply.",
          )
        : checkpoint.recommendation === null
          ? checkpoint
          : { ...checkpoint, recommendation: taskAccessRecommendation };
    }
    return checkpoint;
  });
};

/** One probe in a budget: its value, or the fallback after a timeout or a defect. */
const withBudget = <A>(
  probe: Probe<A>,
  budget: number,
  fallback: () => A,
): Effect.Effect<A, never, Fetcher> =>
  Effect.map(runParallel([probe], budget), ([result]) =>
    result?._tag === "Ok" ? result.value : fallback(),
  );

/** A probe whose timeout gives the timeout checkpoint of its id. */
const checkpointProbe = (
  rules: CheckerRules,
  probe: Probe<Checkpoint>,
  budget: number,
  id: string,
  maxScore: number,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  withBudget(probe, budget, () => probeTimeoutCheckpoint(rules, id, maxScore));

const sumScores = (
  checkpoints: ReadonlyArray<Checkpoint>,
): Pick<CategoryResult, "score" | "max_score"> => ({
  score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.score),
  max_score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.max_score),
});

/** The inputs that every stage reads. */
interface Context {
  readonly input: CheckerInput;
  readonly modules: ProtocolModules;
  readonly pageUrl: string;
  readonly baseUrl: string;
  readonly domain: string;
  readonly doc: HtmlDocument;
  readonly surfaces: ReadonlyArray<string>;
  readonly commerce: boolean;
  readonly commerceMax: number;
  readonly pageAvailable: boolean;
  readonly docsUrl: string | null;
}

const makeContext = (input: CheckerInput, modules: ProtocolModules): Context => {
  const pageUrl = input.url;
  const doc = parseHtml(input.html) ?? [];
  const surfaces = input.surfaces;
  // The same commerce evidence as the surface classifier: the storefront
  // heuristic or a commerce surface from an earlier checker (2.3).
  const commerce = modules.commerce.isSite(input.html) || Arr.contains(surfaces, "commerce");
  return {
    input,
    modules,
    pageUrl,
    baseUrl: extractBaseUrl(pageUrl),
    domain: extractDomain(pageUrl),
    doc,
    surfaces,
    commerce,
    commerceMax: commerce ? timeoutMaxScores.commerce : 0,
    pageAvailable:
      Number.isInteger(input.pageStatus) && input.pageStatus >= 200 && input.pageStatus <= 299,
    docsUrl: modules.apiHygiene.docsLinkUrl(doc, input.headers, pageUrl),
  };
};

/** The docs pages of the probe, or the timeout of 4.30. */
type DocsProbe =
  | { readonly _tag: "Pages"; readonly pages: ReadonlyArray<DocsPage> }
  | {
      readonly _tag: "TimedOut";
    };

const protocolDocuments = (context: Context, budget: number) =>
  Effect.gen(function* () {
    const { baseUrl, domain, input, modules, pageUrl } = context;
    const { rules } = input;
    const timedCard = (): McpDiscovery => ({
      checkpoint: probeTimeoutCheckpoint(rules, "4.4", timeoutMaxScores.mcp),
      json: null,
      endpoint: null,
    });
    const catalogTimeout = (): CatalogDiscovery => ({
      checkpoint: probeTimeoutCheckpoint(rules, "4.21", timeoutMaxScores.aiCatalog),
      cards: [],
    });
    if (rules.mcpDiscovery === "legacy") {
      const results = yield* Effect.all(
        {
          mcp: withBudget(mcpDiscovery(baseUrl, domain), budget, timedCard),
          mcpQuality: checkpointProbe(
            rules,
            mcpQuality(baseUrl, rules.mcpCardAuth),
            budget,
            "4.18",
            timeoutMaxScores.mcpQuality,
          ),
          aiCatalog: checkpointProbe(
            rules,
            modules.aiCatalog.check(baseUrl, input.headers, input.html, pageUrl),
            budget,
            "4.21",
            timeoutMaxScores.aiCatalog,
          ),
        },
        { concurrency: "unbounded" },
      );
      return { ...results, mcpAdvertised: results.mcp.json !== null, probeCard: results.mcp.json };
    }
    const catalog = yield* Effect.cached(
      withBudget(
        discoverCatalog(baseUrl, input.headers, input.html, pageUrl, true),
        budget,
        catalogTimeout,
      ),
    );
    const [discovery, mcp] = yield* Effect.all(
      [
        catalog,
        withBudget(
          Effect.flatMap(catalog, (result) => discoverCatalogCard(baseUrl, domain, result.cards)),
          budget,
          timedCard,
        ),
      ],
      { concurrency: "unbounded" },
    );
    return {
      mcp,
      probeCard: mcp.json === null ? null : liveProbeCard(baseUrl, mcp.json),
      mcpAdvertised: discovery.cards.length > 0 || mcp.json !== null,
      aiCatalog: discovery.checkpoint,
      mcpQuality:
        mcp.checkpoint.reason_code === notMeasuredTimeout
          ? probeTimeoutCheckpoint(rules, "4.18", 0)
          : discoveredQuality(mcp, rules.mcpCardAuth),
    };
  });

/** Stage 1: the discovery probes. A probe that times out gives its timeout result. */
const stageOne = (context: Context, budget: number) => {
  const { modules, baseUrl, domain, pageUrl, commerce, commerceMax, input } = context;
  const rules = input.rules;
  const probe = (effect: Probe<Checkpoint>, id: string, maxScore: number) =>
    checkpointProbe(rules, effect, budget, id, maxScore);
  return Effect.all(
    {
      a2a: withBudget(a2aModule.check(baseUrl, domain), budget, () => ({
        checkpoint: probeTimeoutCheckpoint(rules, "4.3", timeoutMaxScores.a2a),
        json: null,
      })),
      documents: protocolDocuments(context, budget),
      openapi: withBudget(
        openApiCheck(baseUrl, rules.openApiDiscovery, rules.probeTimeout),
        budget,
        () => ({
          checkpoint: probeTimeoutCheckpoint(rules, "4.5", timeoutMaxScores.openapi),
          json: null,
          endpoint: null,
        }),
      ),
      agentsJson: Arr.contains(rules.retired, "4.6")
        ? Effect.succeed<Checkpoint | null>(null)
        : probe(agentsJson(baseUrl, domain), "4.6", timeoutMaxScores.agentsJson),
      apiCatalog: probe(
        apiCatalog(baseUrl, rules.surfaces === "advertised"),
        "4.10",
        timeoutMaxScores.apiCatalog,
      ),
      skills: probe(modules.skills.check(baseUrl), "4.11", timeoutMaxScores.skills),
      x402: probe(modules.commerce.x402(baseUrl, commerce), "4.12", commerceMax),
      mpp: probe(modules.commerce.mpp(baseUrl, commerce), "4.13", commerceMax),
      ucp: probe(modules.commerce.ucp(baseUrl, commerce), "4.14", commerceMax),
      acp: probe(modules.commerce.acp(baseUrl, commerce), "4.15", commerceMax),
      nlweb: withBudget(
        modules.nlweb.probe(baseUrl),
        budget,
        () => () => probeTimeoutCheckpoint(rules, "4.26", timeoutMaxScores.nlweb),
      ),
      checkout: withBudget(
        modules.agentCheckout.probe(baseUrl, input.html, commerce),
        budget,
        () => () => probeTimeoutCheckpoint(rules, "4.27", commerceMax),
      ),
      sdkCli: withBudget(
        modules.sdkCli.probe(baseUrl, context.docsUrl),
        budget,
        (): SdkCliBuilder => modules.sdkCli.withoutSources,
      ),
      // The docs pages feed 4.28 and 4.30. The docs link comes from the home
      // page only, so the fetch does not wait for the API evidence of 4.24.
      docsPages: withBudget(
        Effect.map(modules.docsAnswer.probe(context.docsUrl, pageUrl), (pages): DocsProbe => ({
          _tag: "Pages",
          pages,
        })),
        budget,
        (): DocsProbe => ({ _tag: "TimedOut" }),
      ),
      externalJs: externalScripts(
        input,
        rules.scriptUrls === "document"
          ? documentScriptUrls(context.doc, pageUrl)
          : scriptUrls(input.html, baseUrl),
        budget,
      ),
    },
    { concurrency: "unbounded" },
  ).pipe(Effect.map(({ documents, ...rest }) => ({ ...rest, ...documents })));
};

type StageOne = Effect.Success<ReturnType<typeof stageOne>>;

/** Stage 2: the live checks on the documents of stage 1. */
const stageTwo = (context: Context, first: StageOne, budget: number) =>
  Effect.all(
    {
      openapiLive: checkpointProbe(
        context.input.rules,
        verifyOpenapi(context.baseUrl, first.openapi.json),
        budget,
        "4.19",
        timeoutMaxScores.openapiLive,
      ),
      // A stage 2 timeout of 4.20 leaves no verified session, so 4.25 skips.
      mcpLive: withBudget(
        verifyMcpSession(context.baseUrl, first.probeCard, {
          readAuthStatus: context.input.rules.mcpDiscovery === "catalog",
        }),
        budget,
        (): McpVerification => ({
          checkpoint: probeTimeoutCheckpoint(context.input.rules, "4.20", timeoutMaxScores.mcpLive),
          session: null,
        }),
      ),
      errorResponses: checkpointProbe(
        context.input.rules,
        context.modules.apiHygiene.errorResponses(
          context.baseUrl,
          first.openapi.json,
          context.input.rules.evidenceTexts,
          context.input.rules.errorProbeBase,
        ),
        budget,
        "4.22",
        timeoutMaxScores.errorResponses,
      ),
    },
    { concurrency: "unbounded" },
  );

type StageTwo = Effect.Success<ReturnType<typeof stageTwo>>;

/** 4.25 after 4.20: its own budget, never more than the time that is left. */
const appsStage = (
  rules: CheckerRules,
  session: McpSession | null,
  budget: number,
): Effect.Effect<Checkpoint, never, Fetcher> => {
  if (session === null) {
    return mcpApps(null);
  }
  return budget >= minMcpAppsBudget
    ? checkpointProbe(rules, mcpApps(session), budget, "4.25", timeoutMaxScores.mcpApps)
    : Effect.succeed(probeTimeoutCheckpoint(rules, "4.25", timeoutMaxScores.mcpApps));
};

/** The scripts of the page that 4.1 reads, within the budget. */
const externalScripts = (input: CheckerInput, urls: ReadonlyArray<string>, budget: number) =>
  withBudget(
    externalJs(urls, input.rules.webMcpLabels === "explainer", input.rules.webMcpExecute),
    budget,
    (): ExternalJs => "none",
  );

/** The WebMCP checkpoints of the page: 4.1, 4.7 and 4.9. */
const webMcpCheckpoints = (
  input: CheckerInput,
  doc: HtmlDocument,
  external: ExternalJs,
): readonly [Checkpoint, Checkpoint, Checkpoint] => {
  const declarative = isCurrentDeclarative(doc);
  const explainer = input.rules.webMcpLabels === "explainer";
  const [formQuality, surfaceCoverage] = webMcpQuality(doc, declarative);
  return [
    mergeExternalJs(
      webMcpDeclarative(input.html, doc, explainer, input.rules.webMcpExecute),
      external,
    ),
    labelExplainer(formQuality, explainer && declarative),
    labelExplainer(surfaceCoverage, explainer),
  ];
};

/** 4.1 to 4.24 in the order of the Elixir checker. */
const baseCheckpoints = (
  context: Context,
  first: StageOne,
  second: StageTwo,
  docsLink: Checkpoint,
): ReadonlyArray<Checkpoint> => {
  const { modules, doc, input } = context;
  const [webMcp, formQuality, surfaceCoverage] = webMcpCheckpoints(input, doc, first.externalJs);
  return [
    webMcp,
    first.a2a.checkpoint,
    first.mcp.checkpoint,
    first.openapi.checkpoint,
    ...(first.agentsJson === null ? [] : [first.agentsJson]),
    formQuality,
    surfaceCoverage,
    first.apiCatalog,
    first.skills,
    first.x402,
    first.mpp,
    first.ucp,
    first.acp,
    modules.commerce.ap2(first.a2a.json, context.commerce, input.rules.ap2Extension),
    openApiQuality(first.openapi.json, first.openapi.endpoint),
    first.mcpQuality,
    second.openapiLive,
    second.mcpLive.failureKind === "deadline" && input.rules.probeTimeout === "not_measured"
      ? probeTimeoutCheckpoint(input.rules, "4.20", timeoutMaxScores.mcpLive)
      : second.mcpLive.failureKind === "auth_challenge" && input.rules.mcpDiscovery === "catalog"
        ? {
            ...second.mcpLive.checkpoint,
            evidence: { ...second.mcpLive.checkpoint.evidence, http_auth_challenge: true },
          }
        : second.mcpLive.checkpoint,
    first.aiCatalog,
    second.errorResponses,
    modules.apiHygiene.rateLimitHeaders([second.openapiLive, second.errorResponses]),
    docsLink,
  ];
};

/**
 * The surfaces of the scan so far and of this checker. Scoring decides
 * applicability from the classifier surfaces. 4.27 and 4.29 use the same
 * surfaces, so a result never shows without effect.
 */
const finalSurfaces = (context: Context, base: ReadonlyArray<Checkpoint>): ReadonlyArray<string> =>
  Arr.dedupe([
    ...context.surfaces,
    ...surfaceClassifier.classify(
      context.input.html,
      [{ category: "agent_protocols", ...sumScores(base), checkpoints: base }],
      context.input.rules.surfaces,
    ),
  ]);

/** 4.25 to 4.30: the agentready.org coverage checks of methodology 2026-10-22. */
const coverageCheckpoints = (
  context: Context,
  first: StageOne,
  second: StageTwo,
  surfaces: ReadonlyArray<string>,
  apps: Checkpoint,
  docsLink: Checkpoint,
): ReadonlyArray<Checkpoint> => {
  const { modules } = context;
  const rules = context.input.rules;
  const docs = first.docsPages;
  const sdkCli = first.sdkCli(context.input.html, docs._tag === "Pages" ? docs.pages : []);
  const mcpLive = second.mcpLive.checkpoint;
  return [
    apps,
    first.nlweb(second.mcpLive.session),
    Arr.contains(surfaces, "commerce") ? first.checkout() : modules.agentCheckout.notCommerce(),
    sdkCli,
    modules.agentTaskAccess.check(surfaces, mcpLive, sdkCli),
    docs._tag === "Pages"
      ? modules.docsAnswer.checkpoint(docsLink, docs.pages)
      : probeTimeoutCheckpoint(rules, "4.30", timeoutMaxScores.docsPages),
  ];
};

/**
 * The page target: the WebMCP checkpoints of the page. No protocol of the
 * origin is probed. A script URL resolves as in a browser: a page below the
 * root often has relative sources, which `scriptUrls` joins to the origin.
 */
const checkPageProtocols = (input: CheckerInput): Effect.Effect<CategoryResult, never, Fetcher> => {
  const doc = parseHtml(input.html) ?? [];
  const urls = documentScriptUrls(doc, input.url);
  return Effect.map(externalScripts(input, urls, pageProtocolBudgetMillis), (external) => {
    const checkpoints = scopedTo2027(input.rules, webMcpCheckpoints(input, doc, external));
    return { category: "agent_protocols", ...sumScores(checkpoints), checkpoints };
  });
};

/** `check/4` with the protocol modules and the budgets as inputs. */
export const checkAgentProtocols = (
  input: CheckerInput,
  modules: ProtocolModules = protocolModules,
  timing: AgentProtocolsTiming = defaultTiming,
): Effect.Effect<CategoryResult, never, Fetcher> =>
  input.target === "page" ? checkPageProtocols(input) : checkSiteProtocols(input, modules, timing);

const checkSiteProtocols = (
  input: CheckerInput,
  modules: ProtocolModules,
  timing: AgentProtocolsTiming,
): Effect.Effect<CategoryResult, never, Fetcher> =>
  Effect.gen(function* () {
    const startedAt = yield* monotonicMillis(clockLabel);
    const timeLeft = Effect.map(
      monotonicMillis(clockLabel),
      (now) => startedAt + timing.categoryDeadline - now,
    );
    const stageBudget = Effect.map(timeLeft, (left) =>
      Math.max(0, Math.min(timing.stageTimeout, left)),
    );
    const fixed = input.rules.protocolBudgets === "fixed";
    const context = makeContext(input, modules);
    const first = yield* stageOne(context, fixed ? fixedBudgets.discovery : yield* stageBudget);
    const apiSurface =
      first.openapi.json !== null || first.mcp.json !== null || first.a2a.json !== null;
    const docsLink = modules.apiHygiene.docsDiscoverability(
      context.doc,
      input.headers,
      context.pageUrl,
      apiSurface,
      context.pageAvailable,
    );
    const second = yield* stageTwo(context, first, fixed ? fixedBudgets.live : yield* stageBudget);
    const appsBudget = fixed ? fixedBudgets.apps : Math.min(timing.mcpAppsTimeout, yield* timeLeft);
    const apps = yield* appsStage(input.rules, second.mcpLive.session, appsBudget);
    const base = Arr.map(baseCheckpoints(context, first, second, docsLink), (checkpoint) =>
      advertised(input.rules, checkpoint, first),
    );
    const surfaces = finalSurfaces(context, base);
    const checkpoints = scopedTo2027(input.rules, [
      ...base,
      ...coverageCheckpoints(context, first, second, surfaces, apps, docsLink),
    ]);
    return { category: "agent_protocols", ...sumScores(checkpoints), checkpoints };
  });

export const agentProtocolsChecker: Checker = {
  category: "agent_protocols",
  check: (input) => checkAgentProtocols(input),
};

/**
 * `apply_final_surfaces/2`: builds 4.29 again from the final scan surfaces.
 * The security and discovery checkers run after this checker and can add
 * the auth or api surface. 4.29 sends no requests. A result without 4.29
 * (for example a checker error) stays the same.
 */
export const applyFinalSurfacesWith =
  (modules: ProtocolModules): FinalSurfacesHook =>
  (result, surfaces, rules) => {
    if (result.category !== "agent_protocols") {
      return result;
    }
    const byId = new Map(Arr.map(result.checkpoints, (checkpoint) => [checkpoint.id, checkpoint]));
    if (!byId.has("4.29")) {
      return result;
    }
    const taskAccess = modules.agentTaskAccess.check(
      surfaces,
      byId.get("4.20") ?? null,
      byId.get("4.28") ?? null,
    );
    const checkpoints = Arr.map(result.checkpoints, (checkpoint) =>
      checkpoint.id === "4.29" ? taskAccess : checkpoint,
    );
    const scoped = rules === undefined ? checkpoints : scopedTo2027(rules, checkpoints);
    return { ...result, ...sumScores(scoped), checkpoints: scoped };
  };

export const applyFinalSurfaces: FinalSurfacesHook = applyFinalSurfacesWith(protocolModules);
