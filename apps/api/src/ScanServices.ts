import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { ScanDocumentError } from "@isagentready/db/Errors";
import {
  DocumentBucket,
  PageScanDocumentStore,
  ScanDocumentStore,
} from "@isagentready/db/ScanDocumentStore";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { Discoverability } from "@isagentready/db/Discoverability";
import { Leads } from "@isagentready/db/Leads";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { Outcomes } from "@isagentready/db/Outcomes";
import { PageScanning } from "@isagentready/db/PageScanning";
import { Rankings } from "@isagentready/db/Rankings";
import { Scanning } from "@isagentready/db/Scanning";
import { type DatabaseServices, SqlBatch } from "@isagentready/db/Sql";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Workflows from "alchemy/Workflows";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { FaviconFetcher, FaviconStore, type StoredFavicon } from "./favicon/faviconCache.ts";
import { fetchFavicon } from "./favicon/faviconFetch.ts";
import { causeLogFields } from "./http/frame/defect.ts";
import { RequestQuota } from "./http/frame/rateLimit.ts";
import { ScanAdmission } from "./scans/admission.ts";
import { ScanControl, stopEach } from "./scans/cancel.ts";
import { ScanWorkflows, type WorkflowControl, workflowStartFailed } from "./scans/initiation.ts";
import type { ScanKind } from "./scans/kind.ts";
import { PageScanWorkflows } from "./scans/pageInitiation.ts";
import { ProgressSink, RunnerGateway, ScanWorkflow } from "./scans/pipeline.ts";
import { ScanQuota } from "./scans/quota.ts";
import { SCAN_ADMISSION_QUEUE_NAME, ScanAdmissionQueue } from "./ScanAdmissionQueue.ts";
import { ScanProgressHub } from "./ScanProgressHub.ts";
import { ScanQuotaCounter } from "./ScanQuotaCounter.ts";
import { ScanRunnerHost } from "./ScanRunnerHost.ts";
import { requireTestLane } from "./config/testLane.ts";

/**
 * The directory of the SQL migrations. Alchemy applies the files in order on
 * each deploy. The replay lane (`test/replay`) gives a copy with one more
 * file that loads its synthetic rows.
 */
const PRODUCT_MIGRATIONS = "./packages/db/migrations";

/**
 * Another directory holds test rows with known tokens. Only a test lane may
 * use it: the lanes set `ALCHEMY_TEST_STAGE`, a real deploy does not.
 */
const migrations = Effect.gen(function* () {
  const directory = yield* Config.String("D1_MIGRATIONS_DIR").pipe(
    Config.withDefault(PRODUCT_MIGRATIONS),
  );
  if (directory !== PRODUCT_MIGRATIONS) {
    yield* requireTestLane("D1_MIGRATIONS_DIR");
  }
  return directory;
}).pipe(Effect.orDie);

/** The D1 database. */
const Database = Cloudflare.D1.Database(
  "Database",
  Effect.map(migrations, (directory) => ({ migrations: directory })),
);

/** The R2 bucket of the scan documents (`scans/<id>.json` and `page-scans/<id>.json`, gzip). */
export const ScanDocuments = Cloudflare.R2.Bucket("ScanDocuments");

/**
 * The bindings of the scan pipeline: D1, R2 and the Durable Objects. The
 * Worker and the workflow resolve them one time, when the Worker starts.
 */
export const bindScanStorage = Effect.gen(function* () {
  const database = yield* Cloudflare.D1.QueryDatabase(Database);
  const bucket = yield* Cloudflare.R2.ReadWriteBucket(ScanDocuments);
  const hubs = yield* ScanProgressHub;
  const hosts = yield* ScanRunnerHost;
  const counters = yield* ScanQuotaCounter;
  const admissions = yield* ScanAdmissionQueue;
  return { database, bucket, hubs, hosts, counters, admissions };
});

export type ScanBindings = Effect.Success<typeof bindScanStorage>;

/** The workflow client. Only the Worker binds it: the workflow does not start itself. */
export const bindScanWorkflow = Workflows.RunWorkflow(ScanWorkflow);

type WorkflowClient = Effect.Success<typeof bindScanWorkflow>;

/**
 * The run of a scan. Effect derives the execution id from the idempotency
 * key of the payload; it is not the scan id itself.
 */
