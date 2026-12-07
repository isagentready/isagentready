/**
 * Port of `Isagentready.Scanning.Nondeterminism`: the random values and the
 * clock readings that a scan uses.
 *
 * Each call has a label that names its call site. The default source uses
 * `crypto.getRandomValues` and the monotonic clock of Effect, so a test with
 * `TestClock` controls the time. A recorder or a replay provides its own
 * source, so that each probe gets its recorded value:
 *
 * ```ts
 * effect.pipe(Effect.provideService(Nondeterminism, replaySource));
 * ```
 *
 * The service is a reference with a default value. A checker therefore does
 * not add it to its requirements.
 */
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

export interface NondeterminismShape {
  /** `random_token/2`: `bytes` random bytes as unpadded URL-safe Base64. */
  readonly randomToken: (label: string, bytes: number) => Effect.Effect<string>;
  /** `monotonic_ms/1`: a monotonic time in milliseconds. */
  readonly monotonicMillis: (label: string) => Effect.Effect<number>;
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const character = (index: number): string => alphabet[index & 63] ?? "";

/** `Base.url_encode64(bytes, padding: false)`. */
export const base64UrlUnpadded = (bytes: Uint8Array): string => {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    output += character(first >> 2);
    output += character(((first & 3) << 4) | ((second ?? 0) >> 4));
    if (second !== undefined) {
      output += character(((second & 15) << 2) | ((third ?? 0) >> 6));
    }
    if (third !== undefined) {
      output += character(third);
    }
  }
  return output;
};

/** The default source: strong random bytes and the monotonic clock. */
export const defaultNondeterminism: NondeterminismShape = {
  randomToken: (_label, bytes) =>
    Effect.sync(() => base64UrlUnpadded(crypto.getRandomValues(new Uint8Array(bytes)))),
  monotonicMillis: () =>
    Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos / 1_000_000n)),
};

export const Nondeterminism = Context.Reference<NondeterminismShape>(
  "@isagentready/scanner/Nondeterminism",
  { defaultValue: () => defaultNondeterminism },
);

/** Reads a random token from the current source. */
export const randomToken = (label: string, bytes: number): Effect.Effect<string> =>
  Effect.flatMap(Effect.service(Nondeterminism), (source) => source.randomToken(label, bytes));

/** Reads the monotonic time from the current source. */
export const monotonicMillis = (label: string): Effect.Effect<number> =>
  Effect.flatMap(Effect.service(Nondeterminism), (source) => source.monotonicMillis(label));
