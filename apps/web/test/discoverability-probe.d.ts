/** Type declarations for the standalone Node.js probe runner under `apps/web/public/tools/`. */
declare module "*/public/tools/discoverability-probe.mjs" {
  export interface ProbeDefinition {
    readonly key?: string;
    readonly prompt: string;
    readonly same_site_citation_required: boolean;
    readonly allow_subdomains?: boolean;
  }

  export interface ProbeSetTemplate {
    readonly site_prompt_template: string;
  }

  export interface ClassificationResult {
    readonly status: "found" | "not_found";
    readonly position: number | null;
    readonly citation_url: string | null;
    readonly urls: ReadonlyArray<string>;
  }

  export interface ProbeSetManifest {
    readonly schema_version: string;
    readonly probe_set_version: string;
    readonly probe_set_hash: string;
    readonly site_prompt_template: string;
    readonly limits: {
      readonly max_evidence_bytes: number;
    };
    readonly probes: ReadonlyArray<ProbeDefinition & { readonly key: string }>;
  }

  export interface ProbeRunResult {
    readonly probeKey: string;
    readonly answer?: string;
    readonly error?: string;
    readonly observedAt: string;
  }

  export interface BuildObservationPayloadInput {
    readonly probeSet: ProbeSetManifest;
    readonly domain: string;
    readonly provider: string;
    readonly model: string;
    readonly locale: string;
    readonly requestId: string;
    readonly results: ReadonlyArray<ProbeRunResult>;
  }

  export const normalizeHost: (host: string) => string;
  export const buildPrompt: (
    probeSet: ProbeSetTemplate,
    probe: ProbeDefinition,
    domain: string,
  ) => string;
  export const classifyAnswer: (
    probe: ProbeDefinition,
    answer: string,
    domain: string,
  ) => ClassificationResult;
  export const buildObservationPayload: (input: BuildObservationPayloadInput) => {
    readonly [key: string]: unknown;
  };
}
