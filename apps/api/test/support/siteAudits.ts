/**
 * Test doubles of the site audits in the Worker: the data layer on the
 * SQLite test database, R2 in memory, a Stripe stub that records each call,
 * the destination check, a recorder of the workflow starts, and the
 * request buckets in memory. No test calls Stripe or a DNS resolver.
 */
import { DocumentBucket, memoryBucket } from "@isagentready/db/ScanDocumentStore";
import type { SiteAuditRunRow } from "@isagentready/db/Rows";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import { SiteAuditSettings, type SiteAuditSettingsShape } from "@isagentready/site-audits/settings";
import { type CheckoutOrder, StripeCheckout } from "@isagentready/site-audits/stripe";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { withDatabase } from "../../../../packages/db/test/support/layers.ts";
import {
  destinationCheck,
  settings as domainSettings,
} from "../../../../packages/site-audits/test/support/layers.ts";
import { frame } from "../../src/http/frame/frame.ts";
import { siteAuditRoutes } from "../../src/siteAudits/routes.ts";
import type { RequestQuota } from "../../src/http/frame/rateLimit.ts";
import {
  type AuditReports,
  auditReportsLayer,
  reportStoreLayer,
} from "@isagentready/site-audits/report-storage";
import type { SqlBatch } from "@isagentready/db/Sql";
import type { DestinationCheck } from "@isagentready/site-audits/orders";
import type { ReportStore } from "@isagentready/site-audits/runs";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as SqlClient from "effect/sql/SqlClient";
import { AuditWorkflows, WEBHOOK_PATH, webhookResponse } from "../../src/siteAudits/webhook.ts";
import { memoryRequestQuota } from "./app.ts";
import {
  type AdmissionState,
  admit,
  emptyAdmissionState,
  holdsPlace,
  queuePlace,
  release,
} from "../../src/scans/admission.ts";
import { AuditAdmission } from "../../src/siteAudits/workflow.ts";
import type { PdfPrinter, RenderBucket, RenderSlots } from "../../src/rendering/services.ts";
import { makeRenderRecorder, type RenderRecorder, renderTestServices } from "./rendering.ts";

const settings: SiteAuditSettingsShape = domainSettings;

interface AuditRecorder {
  /** The runs whose workflow started, in order. */
  readonly started: Ref.Ref<ReadonlyArray<SiteAuditRunRow>>;
  /** The order id of each Stripe call. */
  readonly stripeCalls: Ref.Ref<ReadonlyArray<string>>;
  readonly objects: Map<string, Uint8Array>;
  readonly counters: Map<string, Map<string, unknown>>;
  /** The slots and the queue of the audit queue. */
  readonly queue: Ref.Ref<AdmissionState>;
  /** The render bucket, the printer and the render gate of the PDF export. */
  readonly render: RenderRecorder;
}

export const makeAuditRecorder: Effect.Effect<AuditRecorder> = Effect.gen(function* () {
  return {
    started: yield* Ref.make<ReadonlyArray<SiteAuditRunRow>>([]),
    stripeCalls: yield* Ref.make<ReadonlyArray<string>>([]),
    objects: new Map(),
    counters: new Map(),
    queue: yield* Ref.make(emptyAdmissionState),
    render: yield* makeRenderRecorder,
  };
});

const stripeRecorder = (recorder: AuditRecorder): Layer.Layer<StripeCheckout> =>
  Layer.succeed(StripeCheckout, {
    create: (order: CheckoutOrder) =>
      Effect.as(
        Ref.update(recorder.stripeCalls, (calls) => [...calls, order.id]),
        {
          id: `cs_${order.id}`,
          url: `https://checkout.stripe.com/c/pay/cs_${order.id}`,
        },
      ),
  });