const runOf = (workflow: WorkflowClient, scanId: string) =>
  Effect.map(ScanWorkflow.executionId({ scanId }), (executionId) => workflow.get(executionId));

const storageError = (key: string) => (error: { readonly message: string }) =>
  new ScanDocumentError({ scanId: key, reason: "storage", message: error.message });

/** The services of the data layer on the D1 binding. */
export const databaseLayer = (
  bindings: ScanBindings,
): Layer.Layer<DatabaseServices, never, RuntimeContext> =>
  Layer.mergeAll(SqlBatch.d1, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(SQL.D1Layer(bindings.database)),
  );

/** The R2 options of a write. The content type and encoding are HTTP metadata, the rest is custom. */
const writeOptions = (metadata: Readonly<Record<string, string>>) => ({
  httpMetadata: {
    contentType: metadata["content-type"] ?? "application/json",
    contentEncoding: metadata["content-encoding"] ?? "gzip",
  },
  customMetadata: Record.filter(
    metadata,
    (_value, name) => name !== "content-type" && name !== "content-encoding",
  ),
});

/**
 * The R2 adapter of `DocumentBucket`. `create` writes only when no object
 * has the key (`onlyIf: { etagDoesNotMatch: "*" }`), and `replace` only when
 * the object has the entity tag. When the condition fails, R2 returns `null`.
 */
export const documentBucketLayer = (
  bindings: ScanBindings,
): Layer.Layer<DocumentBucket, never, RuntimeContext> =>
  Layer.effect(
    DocumentBucket,
    Effect.gen(function* () {
      const context = yield* Effect.context<RuntimeContext>();
      return DocumentBucket.of({
        get: (key) =>
          bindings.bucket.get(key).pipe(
            Effect.flatMap((object) =>
              object === null ? Effect.succeedNone : Effect.asSome(object.bytes()),
            ),
            Effect.mapError(storageError(key)),
            Effect.provideContext(context),
          ),
        create: (key, body, metadata) =>
          bindings.bucket
            .put(key, body, {
              onlyIf: { etagDoesNotMatch: "*" },
              ...writeOptions(metadata),
            })
            .pipe(
              Effect.map((object) => object !== null),
              Effect.mapError(storageError(key)),
              Effect.provideContext(context),
            ),
        version: (key) =>
          bindings.bucket.head(key).pipe(
            Effect.map((object) =>
              Option.map(Option.fromNullOr(object), ({ etag, customMetadata }) => ({
                etag,
                metadata: customMetadata ?? {},
              })),
            ),
            Effect.mapError(storageError(key)),
            Effect.provideContext(context),
          ),
        replace: (key, etag, body, metadata) =>
          bindings.bucket
            .put(key, body, { onlyIf: { etagMatches: etag }, ...writeOptions(metadata) })
            .pipe(
              Effect.map((object) => object !== null),
              Effect.mapError(storageError(key)),
              Effect.provideContext(context),
            ),
      });
    }),
  );

/**
 * The favicons in the bucket of the scan documents, under `favicons/`. A
 * miss is a small object whose body is the time in milliseconds until it
 * counts. A storage failure reads as no icon: the proxy then fetches again.
 */
const faviconStoreLayer = (bindings: ScanBindings) =>
  Layer.effect(
    FaviconStore,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const readStored = (key: string) =>
        bindings.bucket.get(key).pipe(
          Effect.flatMap((object) =>
            object === null
              ? Effect.succeedNone
              : Effect.asSome(
                  Effect.map(object.bytes(), (body) => ({
                    body,
                    storedAt: object.uploaded.getTime(),
                  })),
                ),
          ),
          Effect.orElseSucceed(() => Option.none<StoredFavicon>()),
          Effect.provideContext(context),
        );
      const read = (key: string) =>
        Effect.map(
          readStored(key),
          Option.map((stored) => stored.body),
        );
      const write = (key: string, body: Uint8Array, contentType: string) =>
        bindings.bucket.put(key, body, { httpMetadata: { contentType } }).pipe(
          Effect.asVoid,
          Effect.catchCause((cause) =>
            Effect.logWarning("Favicon store failed").pipe(
              Effect.annotateLogs({ ...causeLogFields(cause) }),
            ),
          ),
          Effect.provideContext(context),
        );
      return FaviconStore.of({
        get: (domain) => readStored(`favicons/${domain}`),
        put: (domain, icon) => write(`favicons/${domain}`, icon.body, icon.contentType),
        missUntil: (domain) =>
          Effect.map(read(`favicons/${domain}.miss`), (bytes) =>
            Option.filter(
              Option.map(bytes, (value) => Number(new TextDecoder().decode(value))),
              Number.isFinite,
            ),
          ),
        putMiss: (domain, until) =>
          write(`favicons/${domain}.miss`, new TextEncoder().encode(String(until)), "text/plain"),
      });
    }),
  );

