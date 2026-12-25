/**
 * Methodology `2027-01`: the data of the version. The proposal
 * (docs/architecture/methodology-proposal.md) and the decision list
 * (docs/architecture/methodology-2027-01.md) are the authority for each
 * value. `headline-scoring.ts` applies the data.
 */
import * as Arr from "effect/Array";
import type { CheckerRules } from "./checker-rules.ts";
import {
  type CheckpointRole,
  type CheckpointScope,
  type EvidenceCategory,
  type HeadlineCategoryId,
  type HeadlineVersion,
  type UnavailableReason,
  type VersionCheckpoint,
} from "./headline-scoring.ts";
import * as Q from "./rational.ts";

export const methodology202701 = "2027-01";

const always: ReadonlyArray<ReadonlyArray<string>> = [];
const rest: ReadonlyArray<ReadonlyArray<string>> = [["api"]];
const mcp: ReadonlyArray<ReadonlyArray<string>> = [["mcp"]];
const anyInterface: ReadonlyArray<ReadonlyArray<string>> = [["api", "mcp"]];
const protectedInterface: ReadonlyArray<ReadonlyArray<string>> = [["api", "mcp"], ["auth"]];

type Row = readonly [
  id: string,
  stableId: string,
  legacyIds: ReadonlyArray<string>,
  evidence: EvidenceCategory,
  scope: CheckpointScope,
  role: CheckpointRole,
  category: HeadlineCategoryId | null,
  points: number | null,
  requires: ReadonlyArray<ReadonlyArray<string>>,
];

const access = "access_discovery";
const content = "readable_content";
const interaction = "interaction";
const interfaces = "agent_interfaces";

