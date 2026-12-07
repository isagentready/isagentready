import * as Schema from "effect/Schema";
import { open, OpenObject, rawJsonSchema } from "../jsonSchema.ts";

/** A SHA-256 digest in lowercase hex. */
const Sha256Hex = Schema.String.check(Schema.isPattern(new RegExp("^[0-9a-f]{64}$", "u")));

/** The fields that name one probe set and one provider run. */
const probeSetFields = {
  probe_set_version: Schema.String,
  probe_set_hash: Sha256Hex,
  provider: Schema.String,
  model: Schema.String,
  locale: Schema.String,
};

/** The fields that name one probe of a probe set. */
const probeIdentityFields = {
  ...probeSetFields,
  probe_key: Schema.String,
  prompt_sha256: Sha256Hex,
};

/** A shape that several schemas of the contract share. */
export const EvidenceSourcesShape = Schema.Literals([
  "provider_response",
  "provider_citation",
  "manual_review",
]);

/** A shape that several schemas of the contract share. */
export const StatusesShape = Schema.Literals(["found", "not_found", "ambiguous", "error"]);

export const DiscoverabilityProbe = open(
  Schema.Struct({
    key: Schema.String.annotate({ description: "Probe key to send as probe_key." }),
    prompt: Schema.String.annotate({ description: "Provider-neutral probe prompt." }),
    same_site_citation_required: Schema.Boolean.annotate({
      description: "A found observation needs a citation URL on the site domain.",
    }),
    allow_subdomains: Schema.Boolean.annotate({
      description: "Citation URLs on subdomains of the site also count.",
    }),
  }),
)
  .annotate({ description: "One immutable discoverability probe." })
  .annotate({ identifier: "DiscoverabilityProbe" });

export const DiscoverabilityProbeSet = open(
  Schema.Struct({
    schema_version: Schema.Literal("1").annotate({ description: "Import schema version to send." }),
    probe_set_version: Schema.String.annotate({ description: "Version of the probe registry." }),
    probe_set_hash: Schema.String.annotate({
      description: "SHA-256 of the canonical probe set serialization.",
    }).check(Schema.isPattern(new RegExp("^[0-9a-f]{64}$", "u"))),
    hash_algorithm: Schema.Literal("sha256"),
    site_prompt_template: Schema.String.annotate({
      description:
        "Template for the prompt sent to the provider. Replace {prompt} with the probe prompt and {domain} with the site domain without www.",
    }),
    probes: Schema.Array(DiscoverabilityProbe),
    statuses: Schema.Array(StatusesShape),
    evidence_sources: Schema.Array(EvidenceSourcesShape),
    limits: open(
      Schema.Struct({
        max_observations: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        max_answer_summary_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        max_evidence_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        max_citation_url_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        max_provenance_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      }),
    ),
    import_path: Schema.String.annotate({
      description:
        "Path template of the import endpoint. Replace {site_id} with the monitored site id.",
    }),
  }),
)
  .annotate({
    description:
      "The current immutable discoverability probe set and the rules a client needs to build a valid observation import.",
  })
  .annotate({ identifier: "DiscoverabilityProbeSet" });

export const DiscoverabilityObservationInput = rawJsonSchema({
  type: "object",
  additionalProperties: false,
  required: ["probe_key", "status", "evidence_source", "observed_at"],
  oneOf: [
    {
      description:
        "A found observation. Position is optional. Brand and developer probes require a credential-free same-site citation URL, with subdomains allowed only by the immutable probe definition.",
      properties: { status: { type: "string", enum: ["found"] } },
      oneOf: [
        {
          properties: {
            probe_key: { type: "string", enum: ["brand_discovery", "developer_discovery"] },
            citation_url: { type: "string", format: "uri", nullable: false },
          },
          required: ["citation_url"],
        },
        { properties: { probe_key: { type: "string", enum: ["recommendation_presence"] } } },
      ],
    },
    {
      description: "A non-found, ambiguous, or error observation. Position must be null or absent.",
      properties: {
        status: { type: "string", enum: ["not_found", "ambiguous", "error"] },
        position: { type: "integer", nullable: true, enum: [null] },
      },
    },
  ],
  properties: {
    probe_key: {
      type: "string",
      enum: ["brand_discovery", "developer_discovery", "recommendation_presence"],
      maxLength: 80,
      "x-maxBytes": 80,
    },
    status: { type: "string", enum: ["found", "not_found", "ambiguous", "error"] },
    position: {
      type: "integer",
      minimum: 1,
      maximum: 10000,
      nullable: true,
      description: "Allowed only when status is found.",
    },
    citation_url: {
      type: "string",
      format: "uri",
      maxLength: 2048,
      "x-maxBytes": 2048,
      nullable: true,
      description:
        "Credential-free HTTP(S) URL, capped at 2048 UTF-8 bytes. Required when brand_discovery or developer_discovery is found. Any supplied citation for brand_discovery and developer_discovery, including non-found observations, is same-site validated. Subdomains are accepted only when the immutable probe definition allows them. Query and fragment parameters may not contain credential names or values.",
    },
    answer_summary: { type: "string", maxLength: 2000, "x-maxBytes": 2000, nullable: true },
    evidence_source: {
      type: "string",
      enum: ["provider_response", "provider_citation", "manual_review"],
    },
    evidence: { type: "string", maxLength: 4000, "x-maxBytes": 4000, nullable: true },
    observed_at: { type: "string", format: "date-time", maxLength: 64, "x-maxBytes": 64 },
  },
}).annotate({ identifier: "DiscoverabilityObservationInput" });

