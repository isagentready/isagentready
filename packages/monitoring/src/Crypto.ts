/**
 * Deterministic primitives on Web Crypto: SHA-256, HMAC-SHA-256, AES-256-GCM
 * and a constant-time comparison. Web Crypto exists in Workers, Node and
 * browsers. Random values do not come from here: they come from the
 * `SecureRandom` service that the caller supplies.
 */
import * as Effect from "effect/Effect";

const encoder = new TextEncoder();

/** The UTF-8 bytes of a text. */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

const bytes = (input: Uint8Array | string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(typeof input === "string" ? utf8(input) : input);

/** SHA-256 of the input. */
export const sha256 = (input: Uint8Array | string): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", bytes(input))),
    (digest) => new Uint8Array(digest),
  );

/** HMAC-SHA-256 of `data` under `key`. */
export const hmacSha256 = (key: Uint8Array, data: Uint8Array | string): Effect.Effect<Uint8Array> =>
  Effect.promise(() =>
    crypto.subtle.importKey("raw", bytes(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
  ).pipe(
    Effect.flatMap((imported) =>
      Effect.promise(() => crypto.subtle.sign("HMAC", imported, bytes(data))),
    ),
    Effect.map((tag) => new Uint8Array(tag)),
  );

/**
 * Compares two byte arrays in time that depends only on the length of
 * `expected`. A length mismatch still walks `expected` once.
 */
export const constantTimeEqual = (expected: Uint8Array, candidate: Uint8Array): boolean => {
  let difference = expected.length === candidate.length ? 0 : 1;
  for (const [index, byte] of expected.entries()) {
    difference |= byte ^ (candidate[index] ?? 0);
  }
  return difference === 0;
};

/** Compares two texts by their UTF-8 bytes in constant time. */
export const constantTimeEqualText = (expected: string, candidate: string): boolean =>
  constantTimeEqual(utf8(expected), utf8(candidate));

const aesKey = (key: Uint8Array, usage: "encrypt" | "decrypt"): Effect.Effect<CryptoKey> =>
  Effect.promise(() => crypto.subtle.importKey("raw", bytes(key), "AES-GCM", false, [usage]));

/** AES-256-GCM with a 12-byte nonce and a 16-byte tag. The result is the ciphertext and the tag. */
export const aesGcmEncrypt = (input: {
  readonly key: Uint8Array;
  readonly nonce: Uint8Array;
  readonly plaintext: Uint8Array;
  readonly additionalData: Uint8Array;
}): Effect.Effect<Uint8Array> =>
  Effect.flatMap(aesKey(input.key, "encrypt"), (key) =>
    Effect.map(
      Effect.promise(() =>
        crypto.subtle.encrypt(
          {
            name: "AES-GCM",
            iv: bytes(input.nonce),
            additionalData: bytes(input.additionalData),
            tagLength: 128,
          },
          key,
          bytes(input.plaintext),
        ),
      ),
      (sealed) => new Uint8Array(sealed),
    ),
  );

/** Opens AES-256-GCM. `undefined` means the tag did not verify. */
export const aesGcmDecrypt = (input: {
  readonly key: Uint8Array;
  readonly nonce: Uint8Array;
  readonly sealed: Uint8Array;
  readonly additionalData: Uint8Array;
}): Effect.Effect<Uint8Array | undefined> =>
  Effect.flatMap(aesKey(input.key, "decrypt"), (key) =>
    Effect.map(
      Effect.promise(() =>
        crypto.subtle
          .decrypt(
            {
              name: "AES-GCM",
              iv: bytes(input.nonce),
              additionalData: bytes(input.additionalData),
              tagLength: 128,
            },
            key,
            bytes(input.sealed),
          )
          .then(
            (plain) => new Uint8Array(plain),
            () => undefined,
          ),
      ),
      (plain) => plain,
    ),
  );
