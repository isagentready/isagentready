/**
 * Test doubles of the scan pipeline services. The data layer runs on the
 * SQLite test database of `packages/db`, with the D1 limits and the real
 * migrations. The quota double runs each bucket one call at a time, as one
 * Durable Object does.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { Discoverability } from "@isagentready/db/Discoverability";
import { Leads } from "@isagentready/db/Leads";
import { LeadLinks } from "@isagentready/leads/Links";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { Outcomes } from "@isagentready/db/Outcomes";
import { PageScanning } from "@isagentready/db/PageScanning";
import { Rankings } from "@isagentready/db/Rankings";
import { PageScanDocumentStore, ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { ProgressUpdate } from "@isagentready/scan-progress/messages";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import type { SqlBatch } from "@isagentready/db/Sql";
import { withDatabase } from "../../../../packages/db/test/support/layers.ts";
import {
  type AdmissionState,
  admit,
  emptyAdmissionState,
  release,
  ScanAdmission,
} from "../../src/scans/admission.ts";
import {
  ReportDeliveryFailed,
  ReportMailer,
  type ReportRequestMail,
} from "../../src/scanPage/services.ts";
import { LeadActions, leadActions } from "../../src/reportMail/actions.ts";
import { ScanControl } from "../../src/scans/cancel.ts";
import {
  ScanCreationFailed,
  ScanWorkflows,
  type WorkflowControl,
} from "../../src/scans/initiation.ts";
import { PageScanWorkflows } from "../../src/scans/pageInitiation.ts";
import { ProgressSink } from "../../src/scans/pipeline.ts";
import {
  type AtomicCounterStore,
  consume,
  type CounterStore,
  refund,
  ScanQuota,
} from "../../src/scans/quota.ts";
import { acquireLease, endLease, releaseLease, ToolRunLeases } from "../../src/tools/lease.ts";
import { ToolRunnerGateway } from "../../src/tools/run.ts";

export interface Recorder {
  readonly updates: Ref.Ref<
    ReadonlyArray<{ readonly scanId: string; readonly update: ProgressUpdate }>
  >;
  readonly started: Ref.Ref<ReadonlyArray<string>>;
  /** The page scans whose workflow started. */
  readonly startedPages: Ref.Ref<ReadonlyArray<string>>;
  readonly live: Ref.Ref<ReadonlySet<string>>;
  readonly stopped: Ref.Ref<ReadonlyArray<string>>;
  readonly tokens: Map<string, string>;
  /** Units taken per bucket key in the current window. */
  readonly counters: Map<string, Map<string, unknown>>;
  /** The slots and the queue of the scanner queue. */
  readonly admission: Ref.Ref<AdmissionState>;
  /** The e-mails of report requests. */
  readonly mails: Ref.Ref<ReadonlyArray<ReportRequestMail>>;
}

export const makeRecorder: Effect.Effect<Recorder> = Effect.gen(function* () {
  return {
    updates: yield* Ref.make<
      ReadonlyArray<{ readonly scanId: string; readonly update: ProgressUpdate }>
    >([]),
    started: yield* Ref.make<ReadonlyArray<string>>([]),
    startedPages: yield* Ref.make<ReadonlyArray<string>>([]),
    live: yield* Ref.make<ReadonlySet<string>>(new Set()),
    stopped: yield* Ref.make<ReadonlyArray<string>>([]),
    tokens: new Map(),
    counters: new Map(),
    admission: yield* Ref.make(emptyAdmissionState),
    mails: yield* Ref.make<ReadonlyArray<ReportRequestMail>>([]),
  };
});

/** One turn of the Node event loop: other fibers run, also under the test clock. */
export const nextTurn: Effect.Effect<void> = Effect.callback<void>((resume) => {
  setImmediate(() => resume(Effect.void));
});

/**
 * A store whose reads and writes wait one turn of the event loop, as a
 * storage call does. Without the lock of the counter, two calls then read
 * the same count.
 */
const plainStore = (entries: Map<string, unknown>): CounterStore => ({
  get: (key) =>
    Effect.andThen(
      nextTurn,
      Effect.sync(() => entries.get(key)),
    ),
  put: (key, value) =>
    Effect.andThen(
      nextTurn,
      Effect.sync(() => {
        entries.set(key, value);
      }),
    ),
  delete: (key) => Effect.sync(() => entries.delete(key)),
  keys: (prefix) =>
    Effect.sync(() => Arr.filter(Arr.fromIterable(entries.keys()), Str.startsWith(prefix))),
});

