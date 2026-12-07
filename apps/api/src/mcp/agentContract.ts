/**
 * The agent tools and task skills. Port of `IsagentreadyWeb.AgentContract`:
 * the one source of the MCP tool list, the Agent Skills index, the skill
 * files and the tool section of `AGENTS.md`.
 *
 * The output schemas of the report and checkpoint tools are the JSON
 * Schemas of `packages/report`, as in Phoenix (`PublicReport.output_schema_v3/0`
 * and `ContractSchema`).
 */
import { jsonSchemaDocument, jsonSchemaOf } from "@isagentready/report/json-schema";
import { ReportV4 } from "@isagentready/report/next/report-v4";
import { domainPattern } from "@isagentready/report/routes";
import {
  ChangelogDocument,
  CheckpointDefinition,
  CheckpointList,
  CheckpointStats,
  MethodologyDocument,
  ReportV3,
  ScoringDocument,
} from "@isagentready/report/schema";
import {
  currentCheckpointCount,
  currentMethodologyVersion,
} from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { SCORECARD_URI } from "./scorecard.ts";

/** The scoring policy of every new scan (methodology 2027-01), in the words of the documents. */
export const scoringPolicy =
  `Methodology version: ${currentMethodologyVersion}. ${currentCheckpointCount} readiness ` +
  "checkpoints. The headline score uses 4 weighted categories: Access and discovery (35%), " +
  "Readable content (35%), Interaction (15%, only for a page with interactive elements) and " +
  "Agent interfaces (15%, only when the site advertises an API or MCP interface). A site that " +
  "answers the scanner with a bot challenge, a block or an error page is not measurable and " +
  "gets no score. Bonus, experimental, web security hygiene and AI usage preference checks do " +
  "not change the score.";

/** A JSON object of the contract. */
type JsonObject = Readonly<Record<string, unknown>>;

type Channel = "mcp" | "webmcp";

/** One tool definition. */
interface ToolDefinition extends JsonObject {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly outputSchema: JsonObject;
  readonly annotations: JsonObject;
  readonly _meta: JsonObject & { readonly "io.isagentready/channels": ReadonlyArray<Channel> };
}

const CATEGORIES = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
];
const STAGES = ["find", "read", "act"];
const SKILLS_SCHEMA = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";
const SERVER_VERSION = "1.0.0";

/** `server_name/1`: the host in reverse order, then `/scanner`. */
export const serverName = (host: string): string =>
  `${Arr.join(Arr.reverse(Str.split(host, ".")), ".")}/scanner`;

/** `server_version/0`. */
export const serverVersion = SERVER_VERSION;

const objectSchema = (
  properties: JsonObject,
  required: ReadonlyArray<string> = [],
): JsonObject => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});

const uuidSchema: JsonObject = { type: "string", format: "uuid" };
const nullableUuidSchema: JsonObject = { type: ["string", "null"], format: "uuid" };
const nullableStringSchema: JsonObject = { type: ["string", "null"] };
const nullableDateTimeSchema: JsonObject = { type: ["string", "null"], format: "date-time" };
const urlSchema = (description?: string): JsonObject => ({
  type: "string",
  ...(description === undefined ? {} : { description }),
  pattern: "^https?://.+",
});

const readAnnotations: JsonObject = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const mutationAnnotations: JsonObject = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

const tool = (
  name: string,
  description: string,
  inputSchema: JsonObject,
  outputSchema: JsonObject,
  auth: string,
  extraMeta: JsonObject = {},
  annotations: JsonObject = readAnnotations,
  channels: ReadonlyArray<Channel> = ["mcp", "webmcp"],
): ToolDefinition => ({
  name,
  description,
  inputSchema,
  outputSchema,
  annotations,
  _meta: { ...extraMeta, "io.isagentready/auth": auth, "io.isagentready/channels": channels },
});

const scanStateSchema = objectSchema(
  {
    state: { type: "string", enum: ["started", "pending", "running", "not_found"] },
    domain: { type: "string" },
    message: { type: "string" },
    report_url: nullableStringSchema,
  },
  ["state", "domain", "message", "report_url"],
);

const reportOrStateSchema = (): JsonObject => ({
  type: "object",
  oneOf: [jsonSchemaDocument(ReportV3), jsonSchemaDocument(ReportV4), scanStateSchema],
});