/** Each checkpoint of the version, in report order. */
const rows: ReadonlyArray<Row> = [
  // Access gate.
  ["1.8", "ia.bot-accessibility", ["1.8"], "discovery", "page", "gate", null, null, always],
  // Access and discovery.
  ["1.2", "ia.ai-crawler-directives", ["1.2"], "discovery", "page", "headline", access, 20, always],
  ["1.5", "ia.meta-robots", ["1.5"], "discovery", "page", "headline", access, 15, always],
  ["1.1", "ia.robots-txt", ["1.1"], "discovery", "origin", "headline", access, 10, always],
  ["1.3", "ia.xml-sitemap", ["1.3"], "discovery", "origin", "headline", access, 10, always],
  ["1.13", "ia.soft-404", ["1.13"], "discovery", "origin", "headline", access, 10, always],
  // Readable content.
  [
    "3.1",
    "ia.server-rendered-content",
    ["3.1"],
    "semantics",
    "page",
    "headline",
    content,
    20,
    always,
  ],
  ["3.2", "ia.heading-hierarchy", ["3.2"], "semantics", "page", "headline", content, 10, always],
  ["3.12", "ia.document-title", ["3.12"], "semantics", "page", "headline", content, 10, always],
  ["3.6", "ia.lang-attribute", ["3.6"], "semantics", "page", "headline", content, 5, always],
  [
    "ia.semantic-structure",
    "ia.semantic-structure",
    ["3.3", "3.4"],
    "semantics",
    "page",
    "headline",
    content,
    15,
    always,
  ],
  ["3.5", "ia.image-alt", ["3.5"], "semantics", "page", "headline", content, 10, always],
  ["3.7", "ia.link-text", ["3.7"], "semantics", "page", "headline", content, 5, always],
  [
    "ia.site-identity-schema",
    "ia.site-identity-schema",
    ["2.1", "2.2"],
    "structured_data",
    "site",
    "headline",
    content,
    15,
    always,
  ],
  [
    "2.3",
    "ia.high-value-schema",
    ["2.3"],
    "structured_data",
    "page",
    "headline",
    content,
    10,
    always,
  ],
  ["2.4", "ia.entity-linking", ["2.4"], "structured_data", "page", "headline", content, 5, always],
  [
    "2.6",
    "ia.schema-validation",
    ["2.6"],
    "structured_data",
    "page",
    "headline",
    content,
    5,
    always,
  ],
  ["2.7", "ia.faq-schema", ["2.7"], "structured_data", "page", "headline", content, 5, always],
  [
    "2.8",
    "ia.author-attribution",
    ["2.8"],
    "structured_data",
    "page",
    "headline",
    content,
    5,
    always,
  ],
  ["2.9", "ia.trust-pages", ["2.9"], "structured_data", "site", "headline", content, 5, always],
  // Interaction.
  ["3.13", "ia.button-names", ["3.13"], "semantics", "page", "headline", interaction, 10, always],
  ["3.14", "ia.aria-hidden", ["3.14"], "semantics", "page", "headline", interaction, 10, always],
  ["3.9", "ia.form-labels", ["3.9"], "semantics", "page", "headline", interaction, 10, always],
  [
    "3.10",
    "ia.form-autocomplete",
    ["3.10"],
    "semantics",
    "page",
    "headline",
    interaction,
    5,
    always,
  ],
  [
    "3.11",
    "ia.keyboard-navigation",
    ["3.11"],
    "semantics",
    "page",
    "headline",
    interaction,
    5,
    always,
  ],
  ["3.15", "ia.widget-state", ["3.15"], "semantics", "page", "headline", interaction, 5, always],
  // Agent interfaces.
  ["4.5", "ia.openapi", ["4.5"], "agent_protocols", "origin", "headline", interfaces, 20, rest],
  [
    "4.17",
    "ia.openapi-quality",
    ["4.17"],
    "agent_protocols",
    "origin",
    "headline",
    interfaces,
    10,
    rest,
  ],
  [
    "4.19",
    "ia.openapi-live",
    ["4.19"],
    "agent_protocols",
    "origin",
    "headline",
    interfaces,
    10,
    rest,
  ],
  ["4.22", "ia.api-errors", ["4.22"], "agent_protocols", "origin", "headline", interfaces, 5, rest],
  ["4.20", "ia.mcp-live", ["4.20"], "agent_protocols", "origin", "headline", interfaces, 15, mcp],
  [
    "ia.agent-auth-metadata",
    "ia.agent-auth-metadata",
    ["5.12", "5.13", "5.14"],
    "security",
    "origin",
    "headline",
    interfaces,
    10,
    protectedInterface,
  ],
  // Bonus.
  ["1.4", "ia.llms-txt", ["1.4"], "discovery", "origin", "bonus", null, 15, always],
  ["1.7", "ia.markdown-negotiation", ["1.7"], "discovery", "page", "bonus", null, 15, always],
  ["1.9", "ia.link-headers", ["1.9"], "discovery", "page", "bonus", null, 10, always],
  ["1.6", "ia.content-freshness", ["1.6"], "discovery", "page", "bonus", null, 10, always],
  ["1.15", "ia.pricing-page", ["1.15"], "discovery", "site", "bonus", null, 10, always],
  ["4.3", "ia.a2a-agent-card", ["4.3"], "agent_protocols", "origin", "bonus", null, 25, always],
  ["4.4", "ia.mcp-discovery", ["4.4"], "agent_protocols", "origin", "bonus", null, 10, always],
  ["4.18", "ia.mcp-server-card", ["4.18"], "agent_protocols", "origin", "bonus", null, 15, mcp],
  ["4.10", "ia.api-catalog", ["4.10"], "agent_protocols", "origin", "bonus", null, 10, always],
  [
    "4.11",
    "ia.agent-skills-index",
    ["4.11"],
    "agent_protocols",
    "origin",
    "bonus",
    null,
    10,
    always,
  ],
  ["4.21", "ia.ai-catalog", ["4.21"], "agent_protocols", "site", "bonus", null, 10, always],
  ["4.23", "ia.api-rate-limits", ["4.23"], "agent_protocols", "origin", "bonus", null, 5, rest],
  [
    "4.24",
    "ia.developer-docs-link",
    ["4.24"],
    "agent_protocols",
    "site",
    "bonus",
    null,
    5,
    anyInterface,
  ],
  ["4.25", "ia.mcp-apps", ["4.25"], "agent_protocols", "origin", "bonus", null, 10, mcp],
  ["4.28", "ia.sdk-cli", ["4.28"], "agent_protocols", "site", "bonus", null, 5, always],
  ["4.29", "ia.agent-task-access", ["4.29"], "agent_protocols", "site", "bonus", null, 5, always],
  ["4.30", "ia.docs-answer", ["4.30"], "agent_protocols", "site", "bonus", null, 10, always],
  ["5.7", "ia.cors", ["5.7"], "security", "origin", "bonus", null, 10, rest],
  // Informational.
  [
    "4.1",
    "ia.webmcp-declarative",
    ["4.1"],
    "agent_protocols",
    "page",
    "informational",
    null,
    null,
    always,
  ],
  [
    "4.7",
    "ia.webmcp-form-quality",
    ["4.7"],
    "agent_protocols",
    "page",
    "informational",
    null,
    null,
    always,
  ],
  [
    "4.9",
    "ia.interactive-surface-coverage",
    ["4.9"],
    "agent_protocols",
    "page",
    "informational",
    null,
    null,
    always,
  ],
  ["4.12", "ia.x402", ["4.12"], "agent_protocols", "origin", "informational", null, null, always],
  ["4.13", "ia.mpp", ["4.13"], "agent_protocols", "origin", "informational", null, null, always],
  ["4.14", "ia.ucp", ["4.14"], "agent_protocols", "origin", "informational", null, null, always],
  [
    "4.15",
    "ia.acp-manifest",
    ["4.15"],
    "agent_protocols",
    "origin",
    "informational",
    null,
    null,
    always,
  ],
  ["4.16", "ia.ap2", ["4.16"], "agent_protocols", "origin", "informational", null, null, always],
  [
    "4.26",
    "ia.nlweb-ask",
    ["4.26"],
    "agent_protocols",
    "origin",
    "informational",
    null,
    null,
    always,
  ],
  [
    "4.27",
    "ia.agent-checkout",
    ["4.27"],
    "agent_protocols",
    "site",
    "informational",
    null,
    null,
    always,
  ],
  ["1.14", "ia.dns-aid", ["1.14"], "discovery", "origin", "informational", null, null, always],
  [
    "5.10",
    "ia.tool-definition-security",
    ["5.10"],
    "security",
    "page",
    "informational",
    null,
    null,
    always,
  ],
  [
    "5.11",
    "ia.auto-submit-risk",
    ["5.11"],
    "security",
    "page",
    "informational",
    null,
    null,
    always,
  ],
  // Web security hygiene.
  ["5.1", "ia.https", ["5.1"], "security", "page", "hygiene", null, null, always],
  ["5.3", "ia.hsts", ["5.3"], "security", "page", "hygiene", null, null, always],
  ["5.4", "ia.csp", ["5.4"], "security", "page", "hygiene", null, null, always],
  ["5.5", "ia.x-content-type-options", ["5.5"], "security", "page", "hygiene", null, null, always],
  ["5.6", "ia.frame-protection", ["5.6"], "security", "page", "hygiene", null, null, always],
  ["5.9", "ia.referrer-policy", ["5.9"], "security", "page", "hygiene", null, null, always],
  // AI usage preferences.
  [
    "te.2",
    "ia.training-crawler-blocking",
    ["te.2"],
    "training_exposure",
    "origin",
    "usage_preference",
    null,
    null,
    always,
  ],
  [
    "te.6",
    "ia.content-usage",
    ["1.10", "te.6"],
    "training_exposure",
    "page",
    "usage_preference",
    null,
    null,
    always,
  ],
  [
    "te.7",
    "ia.ai-training-token",
    ["te.7"],
    "training_exposure",
    "origin",
    "usage_preference",
    null,
    null,
    always,
  ],
  [
    "te.3",
    "ia.tdmrep",
    ["te.3"],
    "training_exposure",
    "origin",
    "usage_preference",
    null,
    null,
    always,
  ],
  [
    "te.4",
    "ia.ai-txt",
    ["te.4"],
    "training_exposure",
    "origin",
    "usage_preference",
    null,
    null,
    always,
  ],
];