/** The services of the site audit endpoints and the webhook, on one database. */
/** The services without the audit queue: the workflow tests give their own queue. */
export const baseAuditServices = (
  recorder: AuditRecorder,
  overrides: Partial<SiteAuditSettingsShape> = {},
): Layer.Layer<Exclude<AuditServices, AuditAdmission>> => {
  const bucket = Layer.succeed(DocumentBucket, memoryBucket(recorder.objects));
  return Layer.mergeAll(
    Layer.succeed(SiteAuditSettings, { ...settings, ...overrides }),
    stripeRecorder(recorder),
    destinationCheck(["private.example"]),
    auditReportsLayer.pipe(Layer.provide(bucket)),
    reportStoreLayer.pipe(Layer.provide(bucket)),
    Layer.succeed(AuditWorkflows, {
      start: (run: SiteAuditRunRow) => Ref.update(recorder.started, (runs) => [...runs, run]),
      restart: (run: SiteAuditRunRow) => Ref.update(recorder.started, (runs) => [...runs, run]),
    }),
    memoryRequestQuota(recorder.counters),
    renderTestServices(recorder.render),
  ).pipe(Layer.provideMerge(withDatabase(SiteAudits.layer)));
};

/** The audit queue in memory, one call at a time as its Durable Object runs them. */
export const memoryAuditAdmission = (state: Ref.Ref<AdmissionState>): Layer.Layer<AuditAdmission> =>
  Layer.succeed(AuditAdmission, {
    acquire: ({ runId, attempt }, policy, resume) =>
      Effect.flatMap(
        Effect.clockWith((clock) => clock.currentTimeMillis),
        (now) =>
          Ref.modify(state, (current) => {
            const result = admit(current, { scanId: runId, attempt, policy, resume, now });
            return [result.admission, result.state] as const;
          }),
      ),
    release: ({ runId, attempt }) =>
      Ref.update(state, (current) => release(current, runId, attempt)),
    holds: (runId, staleMs) =>
      Effect.zipWith(
        Effect.clockWith((clock) => clock.currentTimeMillis),
        Ref.get(state),
        (now, current) => holdsPlace(current, { scanId: runId, now, staleMs }),
      ),
    place: (runId, staleMs) =>
      Effect.zipWith(
        Effect.clockWith((clock) => clock.currentTimeMillis),
        Ref.get(state),
        (now, current) => queuePlace(current, { scanId: runId, now, staleMs }),
      ),
  });

/** The services of the endpoints and the webhook, with the audit queue of the recorder. */
export const auditServices = (
  recorder: AuditRecorder,
  overrides: Partial<SiteAuditSettingsShape> = {},
): Layer.Layer<AuditServices> =>
  Layer.merge(baseAuditServices(recorder, overrides), memoryAuditAdmission(recorder.queue));

export type AuditServices =
  | SiteAudits
  | SiteAuditSettings
  | StripeCheckout
  | DestinationCheck
  | AuditReports
  | ReportStore
  | AuditWorkflows
  | AuditAdmission
  | RequestQuota
  | RenderBucket
  | PdfPrinter
  | RenderSlots
  | SqlClient.SqlClient
  | SqlBatch
  | SecureRandom.SecureRandom;

/** Sends one request as `ApiRuntime.ts` routes it: the webhook, or the frame and the routes. */
export const serveAudits = (
  request: Request,
): Effect.Effect<Response, HttpServerError.HttpServerError, AuditServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const context = yield* Effect.context<AuditServices>();
      const app = yield* HttpRouter.toHttpEffect(siteAuditRoutes(Layer.succeedContext(context)));
      const response =
        new URL(request.url).pathname === WEBHOOK_PATH ? yield* webhookResponse : yield* frame(app);
      return HttpServerResponse.toWeb(response);
    }).pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(request),
      ),
    ),
  );

/** A JSON request to an internal endpoint with the token of a visitor. */
export const internal = (
  method: "GET" | "POST",
  path: string,
  options: { readonly token?: string; readonly body?: string; readonly ip?: string } = {},
): Request =>
  new Request(`https://api.internal/internal/web/site-audits${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": options.ip ?? "192.0.2.10",
      ...(options.token === undefined ? {} : { "x-site-audit-token": options.token }),
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The status, the text, the headers and the parsed JSON of a response. */
export const readJson = (
  response: Response,
): Effect.Effect<{
  readonly status: number;
  readonly text: string;
  readonly headers: Headers;
  readonly body: unknown;
}> =>
  Effect.map(
    Effect.promise(() => response.text()),
    (text) => ({
      status: response.status,
      text,
      headers: response.headers,
      body: Option.getOrNull(decodeJson(text)),
    }),
  );
