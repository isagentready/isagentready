/**
 * The audit engine of the Worker: each step goes to the audit runner
 * container of the run, through its host Durable Object. The Worker never
 * fetches an audited page itself.
 *
 * The answer of the container is untrusted. It is decoded with the wire
 * schemas of the domain package and checked against the bounds of the
 * crawl. A refused answer counts as a page that stopped the runner.
 */
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import {
  AuditEngine,
  type NextPageInput,
  PageStepWire,
  pageStepRefusal,
  type PrepareInput,
  PreparedWire,
  preparedRefusal,
} from "@isagentready/site-audits/engine";
import { AuditEngineUnavailable, InvalidAuditUrl } from "@isagentready/site-audits/errors";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { RunnerError } from "../scans/errors.ts";

/**
 * One attempt of a run. The attempts of a run share its slot and its
 * container. A later attempt has a higher number.
 */
export interface AuditAttempt {
  readonly runId: string;
  readonly attempt: number;
}

/** One step for the audit runner host. */
export interface AuditStepRequest extends AuditAttempt {
  readonly step:
    | { readonly kind: "prepare"; readonly input: PrepareInput }
    | { readonly kind: "nextPage"; readonly input: NextPageInput };
  /** The hard stop of the step. The host destroys the container after it. */
  readonly deadlineMs: number;
  /** The least time between the starts of two steps of the run. */
  readonly minIntervalMs: number;
}

/** A later attempt of the run uses the container. The host refuses the step of the earlier one. */
export class AttemptReplaced extends Schema.TaggedError<AttemptReplaced>()(
  "@isagentready/api/AttemptReplaced",
  {},
) {}

export type AuditRunnerError = RunnerError | AttemptReplaced;

/** The host of the audit runner of each run. */
export class AuditRunnerGateway extends Context.Service<
  AuditRunnerGateway,
  {
    readonly runStep: (
      request: AuditStepRequest,
    ) => Effect.Effect<AuditRunnerAnswer, AuditRunnerError>;
    /** Ends the container of a run, unless a later attempt uses it. A failure only logs. */
    readonly stop: (run: AuditAttempt) => Effect.Effect<void>;
  }
>()("@isagentready/api/AuditRunnerGateway") {}

/** The limits of one step in the runner. */
export interface StepLimits {
  /**
   * The hard stop of a page step. The scanner needs at most 113 seconds for
   * one page (`maxDurationMillis`), as for a free scan.
   */
  readonly pageDeadlineMs: number;
  /**
   * The hard stop of the first step: robots.txt, the first page with at
   * most five canonical redirects, and up to 8 sitemap documents.
   */
  readonly prepareDeadlineMs: number;
  /** The least time between two page scans of one site. */
  readonly minIntervalMs: number;
}

export const defaultStepLimits: StepLimits = {
  pageDeadlineMs: 150_000,
  prepareDeadlineMs: 180_000,
  minIntervalMs: 1_000,
};

const unavailable = (reason: AuditEngineUnavailable["reason"]) =>
  new AuditEngineUnavailable({ reason });

const fromRunnerError = (error: AuditRunnerError): AuditEngineUnavailable => {
  switch (error._tag) {
    case "@isagentready/api/RunnerNotReady":
      return unavailable("not_ready");
    case "@isagentready/api/AttemptReplaced":
      return unavailable("replaced");
    default:
      return unavailable("page_failed");
  }
};

const refused = (runId: string, reason: string) =>
  Effect.as(
    Effect.logWarning("Audit runner answer refused").pipe(Effect.annotateLogs({ runId, reason })),
    unavailable("page_failed"),
  );

/** The value of a `Done` answer. `Busy` means that the runner is not ready for this run. */
const doneValue = (
  answer: AuditRunnerAnswer,
): Effect.Effect<unknown, AuditEngineUnavailable | InvalidAuditUrl> => {
  switch (answer._tag) {
    case "Done":
      return Effect.succeed(answer.value);
    case "Busy":
      return Effect.fail(unavailable("not_ready"));
    case "InvalidAuditUrl":
      return Effect.fail(new InvalidAuditUrl());
    default: {
      const exhaustive: never = answer;
      return exhaustive;
    }
  }
};

const decodePrepared = Schema.decodeUnknownEffect(PreparedWire);
const decodePageStep = Schema.decodeUnknownEffect(PageStepWire);

/** The engine of one attempt on the runner host of its run. */
export const remoteAuditEngine = (
  { runId, attempt }: AuditAttempt,
  limits: StepLimits,
): Layer.Layer<AuditEngine, never, AuditRunnerGateway> =>
  Layer.effect(
    AuditEngine,
    Effect.map(Effect.service(AuditRunnerGateway), (gateway) =>
      AuditEngine.of({
        prepare: (input) =>
          Effect.gen(function* () {
            const answer = yield* gateway
              .runStep({
                runId,
                attempt,
                step: { kind: "prepare", input },
                deadlineMs: limits.prepareDeadlineMs,
                minIntervalMs: limits.minIntervalMs,
              })
              .pipe(Effect.mapError(fromRunnerError));
            const prepared = yield* decodePrepared(yield* doneValue(answer)).pipe(
              Effect.catchTag("SchemaError", () => Effect.flip(refused(runId, "undecodable"))),
            );
            const refusal = preparedRefusal(input, prepared);
            return refusal === null ? prepared : yield* Effect.flip(refused(runId, refusal));
          }),
        nextPage: (input) =>
          Effect.gen(function* () {
            const answer = yield* gateway
              .runStep({
                runId,
                attempt,
                step: { kind: "nextPage", input },
                deadlineMs: limits.pageDeadlineMs,
                minIntervalMs: limits.minIntervalMs,
              })
              .pipe(Effect.mapError(fromRunnerError));
            const value = yield* doneValue(answer).pipe(
              // Only `prepare` can answer `InvalidAuditUrl`: here it is a broken answer.
              Effect.catchTag("@isagentready/site-audits/InvalidAuditUrl", () =>
                Effect.flip(refused(runId, "unexpected_answer")),
              ),
            );
            const step = yield* decodePageStep(value).pipe(
              Effect.catchTag("SchemaError", () => Effect.flip(refused(runId, "undecodable"))),
            );
            const refusal = pageStepRefusal(input.crawl, step);
            return refusal === null ? step : yield* Effect.flip(refused(runId, refusal));
          }),
      }),
    ),
  );