/** A store with the transactions of a Durable Object: work that fails changes no entry. */
export const atomicStore = (
  entries: Map<string, unknown>,
  store: CounterStore,
): CounterStore & AtomicCounterStore => ({
  ...store,
  atomically: (work) =>
    Effect.suspend(() => {
      const before = [...entries];
      return Effect.onError(work(store), () =>
        Effect.sync(() => {
          entries.clear();
          for (const [key, value] of before) entries.set(key, value);
        }),
      );
    }),
});

export const memoryStore = (entries: Map<string, unknown>): CounterStore & AtomicCounterStore =>
  atomicStore(entries, plainStore(entries));

/** One counter per bucket. Each runs one call at a time. */
export const memoryQuota = (
  recorder: Recorder,
  now: Effect.Effect<number> = Clock.currentTimeMillis,
): Effect.Effect<ScanQuota["Service"]> =>
  Effect.sync(() => {
    const locks = new Map<string, Semaphore.Semaphore>();
    const lock = (key: string) =>
      Effect.gen(function* () {
        const existing = locks.get(key);
        if (existing !== undefined) {
          return existing;
        }
        const created = yield* Semaphore.make(1);
        locks.set(key, created);
        return created;
      });
    const store = (key: string) => {
      const entries = recorder.counters.get(key) ?? new Map<string, unknown>();
      recorder.counters.set(key, entries);
      return memoryStore(entries);
    };
    const giveBack = (bucketKey: string, requestId: string) =>
      Effect.flatMap(lock(bucketKey), (semaphore) =>
        semaphore.withPermits(1)(refund(store(bucketKey), requestId)),
      );
    return ScanQuota.of({
      consume: (bucket, request) =>
        Effect.flatMap(lock(bucket.key), (semaphore) =>
          semaphore.withPermits(1)(
            Effect.flatMap(now, (time) =>
              // A yield between the read and the write would let another call in without the lock.
              consume(store(bucket.key), {
                ...request,
                limit: bucket.limit,
                day: bucket.day,
                now: time,
              }),
            ),
          ),
        ),
      refund: giveBack,
      refundOnce: giveBack,
    });
  });

/**
 * The run leases in memory: one store per address, one call at a time, as the Durable Object.
 */
export const makeMemoryToolRunLeases = Effect.gen(function* () {
  const lock = yield* Semaphore.make(1);
  const stores = new Map<string, Map<string, unknown>>();
  const store = (address: string) => {
    const entries = stores.get(address) ?? new Map<string, unknown>();
    stores.set(address, entries);
    return memoryStore(entries);
  };
  const leases = ToolRunLeases.of({
    acquire: (address, leaseId) =>
      lock.withPermits(1)(
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          acquireLease(store(address), { leaseId, now }),
        ),
      ),
    end: (address, leaseId) =>
      lock.withPermits(1)(
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          endLease(store(address), { leaseId, now }),
        ),
      ),
    release: (address, leaseId) => lock.withPermits(1)(releaseLease(store(address), leaseId)),
  });
  return leases;
});

export const memoryToolRunLeases: Layer.Layer<ToolRunLeases> = Layer.effect(
  ToolRunLeases,
  makeMemoryToolRunLeases,
);

/** The units taken from a bucket. */
export const unitsTaken = (recorder: Recorder, bucketKey: string): number => {
  const entries = recorder.counters.get(bucketKey);
  if (entries === undefined) {
    return 0;
  }
  let total = 0;
  for (const [key, value] of entries) {
    if (Str.startsWith(key, "window:") && typeof value === "number") {
      total += value;
    }
  }
  return total;
};

/** The services that the tests provide. */
export type TestServices =
  | ProgressSink
  | ScanAdmission
  | ScanWorkflows
  | PageScanWorkflows
  | ScanControl
  | ScanQuota
  | ScanDocumentStore
  | PageScanDocumentStore
  | Scanning
  | PageScanning
  | Monitoring
  | MonitoringAccess
  | Outcomes
  | Discoverability
  | McpEvents
  | Rankings
  | Benchmarks
  | Leads
  | ReportMailer
  | LeadActions
  | SqlClient.SqlClient
  | SqlBatch
  | SecureRandom.SecureRandom
  | ToolRunnerGateway
  | ToolRunLeases;