/** Each progress update goes to the Durable Object of its scan. A failure only logs. */
const progressSinkLayer = (bindings: ScanBindings) =>
  Layer.effect(
    ProgressSink,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      ProgressSink.of({
        publish: (scanId, update) =>
          bindings.hubs
            .getByName(scanId)
            .publish(scanId, update)
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Progress publish failed").pipe(
                  Effect.annotateLogs({ scanId, ...causeLogFields(cause) }),
                ),
              ),
              Effect.provideContext(context),
            ),
      }),
    ),
  );

const runnerGatewayLayer = (bindings: ScanBindings) =>
  Layer.effect(
    RunnerGateway,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      RunnerGateway.of({
        run: (request) =>
          bindings.hosts
            .getByName(request.scanId)
            .runScan(request)
            .pipe(Effect.provideContext(context)),
        settle: (scanId) =>
          bindings.hosts.getByName(scanId).settle().pipe(Effect.provideContext(context)),
      }),
    ),
  );

/** The scanner queue in its one Durable Object. */
const scanAdmissionLayer = (bindings: ScanBindings) =>
  Layer.effect(
    ScanAdmission,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const queue = () => bindings.admissions.getByName(SCAN_ADMISSION_QUEUE_NAME);
      return ScanAdmission.of({
        acquire: (scanId, policy, resume, kind) =>
          queue().acquire({ scanId, policy, resume, kind }).pipe(Effect.provideContext(context)),
        release: (scanId) => queue().release(scanId).pipe(Effect.provideContext(context)),
      });
    }),
  );

/** The workflows of one kind of scan. Both kinds use the same workflow and its execution ids. */
const workflowControl = (workflow: WorkflowClient, kind: ScanKind) =>
  Effect.map(Effect.context<RuntimeContext>(), (context): WorkflowControl => ({
    isLive: (scanId) =>
      runOf(workflow, scanId).pipe(
        Effect.flatMap((run) => run.status),
        Effect.map((status) => status._tag === "Running"),
        Effect.orDie,
        Effect.provideContext(context),
      ),
    start: (scanId) =>
      workflow.start(kind === "page" ? { scanId, kind } : { scanId }).pipe(
        Effect.asVoid,
        Effect.catchCause((cause) => workflowStartFailed(scanId, cause)),
        Effect.provideContext(context),
      ),
  }));

const scanWorkflowsLayer = (workflow: WorkflowClient) =>
  Layer.mergeAll(
    Layer.effect(ScanWorkflows, workflowControl(workflow, "site")),
    Layer.effect(PageScanWorkflows, workflowControl(workflow, "page")),
  );

const scanQuotaLayer = (bindings: ScanBindings) =>
  Layer.effect(
    ScanQuota,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      ScanQuota.of({
        consume: (bucket, request) => {
          const counter = bindings.counters.getByName(bucket.key);
          const input = { ...request, limit: bucket.limit };
          const result =
            bucket.day === undefined
              ? counter.consume(input)
              : counter.consumeDay({ ...input, day: bucket.day });
          return result.pipe(Effect.orDie, Effect.provideContext(context));
        },
        refund: (bucketKey, requestId) =>
          bindings.counters
            .getByName(bucketKey)
            .refund(requestId)
            .pipe(Effect.orDie, Effect.provideContext(context)),
        refundOnce: (bucketKey, requestId) =>
          bindings.counters
            .getByName(bucketKey)
            .refundOnce(requestId)
            .pipe(Effect.orDie, Effect.provideContext(context)),
      }),
    ),
  );

