/**
 * The tool runs of the API Worker. Port of the event handlers of
 * `RobotsTesterLive`, `LlmsTxtGeneratorLive` and `StructuredDataValidatorLive`.
 *
 * A paste run makes no outbound request, so it runs here, in the Worker,
 * with the checked paste entry point and the quota on the counters.
 *
 * A fetch run sends requests to a URL that an anonymous visitor names. The
 * Worker checks the target and spends the quota unit, in this order, as the
 * LiveView did: an invalid target costs nothing. Then the tool runner
 * container runs the checked entry point on the pinned transport. When no
 * runner is ready in time, the run did not start, and the unit comes back.
 */
import { ToolRateLimited } from "@isagentready/tools/errors";
import {
  spendToolQuota,
  type ToolAction,
  type ToolCaller,
  type ToolQuota,
} from "@isagentready/tools/quota";
import { testPastedRobots } from "@isagentready/tools/robots-tester";
import { validatePastedInput } from "@isagentready/tools/structured-data-validator";
import { parseTarget } from "@isagentready/tools/target";
import {
  toolFailure,
  type LlmsReply,
  type RobotsFetchPayload,
  type RobotsPastePayload,
  type RobotsReply,
  type StructuredDataFetchPayload,
  type StructuredDataPastePayload,
  type StructuredDataReply,
  type ToolError,
  type ToolFailure,
  type ToolRunOutcome,
  type ToolRunRequest,
  type LlmsDraftPayload,
} from "@isagentready/tools/wire";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { causeKind, type ScanQuota } from "../scans/quota.ts";
import { defectLogFields } from "../http/frame/defect.ts";
import { ApiRateLimit } from "../http/handlers/scanHandlers.ts";
import type { ToolRunnerError } from "./errors.ts";
import { ToolRunLeases } from "./lease.ts";
import { refundToolUnits, toolQuotaOnCounters, ToolQuotaUnavailable } from "./quota.ts";

/** The tool runner host in front of the container. The Worker binds it to the Durable Object. */
export class ToolRunnerGateway extends Context.Service<
  ToolRunnerGateway,
  {
    /** Runs a tool. After an outcome, the host frees the lease when the container is gone. */
    readonly run: (
      request: ToolRunRequest,
      leaseId: string,
    ) => Effect.Effect<ToolRunOutcome, ToolRunnerError>;
  }
>()("@isagentready/api/ToolRunnerGateway") {}

type Failed = { readonly _tag: "Failed"; readonly failure: ToolFailure };

const failed = (failure: ToolFailure): Failed => ({ _tag: "Failed", failure });

type Services = ScanQuota | SecureRandom.SecureRandom;

/** The services of a fetch run. */
type FetchServices = Services | ToolRunnerGateway | ToolRunLeases | ApiRateLimit;

/**
 * The seconds of a refusal of the burst limit: 20 fetches a minute per
 * address, on the Rate Limiting binding of the API. It applies after the
 * target check, so invalid input and pastes never meet it, as in Phoenix,
 * which had no burst limit for the tools.
 */
const BURST_RETRY_SECONDS = 60;

const newRequestId: Effect.Effect<string, never, SecureRandom.SecureRandom> = Effect.flatMap(
  SecureRandom.SecureRandom,
  (random) => random.uuidV4(),
);

const isToolQuotaUnavailable = Schema.is(ToolQuotaUnavailable);

/** Extracts a `ToolQuotaUnavailable` defect from a non-interrupt cause. */
const quotaDefect = (cause: Cause.Cause<unknown>): ToolQuotaUnavailable | undefined => {
  if (Cause.hasInterruptsOnly(cause)) {
    return undefined;
  }
  const error = Cause.squash(cause);
  return isToolQuotaUnavailable(error) ? error : undefined;
};

/** Maps a `ToolQuotaUnavailable` defect to `ToolsBusy` and logs only the safe reason. */
const quotaOrBusy = <A, R>(
  effect: Effect.Effect<A, never, R>,
): Effect.Effect<A | Failed, never, R> =>
  effect.pipe(
    Effect.catchCauseIf(
      (cause) => quotaDefect(cause) !== undefined,
      (cause) => {
        const defect = quotaDefect(cause);
        return Effect.as(
          Effect.logWarning("Tools quota failed").pipe(
            Effect.annotateLogs({ reason: defect ? defect.reason : "unknown" }),
          ),
          failed({ _tag: "ToolsBusy" }),
        );
      },
    ),
  );