const checkpoints: ReadonlyArray<VersionCheckpoint> = Arr.map(
  rows,
  ([id, stableId, legacyIds, evidence, scope, role, category, points, requires]) => ({
    id,
    stableId,
    legacyIds,
    evidence,
    scope,
    role,
    category,
    points,
    requires,
  }),
);

/** The legacy ids that `2027-01` retires, with the stable id that replaces each one. */
export const retired202701: ReadonlyMap<string, string | null> = new Map([
  ["1.10", "ia.content-usage"],
  ["1.11", null],
  ["1.12", null],
  ["4.6", null],
  ["te.1", null],
  ["te.5", null],
  ["2.1", "ia.site-identity-schema"],
  ["2.2", "ia.site-identity-schema"],
  ["3.3", "ia.semantic-structure"],
  ["3.4", "ia.semantic-structure"],
  ["5.12", "ia.agent-auth-metadata"],
  ["5.13", "ia.agent-auth-metadata"],
  ["5.14", "ia.agent-auth-metadata"],
]);

const gateReasons: ReadonlyMap<string, UnavailableReason> = new Map([
  ["bot_access_challenge", "access_challenge"],
  ["bot_access_blocked", "access_blocked"],
]);

const headlineIdsOf = (categories: ReadonlyArray<HeadlineCategoryId>): ReadonlyArray<string> =>
  Arr.flatMap(checkpoints, (checkpoint) =>
    checkpoint.role === "headline" &&
    checkpoint.category !== null &&
    Arr.contains(categories, checkpoint.category)
      ? [checkpoint.id]
      : [],
  );

/** The reason codes of a skip that means "our probe did not get a result". */
export const notMeasuredReasonCodes: ReadonlyArray<string> = [
  "not_measured_timeout",
  "not_measured_unstable_response",
  "not_measured_unsupported",
];

