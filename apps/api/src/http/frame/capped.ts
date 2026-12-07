/**
 * Reads a byte stream up to a limit. The read stops at the first chunk that
 * passes the limit, so a large body never sits in memory.
 */
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export const collectCapped = <E, F>(
  stream: Stream.Stream<Uint8Array, E>,
  limit: number,
  tooLarge: () => F,
): Effect.Effect<Uint8Array, E | F> =>
  stream.pipe(
    Stream.runFoldEffect(
      () => ({ chunks: new Array<Uint8Array>(), size: 0 }),
      (state, chunk) => {
        state.size += chunk.length;
        state.chunks.push(chunk);
        return state.size > limit ? Effect.fail(tooLarge()) : Effect.succeed(state);
      },
    ),
    Effect.map((state) => {
      const out = new Uint8Array(state.size);
      let offset = 0;
      for (const chunk of state.chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    }),
  );