const contractVersionSchema: JsonObject = {
  type: "string",
  enum: ["3.2", "4.0"],
  description:
    "Report contract version. The default is 3.2. Set 4.0 for scans under methodology 2027-01.",
};

const localeSchema: JsonObject = {
  type: "string",
  enum: ["en", "nl"],
  description: "Report locale. The default is en.",
};

const rankingsSchema = objectSchema(
  {
    rankings: {
      type: "array",
      items: objectSchema(
        {
          domain: { type: "string" },
          overall_score: { type: "integer", minimum: 0, maximum: 100 },
          letter_grade: { type: "string" },
          methodology_version: { type: "string" },
          completed_at: nullableDateTimeSchema,
        },
        ["domain", "overall_score", "letter_grade", "methodology_version", "completed_at"],
      ),
    },
    total: { type: "integer", minimum: 0 },
  },
  ["rankings", "total"],
);

const comparisonSchema = (): JsonObject => {
  const siteSummary = objectSchema(
    {
      domain: { type: "string" },
      overall_score: { type: ["integer", "null"], minimum: 0, maximum: 100 },
      letter_grade: { type: ["string", "null"] },
      methodology_version: nullableStringSchema,
    },
    ["domain", "overall_score", "letter_grade", "methodology_version"],
  );
  const readyProperties = {
    state: { type: "string", enum: ["ready"] },
    left: siteSummary,
    right: siteSummary,
    comparable: { type: "boolean" },
  };
  const comparable = objectSchema(
    {
      ...readyProperties,
      winner: { type: "string", enum: ["left", "right", "tie"] },
      score_gap: { type: "integer", minimum: 0, maximum: 100 },
      methodology_version: { type: "string" },
      category_deltas: {
        type: "array",
        items: objectSchema(
          {
            id: { type: "string" },
            left: { type: "integer", minimum: 0, maximum: 100 },
            right: { type: "integer", minimum: 0, maximum: 100 },
            delta: { type: "integer", minimum: -100, maximum: 100 },
          },
          ["id", "left", "right", "delta"],
        ),
      },
      checkpoint_changes: {
        type: "array",
        items: objectSchema(
          {
            id: { type: "string" },
            left: nullableStringSchema,
            right: nullableStringSchema,
            score_delta: { type: "integer" },
          },
          ["id", "left", "right", "score_delta"],
        ),
      },
    },
    [
      "state",
      "left",
      "right",
      "comparable",
      "winner",
      "score_gap",
      "methodology_version",
      "category_deltas",
      "checkpoint_changes",
    ],
  );
  const incomparable = objectSchema(
    {
      ...readyProperties,
      reason: {
        type: "string",
        enum: [
          "methodology_changed",
          "methodology_unavailable",
          "score_unavailable",
          "evidence_unavailable",
        ],
      },
    },
    ["state", "left", "right", "comparable", "reason"],
  );
  const scanSide = objectSchema(
    { domain: { type: "string" }, status: { type: "string" }, scan_id: uuidSchema },
    ["domain", "status", "scan_id"],
  );
  const running = objectSchema(
    { state: { type: "string", enum: ["running"] }, left: scanSide, right: scanSide },
    ["state", "left", "right"],
  );
  return { type: "object", oneOf: [comparable, incomparable, running] };
};

const monitoringActionSchema = objectSchema(
  {
    state: { type: "string", enum: ["updated", "queued"] },
    site_id: uuidSchema,
    message: { type: "string" },
  },
  ["state", "site_id", "message"],
);

const acceptedActionSchema = (state: string): JsonObject =>
  objectSchema({ state: { type: "string", enum: [state] }, message: { type: "string" } }, [
    "state",
    "message",
  ]);

const monitoringScanProjectionSchema = objectSchema(
  {
    scan_id: uuidSchema,
    methodology_version: { type: "string" },
    profile_score: { type: ["integer", "null"], minimum: 0, maximum: 100 },
  },
  ["scan_id", "methodology_version", "profile_score"],
);

const statusEnum = ["missing", "skip", "fail", "partial", "pass"];

const standardsUpdateSchema = objectSchema(
  {
    action_required: { type: "boolean" },
    from_version: nullableStringSchema,
    to_version: { type: "string" },
    practices: {
      type: "array",
      items: objectSchema(
        {
          checkpoint_id: { type: "string" },
          change: { type: "string", enum: ["introduced", "revised"] },
          name: { type: "string" },
          status: { type: "string", enum: ["pass", "partial", "fail"] },
          why: nullableStringSchema,
          recommendation: nullableStringSchema,
        },
        ["checkpoint_id", "change", "name", "status", "why", "recommendation"],
      ),
    },
    retired_checkpoint_ids: { type: "array", items: { type: "string" } },
  },
  ["action_required", "from_version", "to_version", "practices", "retired_checkpoint_ids"],
);

