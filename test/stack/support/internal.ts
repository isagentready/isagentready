/**
 * The header of a direct call to an internal endpoint of the API Worker.
 * The web Worker sends the shared secret `INTERNAL_API_SECRET`; a test that
 * calls the API URL directly sends the secret of the lane (`lane.ts`).
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

export const internalHeaders: Effect.Effect<Readonly<Record<string, string>>> = Effect.map(
  Config.String("INTERNAL_API_SECRET").pipe(Effect.orDie),
  (secret) => ({ "x-internal-secret": secret }),
);
