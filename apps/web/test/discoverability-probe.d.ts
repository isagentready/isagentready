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
}