/** Gives back the units of a run that did not start. A failed refund keeps the answer. */
const refundOrLog = (
  action: ToolAction,
  caller: ToolCaller,
  requestId: string,
): Effect.Effect<void, never, ScanQuota> =>
  refundToolUnits(action, caller, requestId).pipe(
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.logWarning("Tools quota refund failed").pipe(
          Effect.annotateLogs({ reason: causeKind(cause) }),
        ),
    ),
  );

/** Spends one unit of `action` on the counters. */
const spend = (
  action: ToolAction,
  caller: ToolCaller,
  requestId: string,
): Effect.Effect<void, ToolRateLimited, ScanQuota> =>
  spendToolQuota(action, caller).pipe(Effect.provide(toolQuotaOnCounters(requestId)));

/**
 * The answer to a failure of the runner host. A run that did not start gives
 * its unit back; after the deadline the unit stays spent, because the site
 * may have received requests.
 */
const runnerFailure = (
  error: ToolRunnerError,
  caller: ToolCaller,
  requestId: string,
): Effect.Effect<Failed, never, ScanQuota> => {
  switch (error._tag) {
    case "@isagentready/api/ToolRunnerUnavailable":
      return Effect.as(refundOrLog("fetch", caller, requestId), failed({ _tag: "ToolsBusy" }));
    case "@isagentready/api/ToolRunDeadlineExceeded":
      return Effect.succeed(failed({ _tag: "ToolTimeout" }));
    case "@isagentready/api/ToolRunnerCrashed":
      return Effect.as(
        Effect.logWarning("Tool run crashed").pipe(Effect.annotateLogs(defectLogFields(error))),
        failed({ _tag: "RunFailed" }),
      );
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
};

/** The wait for the container of the last run: 24 tries, so about 6 seconds. */
const ENDING_TRIES = 24;
const ENDING_RETRY = "250 millis";

/** Takes the lease of the address. It waits only for a run that has its answer already. */
const takeLease = (
  leases: ToolRunLeases["Service"],
  address: string,
  leaseId: string,
  tries: number = ENDING_TRIES,
): Effect.Effect<boolean> =>
  Effect.flatMap(leases.acquire(address, leaseId), (answer) =>
    answer === "ending" && tries > 0
      ? Effect.andThen(
          Effect.sleep(ENDING_RETRY),
          Effect.suspend(() => takeLease(leases, address, leaseId, tries - 1)),
        )
      : Effect.succeed(answer === "taken"),
  );

/** A lease call that fails must not replace the answer of the run. The lease then ends later. */
const leaseCall = (call: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.catchCause(call, () => Effect.logWarning("Tool run lease call failed"));

/**
 * One fetch run: target check, quota, then the container. `complete` picks
 * the result of the expected kind from the outcome.
 */
const fetchRun = <A>(
  caller: ToolCaller,
  url: string,
  request: ToolRunRequest,
  complete: (outcome: ToolRunOutcome) => A | undefined,
): Effect.Effect<
  { readonly _tag: "Completed"; readonly result: A } | Failed,
  never,
  FetchServices
> =>
  Effect.gen(function* () {
    const target = yield* Effect.result(parseTarget(url));
    if (target._tag === "Failure") {
      return failed(toolFailure(target.failure));
    }
    const limiter = yield* ApiRateLimit;
    if (!(yield* limiter.allow(`tools:${caller.clientIp}`))) {
      return failed({ _tag: "ToolRateLimited", retryAfterSeconds: BURST_RETRY_SECONDS });
    }
    const requestId = yield* newRequestId;
    const leases = yield* ToolRunLeases;
    if (!(yield* takeLease(leases, caller.clientIp, requestId))) {
      return failed({ _tag: "ToolsBusy" });
    }
    // After an outcome, the host of the container owns the lease and frees it.
    let hostOwnsLease = false;
    const handOver = Effect.suspend(() => {
      hostOwnsLease = true;
      return leaseCall(leases.end(caller.clientIp, requestId));
    });
    return yield* leasedRun(caller, requestId, request, handOver, complete).pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          hostOwnsLease ? Effect.void : leaseCall(leases.release(caller.clientIp, requestId)),
        ),
      ),
    );
  });

