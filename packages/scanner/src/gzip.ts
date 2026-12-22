/** The bounded gzip reader for a file that a site serves as `.gz`. */
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export type Unpacked =
  | { readonly kind: "ok"; readonly body: Uint8Array }
  | { readonly kind: "too_large" }
  | { readonly kind: "invalid" };

type Refusal = Exclude<Unpacked, { readonly kind: "ok" }>;

const invalid: Refusal = { kind: "invalid" };
const tooLarge: Refusal = { kind: "too_large" };

/** RFC 1952: the two identification bytes and the deflate method. */
export const isGzip = (body: Uint8Array): boolean =>
  body[0] === 0x1f && body[1] === 0x8b && body[2] === 0x08;

const joined = (chunks: ReadonlyArray<Uint8Array>, size: number): Uint8Array => {
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
};

/** The content of a gzip file. The reader stops at the first chunk past `maxBytes`. */
export const unpackGzip = (body: Uint8Array, maxBytes: number): Effect.Effect<Unpacked> =>
  Effect.suspend(() => {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    return Stream.fromReadableStream({
      evaluate: () =>
        new Blob([Uint8Array.from(body)]).stream().pipeThrough(new DecompressionStream("gzip")),
      onError: () => invalid,
    }).pipe(
      Stream.runForEach((chunk) => {
        size += chunk.length;
        chunks.push(chunk);
        return size > maxBytes ? Effect.fail(tooLarge) : Effect.void;
      }),
      Effect.match({
        onFailure: (refusal): Unpacked => refusal,
        onSuccess: (): Unpacked => ({ kind: "ok", body: joined(chunks, size) }),
      }),
    );
  });
