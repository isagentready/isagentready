/**
 * Port of `Isagentready.Scanning.Checkers.SecurityChecker`: Security & Trust
 * (category 5, 15% weight).
 *
 * Twelve checkpoints: HTTPS (5.1), the security headers (5.3 to 5.6, 5.9),
 * CORS of a verified API (5.7), WebMCP tool definition security (5.10),
 * auto-submit risk (5.11) and the conditional auth checkpoints (5.12 to
 * 5.14). The scanner imports only `securityChecker`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checker, CheckerInput } from "../checker.ts";
import { advertise, probeTimeoutCheckpoint } from "../checker-rules.ts";
import type { Checkpoint } from "../checkpoint.ts";
import { trim } from "../elixir.ts";
import type { Fetcher } from "../fetcher.ts";
import { isJsonArray } from "../json.ts";
import { labelExplainer, isCurrentDeclarative } from "./agent-protocols/web-mcp.ts";
import { hasWebMcpSignal } from "./agent-protocols.ts";
import {
  agentAuthMetadataId,
  agentAuthMetadataMaxScore,
  checkAgentAuthMetadata,
  namesAuthorizationServer,
} from "./security/agent-auth-metadata.ts";
import { extractBaseUrl, extractDomain, runParallel } from "../helpers.ts";
import { extractForms, type HtmlDocument, parseHtml } from "../html-analyzer.ts";
import { checkAuth, fetchOauthDocuments, standardAuthDocument } from "./security/auth.ts";
import { detectAuthSignals } from "./security/auth-signals.ts";
import { checkCors } from "./security/cors.ts";
import { points } from "./security/definitions.ts";
import {
  checkCsp,
  checkFrameProtection,
  checkHsts,
  checkHttps,
  checkReferrerPolicy,
  checkXcto,
} from "./security/headers.ts";
import { checkAutosubmitRisk, checkToolDefinitionSecurity } from "./security/tools.ts";

/** `Helpers.run_parallel/2` deadline of the security probes (CORS and auth metadata). */
export const securityProbeTimeout = "12 seconds";

/** The security scheme types of the OpenAPI document, from the 4.5 evidence of `2027-01`. */
const securitySchemesOf = (completed: CheckerInput["completed"]): ReadonlyArray<string> => {
  const openapi = Arr.findFirst(
    Arr.flatMap(completed, (category) => category.checkpoints),
    (checkpoint) => checkpoint.id === "4.5",
  );
  const schemes =
    openapi._tag === "Some" ? openapi.value.evidence?.["security_schemes"] : undefined;
  return isJsonArray(schemes)
    ? Arr.filter(schemes, (scheme): scheme is string => typeof scheme === "string")
    : [];
};

/** A 401 with a non-empty `WWW-Authenticate` value: the page asks for credentials. */
const pageAsksForCredentials = (input: CheckerInput): boolean => {
  const challenge = input.headers["www-authenticate"];
  return input.pageStatus === 401 && typeof challenge === "string" && trim(challenge) !== "";
};

/** 4.19 or 4.20 of this scan found that the interface answers 401. */
const interfaceAsksForCredentials = (input: CheckerInput): boolean =>
  Arr.some(
    Arr.flatMap(input.completed, (category) => category.checkpoints),
    (checkpoint) =>
      (checkpoint.id === "4.20" && checkpoint.reason_code === "mcp_live_authentication_required") ||
      (checkpoint.id === "4.19" && checkpoint.details_bindings?.["response_status"] === 401),
  );

/**
 * The site protects an interface: the homepage or an interface answers 401,
 * or the site publishes OAuth metadata (proposal: "a REST or MCP surface that
 * answers 401 or advertises OAuth").
 */
const asksForCredentials = (input: CheckerInput): boolean =>
  pageAsksForCredentials(input) || interfaceAsksForCredentials(input);

/** 5.12 to 5.14, or the merged agent auth metadata checkpoint of `2027-01`. */
const authCheckpoints = (
  input: CheckerInput,
  baseUrl: string,
  authSignals: boolean,
): Effect.Effect<ReadonlyArray<Checkpoint>, never, Fetcher> => {
  switch (input.rules.authMetadata) {
    case "split":
      return checkAuth(baseUrl, input.headers, authSignals);
    case "merged":
      return Effect.gen(function* () {
        const documents = yield* fetchOauthDocuments(baseUrl, standardAuthDocument);
        const checkpoint = yield* checkAgentAuthMetadata({
          baseUrl,
          oauth: documents.oauth?.doc,
          resource: documents.resource,
          finalUrl: input.fetchResult.final_url,
          securitySchemes: securitySchemesOf(input.completed),
        });
        const protectedSite =
          asksForCredentials(input) ||
          documents.oauth !== undefined ||
          namesAuthorizationServer(documents.resource);
        return [protectedSite ? advertise(input.rules, checkpoint, ["auth"]) : checkpoint];
      });
    default: {
      const exhaustive: never = input.rules.authMetadata;
      return exhaustive;
    }
  }
};

