import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type Admission,
  type AdmissionPolicy,
  AdmissionState,
  admit,
  emptyAdmissionState,
  holdsPlace,
  queuePlace,
  release,
} from "./scans/admission.ts";
import type { ScanKind } from "./scans/kind.ts";

const STATE_KEY = "state";

/** The name of the one object that holds the scanner queue. */
export const SCAN_ADMISSION_QUEUE_NAME = "scanner";

/**
 * The scanner queue: the slots of the running scans and the scans that wait.
 * One object (`SCAN_ADMISSION_QUEUE_NAME`) holds it for the whole service and
 * runs one call at a time. `scans/admission.ts` holds the rules.
 */
export class ScanAdmissionQueue extends Cloudflare.DurableObject<
  ScanAdmissionQueue,
  {
    acquire: (request: {
      readonly scanId: string;
      readonly attempt?: number;
      readonly policy: AdmissionPolicy;
      readonly resume: boolean;
      /** Default: `site`. */
      readonly kind?: ScanKind;
    }) => Effect.Effect<Admission, never, RuntimeContext>;
    release: (scanId: string, attempt?: number) => Effect.Effect<void, never, RuntimeContext>;
    holds: (request: {
      readonly scanId: string;
      readonly staleMs: number;
    }) => Effect.Effect<boolean, never, RuntimeContext>;
    place: (request: {
      readonly scanId: string;
      readonly staleMs: number;
    }) => Effect.Effect<number | null, never, RuntimeContext>;
  }
>()("ScanAdmissionQueue") {}

const decodeState = Schema.decodeUnknownEffect(AdmissionState);

export const ScanAdmissionQueueLive = ScanAdmissionQueue.make(
  Effect.map(Cloudflare.DurableObjectState, (state) =>
    Effect.sync(() => {
      // A value that does not decode is an empty queue: the slots then expire.
      const read = Effect.flatMap(state.storage.get(STATE_KEY), (value) =>
        value === undefined
          ? Effect.succeed(emptyAdmissionState)
          : decodeState(value).pipe(Effect.orElseSucceed(() => emptyAdmissionState)),
      );
      const write = (next: AdmissionState) => state.storage.put(STATE_KEY, next);
      return {
        acquire: (request: {
          readonly scanId: string;
          readonly attempt?: number;
          readonly policy: AdmissionPolicy;
          readonly resume: boolean;
          readonly kind?: ScanKind;
        }) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const result = admit(yield* read, { ...request, now });
            yield* write(result.state);
            return result.admission;
          }),
        release: (scanId: string, attempt?: number) =>
          Effect.flatMap(read, (current) => write(release(current, scanId, attempt))),
        holds: (request: { readonly scanId: string; readonly staleMs: number }) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            return holdsPlace(yield* read, { ...request, now });
          }),
        place: (request: { readonly scanId: string; readonly staleMs: number }) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            return queuePlace(yield* read, { ...request, now });
          }),
      };
    }),
  ),
);
