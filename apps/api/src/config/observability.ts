/**
 * The Workers Observability settings of the stack
 * (docs/operations/observability.md).
 *
 * - Each Worker keeps every log line and every trace: the head sampling
 *   rate is 1 at the present volume of about 50 scans per day.
 * - Workers Issues groups the errors of each Worker. `alchemy.run.ts`
 *   creates the e-mail alert (`OBSERVABILITY_ALERT_EMAIL`).
 * - The Website Worker keeps no invocation log and no trace. Cloudflare
 *   stores the full request URL in both, and the URL of a report download,
 *   an e-mail verification or an access link holds a token.
 * - The API Worker receives no token in a URL. The report download token
 *   travels in a header (`RenderRoutes.ts`).
 * - Cloudflare removes the query string from each request URL in the logs
 *   and the traces of both Workers (`redactQueryString`).
 */

/** The share of requests that Workers Logs and traces keep. Lower it when the volume grows. */
const HEAD_SAMPLING_RATE = 1;

/**
 * The observability settings of a Worker, in the field names of the
 * Cloudflare API. The Worker props of Alchemy take this shape.
 */
interface WorkerObservabilitySettings {
  readonly enabled: boolean;
  readonly headSamplingRate: number;
  readonly redactQueryString: boolean;
  readonly logs: {
    readonly enabled: boolean;
    readonly invocationLogs: boolean;
    readonly headSamplingRate: number;
  };
  readonly traces: { readonly enabled: boolean; readonly headSamplingRate?: number };
  readonly issues: { readonly enabled: boolean };
}

/** The API Worker: logs with invocation logs, traces and Issues. */
export const apiObservability: WorkerObservabilitySettings = {
  enabled: true,
  headSamplingRate: HEAD_SAMPLING_RATE,
  redactQueryString: true,
  logs: { enabled: true, invocationLogs: true, headSamplingRate: HEAD_SAMPLING_RATE },
  traces: { enabled: true, headSamplingRate: HEAD_SAMPLING_RATE },
  issues: { enabled: true },
};

/** The Website Worker: its own log lines and Issues, no invocation log and no trace. */
export const websiteObservability: WorkerObservabilitySettings = {
  enabled: true,
  headSamplingRate: HEAD_SAMPLING_RATE,
  redactQueryString: true,
  logs: { enabled: true, invocationLogs: false, headSamplingRate: HEAD_SAMPLING_RATE },
  traces: { enabled: false },
  issues: { enabled: true },
};