export const DiscoverabilityObservationImportInput = Schema.Struct({
  request_id: Schema.String.annotate({ format: "uuid" }),
  schema_version: Schema.Literal("1"),
  provider: Schema.String.annotate({
    description: "Provider identifier, capped at 80 UTF-8 bytes.",
    "x-maxBytes": 80,
  }).check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(80)),
  model: Schema.String.annotate({
    description: "Model or engine identifier, capped at 120 UTF-8 bytes.",
    "x-maxBytes": 120,
  }).check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(120)),
  locale: Schema.String.annotate({
    description: "Normalized locale, capped at 35 UTF-8 bytes.",
    "x-maxBytes": 35,
  }).check(Schema.isMinCodePoints(2), Schema.isMaxCodePoints(35)),
  provenance: OpenObject.annotate({
    description:
      "Credential-free provenance metadata, capped at 4000 canonical JSON bytes. Secret key names are rejected after separator and case normalization.",
    maxProperties: 20,
    "x-maxBytes": 4000,
  }),
  observations: Schema.Array(DiscoverabilityObservationInput)
    .annotate({ uniqueItems: true })
    .check(Schema.isMinLength(1), Schema.isMaxLength(20)),
}).annotate({ identifier: "DiscoverabilityObservationImportInput" });

export const DiscoverabilityObservation = Schema.Struct({
  id: Schema.String.annotate({ format: "uuid" }),
  batch_id: Schema.String.annotate({ format: "uuid" }),
  ...probeIdentityFields,
  status: StatusesShape,
  position: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10000 }))),
  citation_url: Schema.NullOr(Schema.String).annotate({ format: "uri" }),
  answer_summary: Schema.NullOr(Schema.String),
  evidence_source: EvidenceSourcesShape,
  evidence: Schema.NullOr(Schema.String),
  observed_at: Schema.String.annotate({ format: "date-time" }),
  provenance: OpenObject,
  experimental: Schema.Literal(true),
  included_in_score: Schema.Literal(false),
  causal_claim: Schema.Literal(false),
  label: Schema.Literal("observation"),
}).annotate({ identifier: "DiscoverabilityObservation" });

export const DiscoverabilityObservationBatch = Schema.Struct({
  id: Schema.String.annotate({ format: "uuid" }),
  request_id: Schema.String.annotate({ format: "uuid" }),
  schema_version: Schema.Literal("1"),
  ...probeSetFields,
  provenance: OpenObject,
  observation_count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  experimental: Schema.Literal(true),
  included_in_score: Schema.Literal(false),
  causal_claim: Schema.Literal(false),
  inserted_at: Schema.String.annotate({ format: "date-time" }),
  observations: Schema.Array(DiscoverabilityObservation),
}).annotate({ identifier: "DiscoverabilityObservationBatch" });

export const DiscoverabilityAssociationPoint = Schema.Struct({
  observation_id: Schema.String.annotate({ format: "uuid" }),
  batch_id: Schema.String.annotate({ format: "uuid" }),
  observed_at: Schema.String.annotate({ format: "date-time" }),
  ...probeIdentityFields,
  status: StatusesShape,
  position: Schema.NullOr(Schema.Int),
  citation_url: Schema.NullOr(Schema.String).annotate({ format: "uri" }),
}).annotate({ identifier: "DiscoverabilityAssociationPoint" });

/** A shape that several schemas of the contract share. */
export const BeforeShape = Schema.NullOr(DiscoverabilityAssociationPoint);

export const DiscoverabilityAssociationResult = Schema.Struct({
  analysis_version: Schema.Literal("1"),
  interpretation: Schema.Literal("observed_association_only"),
  causal_claim: Schema.Literal(false),
  before: BeforeShape,
  after: BeforeShape,
  incompatible_dimensions: Schema.Array(
    Schema.Literals([
      "probe_set_version",
      "probe_set_hash",
      "provider",
      "model",
      "locale",
      "probe_key",
      "prompt_sha256",
    ]),
  ),
  limitations: Schema.Array(Schema.String),
}).annotate({ identifier: "DiscoverabilityAssociationResult" });

export const DiscoverabilityObservationIdentity = Schema.Struct({
  ...probeIdentityFields,
}).annotate({ identifier: "DiscoverabilityObservationIdentity" });

export const DiscoverabilityAssociation = Schema.Struct({
  intervention_id: Schema.String.annotate({ format: "uuid" }),
  source: Schema.Literal("discoverability"),
  probe_key: Schema.String,
  identity: DiscoverabilityObservationIdentity,
  status: Schema.Literals(["available", "insufficient_coverage", "version_incompatible"]),
  experimental: Schema.Literal(true),
  included_in_score: Schema.Literal(false),
  causal_claim: Schema.Literal(false),
  result: DiscoverabilityAssociationResult,
}).annotate({ identifier: "DiscoverabilityAssociation" });

export const DiscoverabilityObservationTimelineMeta = Schema.Struct({
  limit: Schema.Literal(100),
  returned: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  truncated: Schema.Boolean,
  order: Schema.Literal("chronological"),
}).annotate({ identifier: "DiscoverabilityObservationTimelineMeta" });