const evaluationProperties: JsonObject = {
  run_id: uuidSchema,
  schema_version: { type: "string" },
  site_id: uuidSchema,
  policy: objectSchema(
    {
      id: uuidSchema,
      version: { type: "integer", minimum: 1 },
      profile: { type: "string" },
    },
    ["id", "version", "profile"],
  ),
  baseline: monitoringScanProjectionSchema,
  current: monitoringScanProjectionSchema,
  evaluated_at: { type: "string", format: "date-time" },
  comparison: { type: "string", enum: ["comparable", "methodology_changed", "scan_failed"] },
  reason: { type: "string", enum: ["score_unavailable"] },
  conclusion: { type: "string", enum: ["success", "failure", "neutral", "error"] },
  severity: { type: "string", enum: ["none", "info", "warning", "critical"] },
  methodology_changed: { type: "boolean" },
  profile_delta: { type: ["integer", "null"] },
  standards_update: standardsUpdateSchema,
  changes: {
    type: "array",
    items: objectSchema(
      {
        checkpoint_id: { type: "string" },
        from: { type: "string", enum: statusEnum },
        to: { type: "string", enum: statusEnum },
      },
      ["checkpoint_id", "from", "to"],
    ),
  },
  violations: {
    type: "array",
    items: objectSchema(
      {
        checkpoint_id: { type: "string" },
        minimum_status: { type: "string", enum: ["fail", "partial", "pass"] },
        current_status: { type: "string", enum: statusEnum },
        excepted: { type: "boolean" },
        exception_expires_at: nullableDateTimeSchema,
      },
      ["checkpoint_id", "minimum_status", "current_status", "excepted"],
    ),
  },
};

const legacyEvaluationKeys = [
  "schema_version",
  "run_id",
  "conclusion",
  "severity",
  "methodology_changed",
];

const monitoringEvaluationSchema: JsonObject = {
  type: "object",
  description: "A current persisted comparison or a known legacy persisted result.",
  oneOf: [
    objectSchema(evaluationProperties, [
      "schema_version",
      "run_id",
      "site_id",
      "policy",
      "baseline",
      "current",
      "evaluated_at",
      "comparison",
      "conclusion",
      "severity",
      "methodology_changed",
      "changes",
      "violations",
    ]),
    objectSchema(
      Record.filter(evaluationProperties, (_value, key) => Arr.contains(legacyEvaluationKeys, key)),
      legacyEvaluationKeys,
    ),
  ],
};

const monitoringRunSchema = objectSchema(
  {
    id: uuidSchema,
    scan_id: nullableUuidSchema,
    policy_id: nullableUuidSchema,
    baseline_scan_id: nullableUuidSchema,
    scheduled_for: nullableDateTimeSchema,
    status: { type: "string" },
    conclusion: nullableStringSchema,
    severity: nullableStringSchema,
    methodology_changed: { type: "boolean" },
    result: { oneOf: [monitoringEvaluationSchema, { type: "null" }] },
    evaluated_at: nullableDateTimeSchema,
  },
  [
    "id",
    "scan_id",
    "policy_id",
    "baseline_scan_id",
    "scheduled_for",
    "status",
    "conclusion",
    "severity",
    "methodology_changed",
    "result",
    "evaluated_at",
  ],
);

const monitoringPolicySchema = objectSchema(
  {
    id: uuidSchema,
    version: { type: "integer", minimum: 1 },
    schema_version: { type: "string" },
    methodology_version: { type: "string" },
    profile: { type: "string" },
    baseline_scan_id: uuidSchema,
    required_checks: { type: "array", items: { type: "object" } },
    exceptions: { type: "array", items: { type: "object" } },
    created_at: nullableDateTimeSchema,
  },
  [
    "id",
    "version",
    "schema_version",
    "methodology_version",
    "profile",
    "baseline_scan_id",
    "required_checks",
    "exceptions",
    "created_at",
  ],
);

const monitoringStatusSchema: JsonObject = {
  type: "object",
  description:
    "The latest evaluation, or a serialized run while no evaluation result is available.",
  oneOf: [monitoringEvaluationSchema, monitoringRunSchema],
};

