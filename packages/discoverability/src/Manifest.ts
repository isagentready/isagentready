/**
 * The public description of the current probe set. Port of
 * `Discoverability.probe_set_manifest/0`: the probes, the answer statuses,
 * the evidence sources and the size limits of an imported observation.
 */
import { type Probe, PROBE_SET_HASH, PROBE_SET_VERSION, PROBES } from "./ProbeSets.ts";

/** The limits of `Discoverability.import/2`. */
export const LIMITS = {
  max_observations: 20,
  max_answer_summary_bytes: 2_000,
  max_evidence_bytes: 4_000,
  max_citation_url_bytes: 2_048,
  max_provenance_bytes: 4_000,
} as const;

export const STATUSES = ["found", "not_found", "ambiguous", "error"] as const;

export const EVIDENCE_SOURCES = [
  "provider_response",
  "provider_citation",
  "manual_review",
] as const;

/** The answer of `probe_set_manifest/0`. */
export interface ProbeSetManifest {
  readonly schema_version: "1";
  readonly probe_set_version: string;
  readonly probe_set_hash: string;
  readonly hash_algorithm: "sha256";
  readonly site_prompt_template: string;
  readonly probes: ReadonlyArray<Probe>;
  readonly statuses: typeof STATUSES;
  readonly evidence_sources: typeof EVIDENCE_SOURCES;
  readonly limits: typeof LIMITS;
}

/** `probe_set_manifest/0`. */
export const probeSetManifest = (): ProbeSetManifest => ({
  schema_version: "1",
  probe_set_version: PROBE_SET_VERSION,
  probe_set_hash: PROBE_SET_HASH,
  hash_algorithm: "sha256",
  site_prompt_template: "{prompt}\n\nSite: {domain}",
  probes: PROBES,
  statuses: STATUSES,
  evidence_sources: EVIDENCE_SOURCES,
  limits: LIMITS,
});