export const headlineCategoryLabels: Readonly<Record<HeadlineCategoryId, string>> = {
  access_discovery: "Access and discovery",
  readable_content: "Readable content",
  interaction: "Interaction",
  agent_interfaces: "Agent interfaces",
};

/** The three steps of the agent journey used to group headline categories. */
export type JourneyStep = "find" | "read" | "act";

/** The journey step of each 2027-01 headline category. */
export const stepOfHeadlineCategory: Readonly<Record<HeadlineCategoryId, JourneyStep>> = {
  access_discovery: "find",
  readable_content: "read",
  interaction: "act",
  agent_interfaces: "act",
};

const stepByCheckpointId: ReadonlyMap<string, JourneyStep> = new Map(
  Arr.flatMap(checkpoints, (checkpoint) => {
    if (checkpoint.category === null) {
      return [];
    }
    const step = stepOfHeadlineCategory[checkpoint.category];
    return Arr.map(
      Arr.dedupe([checkpoint.id, checkpoint.stableId, ...checkpoint.legacyIds]),
      (key) => [key, step] as const,
    );
  }),
);

const isJourneyStep = (value: string | null | undefined): value is JourneyStep =>
  value === "find" || value === "read" || value === "act";

/**
 * The journey step of a checkpoint under methodology 2027-01. Headline
 * checkpoints follow their 2027-01 headline category; other checkpoints fall
 * back to their catalog stage.
 */
export const checkpointJourneyStep = (
  id: string,
  fallbackStage?: string | null,
): JourneyStep | null =>
  stepByCheckpointId.get(id) ?? (isJourneyStep(fallbackStage) ? fallbackStage : null);

/** The data of methodology `2027-01`. */
export const version202701: HeadlineVersion = {
  version: methodology202701,
  categories: [
    { id: "access_discovery", weight: 35, applicability: "always" },
    { id: "readable_content", weight: 35, applicability: "always" },
    { id: "interaction", weight: 15, applicability: "interaction" },
    { id: "agent_interfaces", weight: 15, applicability: "interfaces" },
  ],
  checkpoints,
  gradeBands: [
    [90, "A"],
    [75, "B"],
    [60, "C"],
    [40, "D"],
    [0, "F"],
  ],
  gate: { id: "1.8", reasons: gateReasons },
  interaction: { contentId: "3.1", interactiveIds: ["3.9", "3.10", "3.11", "3.13", "3.15"] },
  interfaceSurfaces: ["api", "mcp"],
  notMeasuredReasons: notMeasuredReasonCodes,
  notMeasuredLimit: Q.fraction(1, 4),
  profiles: {
    ai_search_visibility: headlineIdsOf(["access_discovery", "readable_content"]),
    browser_agent_usability: [
      "1.5",
      "1.2",
      "3.1",
      "3.2",
      "3.12",
      "ia.semantic-structure",
      "3.5",
      "3.7",
      ...headlineIdsOf(["interaction"]),
    ],
    api_tool_readiness: [...headlineIdsOf(["agent_interfaces"]), "1.2"],
  },
  // A site without an interface has no API and tool readiness: 1.2 alone
  // would give it a score (my decision; the proposal lists 1.2 in the profile).
  profileRequires: { api_tool_readiness: "agent_interfaces" },
};

/** The checker rules of `2027-01`. */
export const checkerRules202701: CheckerRules = {
  version: methodology202701,
  retired: ["1.10", "1.11", "1.12", "4.6", "te.1", "te.5"],
  probeTimeout: "not_measured",
  botAccess: "gate",
  robotsTxt: "rfc9309",
  crawlerPaths: "linked_paths",
  robotsEvidence: "policy_groups",
  discoveryOrigin: "homepage",
  sitemap: "protocol",
  soft404: "retry",
  pageSurface: "schema_first",
  faqMatch: "items",
  faqAnswers: "own_question",
  pageMetadata: "document",
  siteIdentity: "merged",
  trustPages: "own_deadline",
  semanticsReading: "document",
  semanticStructure: "merged",
  protocolBudgets: "fixed",
  surfaces: "advertised",
  openApiWithoutOperations: "partial",
  openApiDiscovery: "api_catalog",
  errorProbeBase: "api_paths",
  webMcpExecute: "property_or_method",
  mcpDiscovery: "catalog",
  ap2Extension: "capabilities",
  webMcpLabels: "explainer",
  scriptUrls: "document",
  mcpCardAuth: "known_scheme",
  taskAccessWithoutSurface: "skip",
  webMcpScope: "webmcp_signal",
  authMetadata: "merged",
  evidenceTexts: "plain",
  usagePreferences: "usage_preferences",
};