const confirmedMonitoringTool = (name: string, description: string): ToolDefinition =>
  tool(
    name,
    description,
    objectSchema({ site_id: uuidSchema, confirm: { type: "boolean" } }, ["site_id", "confirm"]),
    monitoringActionSchema,
    "browser_session",
    {},
    mutationAnnotations,
    ["webmcp"],
  );

/** `checkpoint_tools/0`: the read-only tools of the checkpoint contract, MCP only. */
const checkpointTools = (): ReadonlyArray<ToolDefinition> => {
  const idFilters = {
    stage: { type: "string", enum: STAGES },
    strength: { type: "string", enum: ["MUST", "SHOULD", "MAY"] },
    category: { type: "string", enum: CATEGORIES },
    ar: {
      type: "string",
      description: "agentready.org practice id, for example AR-ACT-02.",
      pattern: "^AR-(FIND|READ|ACT)-[0-9]{2}$",
    },
  };
  const version = {
    type: "string",
    description: "Methodology version. The default is the current version.",
    pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
  };
  return [
    tool(
      "list_checkpoints",
      "List the checkpoint definitions with stable id, AR mapping, stage, strength, evidence, fix steps, verify command and aggregate rates.",
      objectSchema({ ...idFilters, version, include_retired: { type: "boolean" } }),
      jsonSchemaOf(CheckpointList),
      "none",
      {},
      readAnnotations,
      ["mcp"],
    ),
    tool(
      "get_checkpoint",
      "Get one checkpoint definition by stable id (ia.robots-txt) or legacy id (1.1). Give a domain to fill the verify command.",
      objectSchema(
        {
          id: { type: "string", description: "Stable id or legacy id." },
          version,
          domain: {
            type: "string",
            description: "Bare domain that fills {domain} in verify, for example example.com.",
            pattern: domainPattern,
          },
        },
        ["id"],
      ),
      jsonSchemaOf(CheckpointDefinition),
      "none",
      {},
      readAnnotations,
      ["mcp"],
    ),
    tool(
      "get_methodology",
      "Get the versioned methodology: the spec document (stages, AR practices, changelog, definitions), the scoring policy or the changelog.",
      objectSchema({
        version,
        document: {
          type: "string",
          enum: ["spec", "scoring", "changelog"],
          description: "The default is spec. The spec holds no weights or points.",
        },
      }),
      {
        type: "object",
        oneOf: [
          jsonSchemaOf(MethodologyDocument),
          jsonSchemaOf(ScoringDocument),
          jsonSchemaOf(ChangelogDocument),
        ],
      },
      "none",
      {},
      readAnnotations,
      ["mcp"],
    ),
    tool(
      "get_checkpoint_stats",
      "Get aggregate scanner data per checkpoint from the latest published benchmark: pass, partial, fail and skip rates.",
      objectSchema({
        ...idFilters,
        id: { type: "string", description: "Stable id or legacy id." },
      }),
      jsonSchemaOf(CheckpointStats),
      "none",
      {},
      readAnnotations,
      ["mcp"],
    ),
  ];
};

const ownerBearerTools = (): ReadonlyArray<ToolDefinition> => [
  tool(
    "get_monitoring_history",
    "Read authorized monitoring history, including standards updates and readiness changes.",
    objectSchema(
      {
        site_id: uuidSchema,
        limit: { type: "integer", minimum: 1, maximum: 100 },
        before: uuidSchema,
      },
      ["site_id"],
    ),
    objectSchema({ runs: { type: "array", items: monitoringRunSchema } }, ["runs"]),
    "owner_bearer",
  ),
  tool(
    "get_monitoring_diff",
    "Read one authorized monitoring change report, including any standards update.",
    objectSchema({ site_id: uuidSchema, run_id: uuidSchema }, ["site_id", "run_id"]),
    monitoringEvaluationSchema,
    "owner_bearer",
  ),
  tool(
    "get_monitoring_policy",
    "Read the authorized immutable monitoring policy currently applied to a site.",
    objectSchema({ site_id: uuidSchema }, ["site_id"]),
    monitoringPolicySchema,
    "owner_bearer",
  ),
  tool(
    "get_monitoring_status",
    "Read the latest authorized monitoring outcome and see whether content, capabilities, or current standards require action.",
    objectSchema({ site_id: uuidSchema }, ["site_id"]),
    monitoringStatusSchema,
    "owner_bearer",
  ),
];

