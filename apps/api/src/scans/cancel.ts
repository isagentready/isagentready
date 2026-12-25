/**
 * Cancel a scan. Port of `Scanning.cancel_scan/1`, with an owner check that
 * the Elixir application did not need: a LiveView process knew its own scan.
 *
 * The request that creates a scan gets a random cancel token. The progress
 * Durable Object of the scan keeps the SHA-256 of the token, never the token.
 * Only a request with the token can cancel the scan.
 */
import { PageScanning } from "@isagentready/db/PageScanning";
import { Scanning } from "@isagentready/db/Scanning";
import type { DatabaseError, LimitExceeded, QueryError } from "@isagentready/db/Errors";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { causeLogFields } from "../http/frame/defect.ts";
import { PageScansEnabled } from "./kind.ts";
import { ProgressSink } from "./pipeline.ts";

/** The cancel tokens and the runner of each scan. */
export class ScanControl extends Context.Service<
  ScanControl,
  {
    /** Keeps the token hash of a new scan. A second hash for one scan is ignored. */
    readonly registerCancelToken: (scanId: string, tokenHash: string) => Effect.Effect<void>;
    readonly isCancelToken: (scanId: string, tokenHash: string) => Effect.Effect<boolean>;
    /** Stops the container of the scan, and the workflow at its next wait. */
    readonly stop: (scanId: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/ScanControl") {}

class CancelNotAuthorized extends Schema.TaggedError<CancelNotAuthorized>()(
  "@isagentready/api/CancelNotAuthorized",
  {},
) {}

/** `{:error, :not_cancelable}`: the scan is not pending or running. */
class ScanNotCancelable extends Schema.TaggedError<ScanNotCancelable>()(
  "@isagentready/api/ScanNotCancelable",
  {},
) {}

/** The hex SHA-256 of a token. */
const tokenHash = (token: string): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((digest) => Hex.encode(new Uint8Array(digest))),
  );

/**
 * The registration of a token normally takes milliseconds. The calls that
 * failed in production took about 12 seconds; a slow call that succeeds in
 * less than 30 seconds keeps its token.
 */
const REGISTER_TIMEOUT = "30 seconds";

/**
 * A new token for a created scan. 32 random bytes, hex. The scan exists
 * before this call, so a registration that fails or does
 * not answer gives no token, not a failed request (#337).
 */
export const issueCancelToken = (
  scanId: string,
): Effect.Effect<Option.Option<string>, never, ScanControl | SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const token = Hex.encode(yield* random.randomBytes(32));
    const control = yield* ScanControl;
    const registered = yield* control.registerCancelToken(scanId, yield* tokenHash(token)).pipe(
      Effect.as(true),
      Effect.timeoutOrElse({ duration: REGISTER_TIMEOUT, orElse: () => Effect.succeed(false) }),
      Effect.catchCause(() => Effect.succeed(false)),
    );
    if (!registered) {
      yield* Effect.logWarning("Cancel token not registered; the scan has no cancel token").pipe(
        Effect.annotateLogs({ scanId }),
      );
      return Option.none();
    }
    return Option.some(token);
  });

/**
 * Cancels the site scan with this id, or else the page scan. `false`: neither
 * is pending or running.
 */
const cancelRow = (scanId: string): Effect.Effect<boolean, QueryError, Scanning | PageScanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    if (Option.isSome(yield* scanning.cancelScan(scanId))) {
      return true;
    }
    if (!(yield* PageScansEnabled)) {
      return false;
    }
    const pageScanning = yield* PageScanning;
    return Option.isSome(yield* pageScanning.cancelScan(scanId));
  });

/** Cancels the scan when the token belongs to it. Cancel wins against start and completion. */
export const cancelScan = (
  scanId: string,
  token: string,
): Effect.Effect<
  void,
  CancelNotAuthorized | ScanNotCancelable | DatabaseError | LimitExceeded,
  Scanning | PageScanning | ScanControl | ProgressSink
> =>
  Effect.gen(function* () {
    const control = yield* ScanControl;
    if (token === "" || !(yield* control.isCancelToken(scanId, yield* tokenHash(token)))) {
      return yield* new CancelNotAuthorized();
    }
    if (!(yield* cancelRow(scanId))) {
      return yield* new ScanNotCancelable();
    }
    const progress = yield* ProgressSink;
    yield* progress.publish(scanId, { _tag: "Canceled" });
    yield* stopQuietly(control, scanId);
  });

/**
 * Runs each stop of a scan, one after the other. A stop that fails or dies
 * only logs, so it never skips the stops after it.
 */
export const stopEach = <E, R>(
  scanId: string,
  stops: ReadonlyArray<Effect.Effect<void, E, R>>,
): Effect.Effect<void, never, R> =>
  Effect.forEach(
    stops,
    (stop) =>
      stop.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Scan stop part failed").pipe(
            Effect.annotateLogs({ scanId, ...causeLogFields(cause) }),
          ),
        ),
      ),
    { discard: true },
  );

/**
 * Stops the container and the workflow of a scan. The D1 state already
 * decides the scan, so a stop that fails only logs.
 */
export const stopQuietly = (control: ScanControl["Service"], scanId: string): Effect.Effect<void> =>
  control
    .stop(scanId)
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Scan stop failed").pipe(
          Effect.annotateLogs({ scanId, ...causeLogFields(cause) }),
        ),
      ),
    );