/**
 * 5.11 under `webMcpScope: "webmcp_signal"` (2027-01): it applies only to a
 * page with a WebMCP signal (4.1), so a site that does not use the draft
 * gets no result for it.
 */
const autosubmitRisk = (input: CheckerInput, checkpoint: Checkpoint): Checkpoint =>
  input.rules.webMcpScope === "webmcp_signal" &&
  !hasWebMcpSignal(Arr.flatMap(input.completed, (category) => category.checkpoints))
    ? {
        ...checkpoint,
        status: "skip",
        score: 0,
        max_score: 0,
        reason_code: null,
        details: "The page has no WebMCP signal, so the auto-submit risk does not apply.",
        details_bindings: null,
        recommendation: null,
      }
    : checkpoint;

type SecurityProbeOutput =
  | { readonly kind: "cors"; readonly checkpoint: Checkpoint }
  | { readonly kind: "auth"; readonly checkpoints: ReadonlyArray<Checkpoint> };

const authTimeoutCheckpoints = (rules: CheckerInput["rules"]): ReadonlyArray<Checkpoint> => {
  switch (rules.authMetadata) {
    case "split":
      return [
        probeTimeoutCheckpoint(rules, "5.12", points.oauthDiscovery.max),
        probeTimeoutCheckpoint(rules, "5.13", points.protectedResource.max),
        probeTimeoutCheckpoint(rules, "5.14", points.agentAuth.max),
      ];
    case "merged":
      return [probeTimeoutCheckpoint(rules, agentAuthMetadataId, agentAuthMetadataMaxScore)];
    default: {
      const exhaustive: never = rules.authMetadata;
      return exhaustive;
    }
  }
};

/**
 * 5.7 and the auth checkpoints. They probe the origin, so a page target gets
 * neither and sends no request.
 */
const originCheckpoints = (
  input: CheckerInput,
  doc: HtmlDocument,
): Effect.Effect<
  { readonly cors: ReadonlyArray<Checkpoint>; readonly auth: ReadonlyArray<Checkpoint> },
  never,
  Fetcher
> => {
  if (input.target === "page") {
    return Effect.succeed({ cors: [], auth: [] });
  }
  const baseUrl = extractBaseUrl(input.url);
  const pageUrl = input.fetchResult.final_url;
  const authSignals = detectAuthSignals(input.headers, doc, pageUrl);
  // The CORS probe and the auth documents are independent fetches: run them at the same time.
  return Effect.map(
    runParallel<SecurityProbeOutput, Fetcher>(
      [
        Effect.map(
          checkCors(
            pageUrl,
            extractDomain(input.url),
            input.surfaces,
            input.apiEndpoint,
            input.rules.probeTimeout,
          ),
          (checkpoint): SecurityProbeOutput => ({ kind: "cors", checkpoint }),
        ),
        Effect.map(
          authCheckpoints(input, baseUrl, authSignals),
          (checkpoints): SecurityProbeOutput => ({ kind: "auth", checkpoints }),
        ),
      ],
      securityProbeTimeout,
    ),
    ([corsResult, authResult]) => ({
      cors:
        corsResult?._tag === "Ok" && corsResult.value.kind === "cors"
          ? [corsResult.value.checkpoint]
          : [probeTimeoutCheckpoint(input.rules, "5.7", points.cors.max)],
      auth:
        authResult?._tag === "Ok" && authResult.value.kind === "auth"
          ? authResult.value.checkpoints
          : authTimeoutCheckpoints(input.rules),
    }),
  );
};

export const securityChecker: Checker = {
  category: "security",
  check: (input) =>
    Effect.gen(function* () {
      // `HtmlAnalyzer.parse/1` accepts every string, so the document is never nil.
      const doc = parseHtml(input.html) ?? [];
      // 5.10 and 5.11 read the same forms; the label lookup of each field is costly.
      const forms = extractForms(doc);
      const declarative = input.rules.webMcpLabels === "explainer" && isCurrentDeclarative(doc);
      const { cors, auth } = yield* originCheckpoints(input, doc);
      const checkpoints = [
        checkHttps(input.fetchResult, extractDomain(input.url)),
        checkHsts(input.headers),
        checkCsp(input.headers),
        checkXcto(input.headers),
        checkFrameProtection(input.headers),
        ...cors,
        checkReferrerPolicy(input.headers),
        labelExplainer(
          checkToolDefinitionSecurity(forms, input.html, input.headers, input.rules.webMcpExecute),
          declarative,
        ),
        labelExplainer(autosubmitRisk(input, checkAutosubmitRisk(forms)), declarative),
        ...auth,
      ];
      return {
        category: "security",
        score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.score),
        max_score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.max_score),
        checkpoints,
      };
    }),
};