const browserSessionTools = (): ReadonlyArray<ToolDefinition> => [
  tool(
    "setup_monitoring",
    "Set up owner monitoring and send a private email verification link.",
    objectSchema(
      {
        url: { type: "string", pattern: "^https?://.+" },
        email: { type: "string", format: "email" },
      },
      ["url", "email"],
    ),
    acceptedActionSchema("verification_sent"),
    "browser_session",
    {},
    mutationAnnotations,
    ["webmcp"],
  ),
  tool(
    "update_monitoring_schedule",
    "Change how often an owner-authorized site is checked.",
    objectSchema({ site_id: uuidSchema, schedule: { type: "string", enum: ["daily", "weekly"] } }, [
      "site_id",
      "schedule",
    ]),
    monitoringActionSchema,
    "browser_session",
    {},
    mutationAnnotations,
    ["webmcp"],
  ),
  confirmedMonitoringTool(
    "pause_monitoring",
    "Pause owner-authorized monitoring after explicit confirmation.",
  ),
  confirmedMonitoringTool(
    "resume_monitoring",
    "Resume owner-authorized monitoring after explicit confirmation.",
  ),
  confirmedMonitoringTool(
    "verify_monitoring_ownership",
    "Queue a new ownership verification check after explicit confirmation.",
  ),
  tool(
    "activate_monitoring",
    "Activate owner-authorized monitoring on a selected schedule after explicit confirmation.",
    objectSchema(
      {
        site_id: uuidSchema,
        schedule: { type: "string", enum: ["daily", "weekly"] },
        confirm: { type: "boolean" },
      },
      ["site_id", "schedule", "confirm"],
    ),
    monitoringActionSchema,
    "browser_session",
    {},
    mutationAnnotations,
    ["webmcp"],
  ),
  tool(
    "request_pdf_report",
    "Request a personalized PDF report through the verified-email delivery flow.",
    objectSchema(
      {
        domain: { type: "string" },
        email: { type: "string", format: "email" },
        company_name: { type: "string" },
      },
      ["domain", "email"],
    ),
    acceptedActionSchema("verification_sent"),
    "browser_session",
    {},
    mutationAnnotations,
    ["webmcp"],
  ),
];

/** `tools/0`: every tool definition, in the order of Phoenix. */
const allTools = (): ReadonlyArray<ToolDefinition> => [
  tool(
    "scan_website",
    "Scan a website and return a cached report when cooldown applies (contract 3.2 by default, or 4.0 on opt-in).",
    objectSchema(
      {
        url: urlSchema("Full website URL, including http or https."),
        contract_version: contractVersionSchema,
        locale: localeSchema,
      },
      ["url"],
    ),
    reportOrStateSchema(),
    "none",
    { "ui/resourceUri": SCORECARD_URI },
    mutationAnnotations,
  ),
  tool(
    "get_scan_results",
    "Get the latest scan report without starting a new scan (contract 3.2 by default, or 4.0 on opt-in).",
    objectSchema(
      {
        domain: { type: "string", description: "Bare domain, for example example.com." },
        only_failing: {
          type: "boolean",
          description:
            "When true, each category (and each panel in contract 4.0) lists only the checkpoints with the status fail or partial.",
        },
        contract_version: contractVersionSchema,
        locale: localeSchema,
      },
      ["domain"],
    ),
    reportOrStateSchema(),
    "none",
    { "ui/resourceUri": SCORECARD_URI },
  ),
  tool(
    "get_rankings",
    "Get compact public rankings of the scored websites.",
    objectSchema({
      industry: { type: "string" },
      grade_range: { type: "string", enum: ["high", "mid", "low"] },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    }),
    rankingsSchema,
    "none",
  ),
  tool(
    "compare_websites",
    "Compare two websites using complete scans and methodology-safe readiness deltas.",
    objectSchema(
      {
        url_a: urlSchema("First full public website URL."),
        url_b: urlSchema("Second full public website URL."),
      },
      ["url_a", "url_b"],
    ),
    comparisonSchema(),
    "none",
    {},
    mutationAnnotations,
  ),
  ...checkpointTools(),
  ...ownerBearerTools(),
  ...browserSessionTools(),
];

const TOOLS = allTools();

