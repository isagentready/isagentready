/**
 * The audit program of the container: one step in, one answer out. The
 * container runs one step at a time. A second request while a step runs
 * gets `Busy` at once.
 *
 * The container cannot stop a page scan from inside: JavaScript cannot
 * interrupt synchronous code, and an audited page is hostile input. The
 * host Durable Object enforces the deadline of each step and replaces the
 * container when a step runs too long.
 *
 * The answer of a step does not wait for the hook after the step (`work/gate.ts`). The next step and
 * `finish` wait for it.
 */
import { AuditEngine, localAuditEngine } from "@isagentready/site-audits/engine";
import type { Fetcher, OutboundTransport } from "@isagentready/scanner/fetcher";
import type { ScanWithScoreOptions } from "@isagentready/scanner/scanner";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { makeWorkGate, type WorkHooks } from "../work/gate.ts";
import type { AuditRunnerAnswer, NextPageRequest, PrepareRequest } from "./protocol.ts";

interface AuditRunnerShape {
  readonly prepare: (request: PrepareRequest) => Effect.Effect<AuditRunnerAnswer>;
  readonly nextPage: (request: NextPageRequest) => Effect.Effect<AuditRunnerAnswer>;
  /** Waits for the end of the hook after the last step. */
  readonly finish: Effect.Effect<void>;
}

const busy: AuditRunnerAnswer = { _tag: "Busy" };

type AuditRunnerOptions = Omit<ScanWithScoreOptions, "methodologyVersion"> & WorkHooks;

/** Builds the audit program on the fetcher and the scanner transport of the pinned transport. */
export const makeAuditRunner = (
  options: AuditRunnerOptions = {},
): Effect.Effect<AuditRunnerShape, never, Fetcher | OutboundTransport> =>
  Effect.gen(function* () {
    const { onWorkStart, onWorkError, onWorkFinish, ...scanOptions } = options;
    const engine = yield* Effect.provide(
      Effect.service(AuditEngine),
      localAuditEngine(scanOptions),
    );
    const gate = yield* makeWorkGate({ onWorkStart, onWorkError, onWorkFinish });
    const exclusive = (step: Effect.Effect<AuditRunnerAnswer>): Effect.Effect<AuditRunnerAnswer> =>
      Effect.map(
        gate.run(step),
        Option.getOrElse(() => busy),
      );
    const done = (value: unknown): AuditRunnerAnswer => ({ _tag: "Done", value });
    return {
      finish: gate.settled,
      prepare: (request) =>
        exclusive(
          engine.prepare(request).pipe(
            Effect.map(done),
            Effect.catchTags({
              "@isagentready/site-audits/InvalidAuditUrl": () =>
                Effect.succeed<AuditRunnerAnswer>({ _tag: "InvalidAuditUrl" }),
              // The local engine has no runner to lose: this error does not happen here.
              "@isagentready/site-audits/AuditEngineUnavailable": () => Effect.succeed(busy),
            }),
          ),
        ),
      nextPage: (request) =>
        exclusive(
          engine.nextPage(request).pipe(
            Effect.map(done),
            Effect.catchTag("@isagentready/site-audits/AuditEngineUnavailable", () =>
              Effect.succeed(busy),
            ),
          ),
        ),
    };
  });
