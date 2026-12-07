/**
 * The bounded gzip decoder of the transport. A port of `inflate_gzip/2`:
 * `:zlib.inflateInit(z, 31)` and `:zlib.safeInflate/2` until the stream ends.
 *
 * zlib in gzip mode decodes the first member only and ignores the bytes after
 * it. `zlib.gunzipSync` of Node decodes every member, and it fails on a
 * partial second member. This module therefore reads the member header,
 * inflates the raw deflate data, and checks the CRC-32 and the size in the
 * trailer.
 */
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { crc32, inflateRawSync, type ZlibOptions } from "node:zlib";

type GunzipResult =
  | { readonly kind: "ok"; readonly body: Uint8Array }
  | { readonly kind: "tooLarge" }
  | { readonly kind: "invalid" };

const invalid: GunzipResult = { kind: "invalid" };

const RESERVED = 0xe0;
const FHCRC = 0x02;
const FEXTRA = 0x04;
const FNAME = 0x08;
const FCOMMENT = 0x10;

/** The offset after a zero-terminated field at `offset`, or `undefined` when it has no end. */
const afterZero = (bytes: Uint8Array, offset: number): number | undefined => {
  const end = bytes.indexOf(0, offset);
  return end === -1 ? undefined : end + 1;
};

/** The optional fields of a member header, in order: the flag and the offset after the field. */
const fieldSteps: ReadonlyArray<
  readonly [flag: number, after: (bytes: Uint8Array, offset: number) => number | undefined]
> = [
  [
    FEXTRA,
    (bytes, offset) =>
      bytes.length < offset + 2
        ? undefined
        : offset + 2 + (bytes[offset] ?? 0) + (bytes[offset + 1] ?? 0) * 256,
  ],
  [FNAME, afterZero],
  [FCOMMENT, afterZero],
  [FHCRC, (_bytes, offset) => offset + 2],
];

/** The offset after the optional fields that `flags` announce. The fixed part is 10 bytes. */
const optionalFields = (bytes: Uint8Array, flags: number): number | undefined => {
  let offset: number | undefined = 10;
  for (const [flag, after] of fieldSteps) {
    if (offset !== undefined && (flags & flag) !== 0) offset = after(bytes, offset);
  }
  return offset;
};

/** The length of the RFC 1952 member header, or `undefined` when it is invalid or truncated. */
const headerLength = (bytes: Uint8Array): number | undefined => {
  const magic = bytes.length >= 10 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;
  const flags = bytes[3] ?? 0;
  if (!magic || (flags & RESERVED) !== 0) return undefined;
  const offset = optionalFields(bytes, flags);
  return offset !== undefined && offset <= bytes.length ? offset : undefined;
};

const readUint32 = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16)) +
  (bytes[offset + 3] ?? 0) * 0x1000000;

const isTooLarge = (cause: unknown): boolean =>
  cause instanceof RangeError ||
  (cause instanceof Error && "code" in cause && cause.code === "ERR_BUFFER_TOO_LARGE");

interface Inflated {
  readonly output: Uint8Array;
  readonly consumed: number;
}

/** The `{buffer, engine}` result of a sync zlib call with `info: true`. */
const inflatedResult = (result: unknown): Inflated | undefined => {
  if (!Predicate.hasProperty(result, "buffer") || !Predicate.hasProperty(result, "engine"))
    return undefined;
  const { buffer, engine } = result;
  if (!(buffer instanceof Uint8Array) || !Predicate.hasProperty(engine, "bytesWritten"))
    return undefined;
  return typeof engine.bytesWritten === "number"
    ? { output: buffer, consumed: engine.bytesWritten }
    : undefined;
};

/**
 * Inflates the raw deflate data. The output limit is one byte over
 * `maxBytes`, so a larger output fails. With `info: true` Node returns the
 * engine, and `engine.bytesWritten` is the length of the deflate data.
 */
const inflate = (deflated: Uint8Array, maxBytes: number): Effect.Effect<Inflated, GunzipResult> => {
  const options: ZlibOptions & { readonly info: true } = {
    info: true,
    maxOutputLength: Math.max(1, maxBytes + 1),
  };
  return Effect.try({
    try: (): unknown => inflateRawSync(deflated, options),
    catch: (cause): GunzipResult => (isTooLarge(cause) ? { kind: "tooLarge" } : invalid),
  }).pipe(
    Effect.flatMap((result) =>
      Effect.fromNullishOr(inflatedResult(result)).pipe(Effect.mapError(() => invalid)),
    ),
  );
};

/** Decodes the first gzip member of `body` with at most `maxBytes` of output. */
export const gunzipFirstMember = (
  body: Uint8Array,
  maxBytes: number,
): Effect.Effect<GunzipResult> => {
  const start = headerLength(body);
  if (start === undefined) return Effect.succeed(invalid);
  return inflate(body.subarray(start), maxBytes).pipe(
    Effect.map((inflated): GunzipResult => {
      if (inflated.output.length > maxBytes) return { kind: "tooLarge" };
      const trailer = start + inflated.consumed;
      if (body.length < trailer + 8) return invalid;
      const sizeMatches = inflated.output.length % 2 ** 32 === readUint32(body, trailer + 4);
      if (crc32(inflated.output) !== readUint32(body, trailer) || !sizeMatches) return invalid;
      return { kind: "ok", body: inflated.output };
    }),
    Effect.catch((result) => Effect.succeed(result)),
  );
};