/** `tools/1`: the tools of one delivery channel. */
export const tools = (channel: Channel): ReadonlyArray<ToolDefinition> =>
  Arr.filter(TOOLS, (definition) =>
    Arr.contains(definition._meta["io.isagentready/channels"], channel),
  );

/** `tool/2`: one tool of a delivery channel. */
export const toolOf = (name: string, channel: Channel): Option.Option<ToolDefinition> =>
  Arr.findFirst(tools(channel), (definition) => definition.name === name);

interface Skill {
  readonly name: string;
  readonly description: string;
  readonly body: string;
}

const SKILLS: ReadonlyArray<Skill> = [
  {
    name: "scan-website",
    description:
      "Scan a public website and interpret its score, its purpose profiles and its access gate.",
    body: `Use this skill when a user wants a fresh AI readiness assessment.

## Workflow

1. Call \`scan_website\` with a full public URL.
2. If the response state is \`started\`, wait briefly and use \`get_scan_results\`.
3. Present the purpose profiles, their applicability, and their completeness first.
4. Then explain the score and its grade (or why the site is not measurable), detected surfaces, prioritized issues, exact score impact, and informational training exposure separately.

Training exposure is supplemental and does not change the readiness score.
`,
  },
  {
    name: "get-scan-results",
    description: "Retrieve and explain the latest score and purpose profiles of a domain.",
    body: `Use this skill when a scan already exists or after starting a scan.

Call \`get_scan_results\` with the bare domain. If the scan is still pending, retry after a short delay. Explain purpose profiles first, followed by the score, strongest and weakest areas, actionable issues, detected surfaces, and evidence. Preserve the distinction between scored findings and supplemental evidence.
`,
  },
  {
    name: "fix-checkpoints",
    description:
      "Fix failing checkpoints on a website with the stable checkpoint contract, then verify each fix.",
    body: `Use this skill when a user wants to fix the findings of a scan in their own code.

## Workflow

1. Call \`get_scan_results\` with the bare domain and \`only_failing: true\`.
2. Start with the issues. They are in priority order. Each issue has \`checkpoint_id\`, \`stage\`, \`strength\`, \`fix\` and \`verify\`.
3. Call \`get_checkpoint\` with the \`checkpoint_id\` and the domain when you need the full definition: \`why\`, \`references\`, \`evidence_source\` and \`expected\`.
4. Apply the \`fix.steps\` in order. Use \`code_example\` as a start, then change it to fit the site.
5. Run \`verify.command\` only when the user agrees. It is a read-only \`curl\` and \`jq\` check. Compare the result with \`verify.expect\`.
6. When \`verify.command\` is null, no shell check exists. Ask for a new scan with \`verify.rescan\` or \`scan_website\`.

\`failure.reason_code\` and \`failure.observed\` tell why the checkpoint failed. \`aggregate.rates.fail\` tells how many sites in the latest benchmark fail it. Use \`get_checkpoint_stats\` for all rates and \`get_methodology\` for the stages, the AR practices and the changelog.

Strength, stage and evidence type never change a score. The scoring policy is a separate document: call \`get_methodology\` with \`document: "scoring"\`.
`,
  },
  {
    name: "get-rankings",
    description: "Compare public websites using the compact current rankings.",
    body: `Use \`get_rankings\` to retrieve a bounded ranking list. Optional inputs are \`industry\`, \`grade_range\`, and \`limit\`.

The compact response contains \`domain\`, \`overall_score\`, \`letter_grade\`, \`methodology_version\`, and \`completed_at\`. Example:

\`{"rankings":[{"domain":"example.com","overall_score":92,"letter_grade":"A","methodology_version":"${currentMethodologyVersion}","completed_at":"2026-08-13T12:00:00Z"}],"total":1}\`

Scores from different methodology versions should not be presented as directly comparable without that qualification.
`,
  },
  {
    name: "compare-websites",
    description: "Compare two websites with methodology-safe readiness deltas.",
    body: `Use \`compare_websites\` with two full public URLs. The tool starts missing scans and returns \`running\` until both results are available.

Only present a winner, score gap, category deltas, or checkpoint changes when \`comparable\` is true. When methodologies differ, explain that the stored results cannot be compared numerically and suggest fresh scans under one methodology.
`,
  },
  {
    name: "monitor-ai-readiness",
    description:
      "Set up owner monitoring that reports readiness regressions and new standards or best practices.",
    body: `Use this skill when a site owner wants ongoing AI readiness monitoring.

Monitoring setup uses the owner API described by the OpenAPI document at \`/openapi.json\`. Create the site, store the one-time management token securely, publish the requested HTTPS verification file, verify ownership, choose the profile and policy, then configure email or webhook delivery.

Monitoring watches two kinds of change: regressions in the site and standards updates that introduce or retire relevant practices. Remote MCP exposes owner-authorized reads. In a supported browser, WebMCP can also set up monitoring and apply owner-authorized configuration changes through the active private browser session.
`,
  },
  {
    name: "review-readiness-update",
    description:
      "Review an authorized monitoring update and turn changes or new standards into clear next actions.",
    body: `Send the management token only in the HTTP \`Authorization: Bearer <token>\` header. Never put it in tool arguments or chat output.

Start with \`get_monitoring_status\`. Use \`get_monitoring_diff\` for the full change report, \`get_monitoring_history\` for context, and \`get_monitoring_policy\` to explain the expected baseline. Distinguish site regressions from \`standards_update\` guidance. Lead with what changed, why it matters, and the next action. Technical evidence can follow when useful.
`,
  },
];