/** Workflows that record their starts. A started workflow is live. */
const workflowDouble = (
  recorder: Recorder,
  started: Ref.Ref<ReadonlyArray<string>>,
  options: { readonly failStart?: boolean },
): WorkflowControl => ({
  isLive: (scanId) => Effect.map(Ref.get(recorder.live), (live) => live.has(scanId)),
  start: (scanId) =>
    options.failStart === true
      ? Effect.fail(new ScanCreationFailed({ reason: "engine down" }))
      : Effect.andThen(
          Ref.update(started, (all) => [...all, scanId]),
          Ref.update(recorder.live, (live) => new Set([...live, scanId])),
        ),
});

export const testServices = (
  recorder: Recorder,
  options: {
    readonly failStart?: boolean;
    /** The failure of each report e-mail. */
    readonly failMail?: ReportDeliveryFailed | undefined;
  } = {},
): Layer.Layer<TestServices> =>
  Layer.mergeAll(
    Layer.succeed(ProgressSink, {
      publish: (scanId, update) =>
        Ref.update(recorder.updates, (all) => [...all, { scanId, update }]),
    }),
    Layer.succeed(ScanWorkflows, workflowDouble(recorder, recorder.started, options)),
    Layer.succeed(PageScanWorkflows, workflowDouble(recorder, recorder.startedPages, options)),
    Layer.succeed(ScanControl, {
      registerCancelToken: (scanId, hash) =>
        Effect.sync(() => {
          if (!recorder.tokens.has(scanId)) {
            recorder.tokens.set(scanId, hash);
          }
        }),
      isCancelToken: (scanId, hash) => Effect.sync(() => recorder.tokens.get(scanId) === hash),
      // As in the Worker, a stop also frees the place of the scan in the scanner queue.
      stop: (scanId) =>
        Effect.andThen(
          Ref.update(recorder.stopped, (all) => [...all, scanId]),
          Ref.update(recorder.admission, (state) => release(state, scanId)),
        ),
    }),
    Layer.succeed(ScanAdmission, {
      acquire: (scanId, policy, resume, kind) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Ref.modify(recorder.admission, (state) => {
            const result = admit(state, { scanId, now, policy, resume, kind });
            return [result.admission, result.state];
          }),
        ),
      release: (scanId) => Ref.update(recorder.admission, (state) => release(state, scanId)),
    }),
    Layer.effect(ScanQuota, memoryQuota(recorder)),
    // The tool runner answers each fetch run with a robots.txt test of the target, with no verdicts.
    Layer.succeed(ToolRunnerGateway, {
      run: (request) =>
        Effect.succeed({
          _tag: "Robots",
          result: { target: null, found: true, path: request.url, verdicts: [] },
          stats: { run_ms: 1, rss_bytes: 1, heap_used_bytes: 1 },
        }),
    }),
    memoryToolRunLeases,
    ScanDocumentStore.memory,
    PageScanDocumentStore.memory,
    Layer.succeed(
      LeadActions,
      leadActions(
        Option.some(
          LeadLinks.layer(
            { keys: [{ id: "fixture", secret: new Uint8Array(32).fill(89) }] },
            Redacted.make("test-only-secret-key-base-0123456789012345678901234567890123456789"),
          ),
        ),
        ({ requestId }) =>
          Ref.update(recorder.started, (all) => [...all, requestId]).pipe(Effect.as(true)),
      ),
    ),
    Layer.succeed(ReportMailer, {
      send: (mail) =>
        options.failMail !== undefined
          ? Effect.fail(options.failMail)
          : Ref.update(recorder.mails, (all) => [...all, mail]),
    }),
  ).pipe(
    Layer.provideMerge(
      withDatabase(
        Layer.mergeAll(
          Scanning.layer,
          PageScanning.layer,
          Monitoring.layer,
          MonitoringAccess.layer,
          Outcomes.layer,
          Discoverability.layer,
          McpEvents.layer,
          Rankings.layer,
          Benchmarks.layer,
          Leads.layer,
        ),
      ),
    ),
  );
