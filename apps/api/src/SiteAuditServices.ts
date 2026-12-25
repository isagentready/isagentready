import { SiteAudits } from "@isagentready/db/SiteAudits";
import { DestinationCheck } from "@isagentready/site-audits/orders";
import type { ReportStore } from "@isagentready/site-audits/runs";
import { SiteAuditSettings, type SiteAuditSettingsShape } from "@isagentready/site-audits/settings";
import { StripeCheckout, stripeCheckoutLayer } from "@isagentready/site-audits/stripe";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Workflows from "alchemy/Workflows";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { AuditRunnerHost } from "./AuditRunnerHost.ts";
import { causeLogFields } from "./http/frame/defect.ts";
import type { RequestQuota } from "./http/frame/rateLimit.ts";
import { databaseLayer, documentBucketLayer, type ScanBindings } from "./ScanServices.ts";
import { dohDestinationCheck } from "./siteAudits/destination.ts";
import { AuditRunnerGateway } from "./siteAudits/engine.ts";
import {
  AuditReports,
  auditReportsLayer,
  reportStoreLayer,
} from "@isagentready/site-audits/report-storage";
import { AuditWorkflows, restartPayload, startPayload } from "./siteAudits/webhook.ts";
import {
  AuditAdmission,
  AuditPipelineConfig,
  type AuditPipelineSettings,
  AuditWorkflow,
} from "./siteAudits/workflow.ts";

/**
 * The name of the audit queue in the admission Durable Object class. The
 * scanner queue is the object `scanner` of the same class: each object has
 * its own slots, so audits never take a slot of the free scans.
 */
const AUDIT_ADMISSION_QUEUE_NAME = "audits";

/** The bindings of the site audits: the runner hosts and the audit workflow client. */
export const bindSiteAudits = Effect.gen(function* () {
  const hosts = yield* AuditRunnerHost;
  return { hosts };
});

type SiteAuditBindings = Effect.Success<typeof bindSiteAudits>;

/** The workflow client. Only the Worker binds it: a workflow does not start itself. */
export const bindAuditWorkflow = Workflows.RunWorkflow(AuditWorkflow);

type AuditWorkflowClient = Effect.Success<typeof bindAuditWorkflow>;

/** The test settings of the site audits. Only a test lane sets them. */
interface SiteAuditTestSettings {
  /** The origin of a fake Stripe API in place of `https://api.stripe.com`. */
  readonly stripeApiBase: string | null;
  /** `true` lets a host below `.fixture.test` pass the destination check. */
  readonly fixtureHosts: boolean;
}

const STRIPE_API = "https://api.stripe.com";

/** The HTTP client of the Stripe API. A test lane points it at a fake Stripe. */
const stripeHttpClient = (apiBase: string | null): Layer.Layer<HttpClient.HttpClient> =>
  apiBase === null
    ? FetchHttpClient.layer
    : Layer.effect(
        HttpClient.HttpClient,
        Effect.map(Effect.service(HttpClient.HttpClient), (client) =>
          HttpClient.mapRequest(client, (request) =>
            Str.startsWith(STRIPE_API)(request.url)
              ? HttpClientRequest.setUrl(
                  request,
                  `${apiBase}${Str.slice(request.url, STRIPE_API.length)}`,
                )
              : request,
          ),
        ),
      ).pipe(Layer.provide(FetchHttpClient.layer));

const runnerGatewayLayer = (bindings: SiteAuditBindings) =>
  Layer.effect(
    AuditRunnerGateway,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      AuditRunnerGateway.of({
        runStep: (request) =>
          bindings.hosts
            .getByName(request.runId)
            .runStep(request)
            .pipe(Effect.provideContext(context)),
        stop: ({ runId, attempt }) =>
          bindings.hosts
            .getByName(runId)
            .stop(attempt)
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Audit runner stop failed").pipe(
                  Effect.annotateLogs({ runId, ...causeLogFields(cause) }),
                ),
              ),
              Effect.provideContext(context),
            ),
      }),
    ),
  );