/** `humanize/1`: each word with its first letter in upper case. */
const humanize = (name: string): string =>
  Arr.join(
    Arr.map(
      Arr.filter(Str.split(Str.replaceAll(name, "-", " "), " "), (word) => word !== ""),
      (word) => Str.capitalize(Str.toLowerCase(word)),
    ),
    " ",
  );

/** `render_skill_markdown/1`. */
const renderSkill = (skill: Skill): string => `---
name: ${skill.name}
description: ${skill.description}
---
# ${humanize(skill.name)}

${Str.trim(skill.body)}

## Contract

${scoringPolicy}

Request \`contract_version: "4.0"\` for the report of this methodology. The default contract 3.2 lists the five evidence categories without a grade per category. A stored scan of an older methodology version keeps its own categories, weights and grade bands.

Each checkpoint has a stable id (\`checkpoint_id\`, for example \`ia.robots-txt\`) and keeps its legacy \`id\`. The checkpoint contract adds the AR practice ids, the stage (find, read or act), the strength, the evidence type, fix steps, a read-only verify command and aggregate rates. Definitions: \`/api/v2/checkpoints\`. Methodology and changelog: \`/api/v2/methodology\`.

MCP endpoint: \`/mcp\`
`;

const LEGACY_SKILL_ALIASES: Readonly<Record<string, string>> = {
  scan_website: "scan-website",
  get_scan_results: "get-scan-results",
  get_rankings: "get-rankings",
};

/** `skill_markdown/1`: the skill file of a name or a documented alias. */
export const skillMarkdown = (name: string): Option.Option<string> => {
  const canonical = LEGACY_SKILL_ALIASES[name] ?? name;
  return Option.map(
    Arr.findFirst(SKILLS, (skill) => skill.name === canonical),
    renderSkill,
  );
};

const hex = (bytes: ArrayBuffer): string =>
  Arr.join(
    Arr.map(Arr.fromIterable(new Uint8Array(bytes)), (byte) =>
      Str.padStart(2, "0")(byte.toString(16)),
    ),
    "",
  );

/** `skills_index/1`: the Agent Skills discovery index with the digest of each file. */
export const skillsIndex = (baseUrl: string): Effect.Effect<JsonObject> =>
  Effect.map(
    Effect.forEach(SKILLS, (skill) => {
      const markdown = renderSkill(skill);
      return Effect.map(
        Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(markdown))),
        (digest) => ({
          name: skill.name,
          type: "skill-md",
          description: skill.description,
          url: `${baseUrl}/.well-known/agent-skills/${skill.name}/SKILL.md`,
          digest: `sha256:${hex(digest)}`,
        }),
      );
    }),
    (skills) => ({ $schema: SKILLS_SCHEMA, skills }),
  );

/** `tools_markdown/0`: one line per MCP tool. */
export const toolsMarkdown = (): string =>
  Arr.join(
    Arr.map(tools("mcp"), (definition) => `- \`${definition.name}\`: ${definition.description}`),
    "\n",
  );

/** `scanner_summary/0`. */
export const scannerSummary = (): string =>
  `Methodology ${currentMethodologyVersion} with ${currentCheckpointCount} checkpoints and 4 weighted headline categories; contract_version 4.0 returns its report. ` +
  "The v3 report includes normalized readiness profiles, explicit score context, detected surfaces, and informational training exposure.";
