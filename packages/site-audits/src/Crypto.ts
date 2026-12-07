/** Web Crypto helpers. Workers, Node and browsers have the same API. */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

const encoder = new TextEncoder();

/** The UTF-8 bytes of a text. */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

/** Lower-case hexadecimal of bytes. */
export const hex = (bytes: Uint8Array): string =>
  Arr.join(
    Arr.map([...bytes], (byte) => (byte < 16 ? "0" : "") + byte.toString(16)),
    "",
  );

/** SHA-256 of bytes. */
export const sha256 = (data: Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(data))),
    (digest) => new Uint8Array(digest),
  );

/** HMAC-SHA256 of bytes with a raw key. */
export const hmacSha256 = (key: Uint8Array, data: Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.promise(() =>
    crypto.subtle.importKey("raw", new Uint8Array(key), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]),
  ).pipe(
    Effect.flatMap((imported) =>
      Effect.promise(() => crypto.subtle.sign("HMAC", imported, new Uint8Array(data))),
    ),
    Effect.map((tag) => new Uint8Array(tag)),
  );

/**
 * Compares the UTF-8 bytes of two texts in a time that depends only on
 * their sizes. Texts of another byte size are never equal, as
 * `Plug.Crypto.secure_compare/2` requires.
 */
export const constantTimeEqual = (left: string, right: string): boolean => {
  const a = utf8(left);
  const b = utf8(right);
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
};

/** Bytes followed by bytes. */
export const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  const result = new Uint8Array(left.length + right.length);
  result.set(left, 0);
  result.set(right, left.length);
  return result;
};