const admissionLayer = (scan: ScanBindings) =>
  Layer.effect(
    AuditAdmission,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const queue = () => scan.admissions.getByName(AUDIT_ADMISSION_QUEUE_NAME);
      return AuditAdmission.of({
        acquire: ({ runId, attempt }, policy, resume) =>
          queue()
            .acquire({ scanId: runId, attempt, policy, resume })
            .pipe(Effect.provideContext(context)),
        release: ({ runId, attempt }) =>
          queue().release(runId, attempt).pipe(Effect.provideContext(context)),
        place: (runId, staleMs) =>
          queue()
            .place({ scanId: runId, staleMs })
            .pipe(
              Effect.orElseSucceed(() => null),
              Effect.provideContext(context),
            ),
        holds: (runId, staleMs) =>
          queue()
            .holds({ scanId: runId, staleMs })
            .pipe(
              // When the queue does not answer, the run counts as held: a start waits for the next pass.
              Effect.orElseSucceed(() => true),
              Effect.provideContext(context),
            ),
      });
    }),
  );

const workflowsLayer = (workflow: AuditWorkflowClient) =>
  Layer.effect(
    AuditWorkflows,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const startInstance = (payload: ReturnType<typeof startPayload>) =>
        workflow.start(payload).pipe(
          Effect.asVoid,
          // The stale-audit check starts a queued run without a live workflow after 5 minutes.
          Effect.catchCause((cause) =>
            Effect.logWarning("Audit workflow start failed").pipe(
              Effect.annotateLogs({ runId: payload.runId, ...causeLogFields(cause) }),
            ),
          ),
          Effect.provideContext(context),
        );
      return AuditWorkflows.of({
        start: (run) => startInstance(startPayload(run)),
        restart: (run, now) => startInstance(restartPayload(run, now)),
      });
    }),
  );

/** The services of the audit workflow steps. */
export const auditPipelineServicesLayer = (
  scan: ScanBindings,
  audits: SiteAuditBindings,
): Layer.Layer<
  SiteAudits | ReportStore | AuditRunnerGateway | AuditAdmission,
  never,
  RuntimeContext
> =>
  Layer.mergeAll(
    SiteAudits.layer.pipe(Layer.provide(databaseLayer(scan))),
    reportStoreLayer.pipe(Layer.provide(documentBucketLayer(scan))),
    runnerGatewayLayer(audits),
    admissionLayer(scan),
  );

/** The services of the site audit endpoints, the webhook and the stale-audit sweep. */
export const siteAuditServicesLayer = (input: {
  readonly scan: ScanBindings;
  readonly audits: SiteAuditBindings;
  readonly workflow: AuditWorkflowClient;
  readonly settings: SiteAuditSettingsShape;
  readonly test: SiteAuditTestSettings;
  readonly quota: Layer.Layer<RequestQuota, never, RuntimeContext>;
  readonly pipeline: AuditPipelineSettings;
}): Layer.Layer<
  | SiteAudits
  | SiteAuditSettings
  | StripeCheckout
  | DestinationCheck
  | AuditReports
  | ReportStore
  | AuditWorkflows
  | AuditAdmission
  | AuditRunnerGateway
  | RequestQuota,
  never,
  RuntimeContext
> => {
  const settings = Layer.succeed(SiteAuditSettings, input.settings);
  return Layer.mergeAll(
    SiteAudits.layer.pipe(Layer.provide(databaseLayer(input.scan))),
    settings,
    stripeCheckoutLayer.pipe(
      Layer.provide(Layer.merge(stripeHttpClient(input.test.stripeApiBase), settings)),
    ),
    dohDestinationCheck({ fixtureHosts: input.test.fixtureHosts }).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
    Layer.merge(auditReportsLayer, reportStoreLayer).pipe(
      Layer.provide(documentBucketLayer(input.scan)),
    ),
    workflowsLayer(input.workflow),
    admissionLayer(input.scan),
    runnerGatewayLayer(input.audits),
    Layer.succeed(AuditPipelineConfig, input.pipeline),
    input.quota,
  );
};