/** The quota and the run of a fetch, while its address holds the lease. */
const leasedRun = <A>(
  caller: ToolCaller,
  requestId: string,
  request: ToolRunRequest,
  handOver: Effect.Effect<void>,
  complete: (outcome: ToolRunOutcome) => A | undefined,
): Effect.Effect<
  { readonly _tag: "Completed"; readonly result: A } | Failed,
  never,
  ScanQuota | ToolRunnerGateway
> =>
  Effect.gen(function* () {
    const quotaFailure = yield* quotaOrBusy(
      Effect.result(spend("fetch", caller, requestId)).pipe(
        Effect.map((spent) =>
          spent._tag === "Failure" ? failed(toolFailure(spent.failure)) : undefined,
        ),
      ),
    );
    if (quotaFailure !== undefined) {
      return quotaFailure;
    }
    const gateway = yield* ToolRunnerGateway;
    const outcome = yield* Effect.result(gateway.run(request, requestId));
    if (outcome._tag === "Failure") {
      return yield* runnerFailure(outcome.failure, caller, requestId);
    }
    // The container still sends its counts. The address keeps its lease until the container is gone.
    yield* handOver;
    const value = outcome.success;
    if (value._tag === "Failed") {
      return failed(value.failure);
    }
    if (value._tag === "Busy") {
      // A fresh instance per run never answers Busy. If it does, the run did not start.
      yield* refundOrLog("fetch", caller, requestId);
      return failed({ _tag: "ToolsBusy" });
    }
    const result = complete(value);
    if (result === undefined) {
      return yield* Effect.die(new Error(`The tool runner answered ${value._tag}`));
    }
    yield* Effect.logInfo("Tool run").pipe(
      Effect.annotateLogs({ tool: request._tag, ...value.stats }),
    );
    return { _tag: "Completed" as const, result };
  });

/** `RobotsTesterLive` `fetch`. */
export const robotsFetch = (
  caller: ToolCaller,
  payload: RobotsFetchPayload,
): Effect.Effect<RobotsReply, never, FetchServices> =>
  fetchRun(
    caller,
    payload.url,
    { _tag: "RobotsFetch", caller, url: payload.url, path: payload.path },
    (outcome) => (outcome._tag === "Robots" ? outcome.result : undefined),
  );

/** `LlmsTxtGeneratorLive` `fetch`. */
export const llmsDraft = (
  caller: ToolCaller,
  payload: LlmsDraftPayload,
): Effect.Effect<LlmsReply, never, FetchServices> =>
  fetchRun(
    caller,
    payload.url,
    { _tag: "LlmsDraft", caller, url: payload.url, pagesLabel: payload.pagesLabel },
    (outcome) => (outcome._tag === "Llms" ? outcome.result : undefined),
  );

/** `StructuredDataValidatorLive` `fetch`. */
export const structuredDataFetch = (
  caller: ToolCaller,
  payload: StructuredDataFetchPayload,
): Effect.Effect<StructuredDataReply, never, FetchServices> =>
  fetchRun(
    caller,
    payload.url,
    { _tag: "StructuredDataFetch", caller, url: payload.url },
    (outcome) => (outcome._tag === "StructuredData" ? outcome.result : undefined),
  );

/** A paste run in the Worker, with the paste quota on the counters. */
export const pasteRun = <A>(
  run: Effect.Effect<A, ToolError, ToolQuota>,
): Effect.Effect<{ readonly _tag: "Completed"; readonly result: A } | Failed, never, Services> =>
  Effect.flatMap(newRequestId, (requestId) =>
    run.pipe(
      Effect.provide(toolQuotaOnCounters(requestId)),
      Effect.map((result) => ({ _tag: "Completed" as const, result })),
      Effect.catch((error) => Effect.succeed(failed(toolFailure(error)))),
      quotaOrBusy,
    ),
  );

/** `RobotsTesterLive` `paste`: in the Worker, with the paste quota. */
export const robotsPaste = (
  caller: ToolCaller,
  payload: RobotsPastePayload,
): Effect.Effect<RobotsReply, never, Services> =>
  pasteRun(testPastedRobots({ caller, body: payload.body, path: payload.path }));

/** `StructuredDataValidatorLive` `paste`: in the Worker, with the paste quota. */
export const structuredDataPaste = (
  caller: ToolCaller,
  payload: StructuredDataPastePayload,
): Effect.Effect<StructuredDataReply, never, Services> =>
  pasteRun(validatePastedInput({ caller, body: payload.body }));
