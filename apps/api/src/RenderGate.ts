import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  acquire,
  emptyGate,
  type GateDecision,
  type GatePolicy,
  GateState,
  release,
} from "./rendering/gate.ts";

/**
 * One render gate. The object name is the gate: `reports` for the PDF
 * sessions, `og-daily` for the OG renders of a day, `og:<scan id>` for the
 * lock of one OG render. The object runs one call at a time, so two calls
 * cannot both take the last slot.
 */
export class RenderGate extends Cloudflare.DurableObject<
  RenderGate,
  {
    acquire: (request: {
      readonly holder: string;
      readonly policy: GatePolicy;
    }) => Effect.Effect<GateDecision, never, RuntimeContext>;
    release: (holder: string) => Effect.Effect<void, never, RuntimeContext>;
  }
>()("RenderGate") {}

const KEY = "gate";

const decodeState = Schema.decodeUnknownOption(GateState);

export const RenderGateLive = RenderGate.make(
  Effect.map(Cloudflare.DurableObjectState, (state) =>
    Effect.sync(() => {
      const read = Effect.map(state.storage.get(KEY), (value) =>
        Option.getOrElse(decodeState(value), () => emptyGate),
      );
      return {
        acquire: (request: { readonly holder: string; readonly policy: GatePolicy }) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const result = acquire(yield* read, request.holder, now, request.policy);
            yield* state.storage.put(KEY, result.state);
            return result.decision;
          }),
        release: (holder: string) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            yield* state.storage.put(KEY, release(yield* read, holder, now));
          }),
      };
    }),
  ),
);