const scanControlLayer = (bindings: ScanBindings, workflow: WorkflowClient) =>
  Layer.effect(
    ScanControl,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      ScanControl.of({
        registerCancelToken: (scanId, tokenHash) =>
          bindings.hubs
            .getByName(scanId)
            .registerCancelToken(tokenHash)
            .pipe(Effect.provideContext(context)),
        isCancelToken: (scanId, tokenHash) =>
          bindings.hubs
            .getByName(scanId)
            .isCancelToken(tokenHash)
            .pipe(Effect.provideContext(context)),
        stop: (scanId) =>
          stopEach(scanId, [
            bindings.hosts.getByName(scanId).stop(),
            // A stopped scan gives up its slot or its place in the scanner queue.
            bindings.admissions.getByName(SCAN_ADMISSION_QUEUE_NAME).release(scanId),
            // Only a run that still runs takes an interrupt. An interrupt of a
            // finished run waits about a minute for an instance that is gone.
            Effect.flatMap(runOf(workflow, scanId), (run) =>
              Effect.flatMap(run.status, (status) =>
                status._tag === "Running" ? run.interrupt : Effect.void,
              ),
            ),
          ]).pipe(Effect.provideContext(context)),
      }),
    ),
  );

/** The request buckets of the API (`RateLimiter`) on the quota Durable Objects. */
export const requestQuotaLayer = (
  bindings: ScanBindings,
): Layer.Layer<RequestQuota, never, RuntimeContext> =>
  Layer.effect(
    RequestQuota,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      RequestQuota.of({
        hit: (key, limit) =>
          bindings.counters
            .getByName(key)
            .hit({ limit })
            .pipe(
              // The quota is a guard. When its object fails, the request goes on.
              Effect.catchCause((cause) =>
                Effect.as(
                  Effect.logWarning("Request quota failed").pipe(
                    Effect.annotateLogs({ ...causeLogFields(cause) }),
                  ),
                  { _tag: "Allowed" as const, remaining: limit, resetSeconds: 3600 },
                ),
              ),
              Effect.provideContext(context),
            ),
      }),
    ),
  );

/** The services of the workflow steps: the data layer, the documents, the progress and the runner. */
export const pipelineServicesLayer = (
  bindings: ScanBindings,
): Layer.Layer<
  | Scanning
  | PageScanning
  | ScanDocumentStore
  | PageScanDocumentStore
  | ProgressSink
  | RunnerGateway
  | ScanAdmission
  | SecureRandom.SecureRandom,
  never,
  RuntimeContext
> =>
  Layer.mergeAll(
    Scanning.layer,
    PageScanning.layer,
    Layer.mergeAll(ScanDocumentStore.layer, PageScanDocumentStore.layer).pipe(
      Layer.provide(documentBucketLayer(bindings)),
    ),
    progressSinkLayer(bindings),
    runnerGatewayLayer(bindings),
    scanAdmissionLayer(bindings),
  ).pipe(Layer.provideMerge(databaseLayer(bindings)));

/** The services of an API request and of the cron sweep. */
export const apiServicesLayer = (
  bindings: ScanBindings,
  workflow: WorkflowClient,
): Layer.Layer<
  | Scanning
  | PageScanning
  | ScanDocumentStore
  | PageScanDocumentStore
  | ProgressSink
  | RunnerGateway
  | ScanAdmission
  | SecureRandom.SecureRandom
  | ScanWorkflows
  | PageScanWorkflows
  | ScanQuota
  | ScanControl
  | RequestQuota
  | Monitoring
  | MonitoringAccess
  | Outcomes
  | Discoverability
  | McpEvents
  | Rankings
  | Benchmarks
  | FaviconStore
  | FaviconFetcher
  | Leads,
  never,
  RuntimeContext
> =>
  Layer.mergeAll(
    pipelineServicesLayer(bindings),
    scanWorkflowsLayer(workflow),
    scanQuotaLayer(bindings),
    scanControlLayer(bindings, workflow),
    requestQuotaLayer(bindings),
    faviconStoreLayer(bindings),
    Layer.succeed(FaviconFetcher, { fetch: fetchFavicon }),
    Layer.mergeAll(
      Monitoring.layer,
      MonitoringAccess.layer,
      Outcomes.layer,
      Discoverability.layer,
      McpEvents.layer,
      Rankings.layer,
      Benchmarks.layer,
      Leads.layer,
    ).pipe(Layer.provide(databaseLayer(bindings))),
  );
