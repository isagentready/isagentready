/**
 * Encryption of the signing keys that MCP callers register. Port of
 * `Isagentready.Monitoring.Events.Secret`, with a key ring.
 *
 * Format (version 2): `0x02`, a 12-byte nonce, then the AES-256-GCM
 * ciphertext with its 16-byte tag: 53 to 93 bytes for a key of 24 to 64
 * bytes, the size that the D1 schema allows. The additional data binds the
 * purpose and the key id, so only the ring key that sealed a value opens
 * it; the decryption tries each key of the ring. The AES key is
 * HMAC-SHA-256 of the purpose under the ring key, so a ring key is never
 * used for another purpose.
 *
 * Elixir uses version 1 under a key from the cookie secret. Production has
 * no subscription, so the port reads version 2 only: a version 1 value fails
 * closed.
 */
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { aesGcmDecrypt, aesGcmEncrypt, hmacSha256, utf8 } from "./Crypto.ts";
import { DecryptionFailed, InvalidInput } from "./Errors.ts";
import type { KeyRing } from "./Secrets.ts";

const PURPOSE = "isagentready:mcp-events:secret:v2";
const VERSION = 2;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** The size of a signing key. Port of `byte_size(raw_key) in 24..64`. */
export const MIN_KEY_BYTES = 24;
export const MAX_KEY_BYTES = 64;

const aesKeyOf = (secret: Uint8Array): Effect.Effect<Uint8Array> => hmacSha256(secret, PURPOSE);

const additionalData = (keyId: string): Uint8Array => utf8(`${PURPOSE}:${keyId}`);

/** Encrypts a signing key with the first key of the ring. */
export const encryptSigningKey = (
  ring: KeyRing,
  raw: Uint8Array,
): Effect.Effect<Uint8Array, InvalidInput, SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    if (raw.length < MIN_KEY_BYTES || raw.length > MAX_KEY_BYTES) {
      return yield* new InvalidInput({ field: "delivery.secret", code: "invalid" });
    }
    const key = Arr.headNonEmpty(ring.keys);
    const random = yield* SecureRandom.SecureRandom;
    const nonce = yield* random.randomBytes(NONCE_BYTES);
    const sealed = yield* aesGcmEncrypt({
      key: yield* aesKeyOf(key.secret),
      nonce,
      plaintext: raw,
      additionalData: additionalData(key.id),
    });
    const result = new Uint8Array(1 + NONCE_BYTES + sealed.length);
    result.set([VERSION]);
    result.set(nonce, 1);
    result.set(sealed, 1 + NONCE_BYTES);
    return result;
  });

/** Decrypts a stored signing key with the ring key that sealed it. */
export const decryptSigningKey = (
  ring: KeyRing,
  stored: Uint8Array,
): Effect.Effect<Uint8Array, DecryptionFailed> =>
  Effect.gen(function* () {
    const headerLength = 1 + NONCE_BYTES;
    const sealedLength = stored.length - headerLength;
    if (
      stored[0] !== VERSION ||
      sealedLength < MIN_KEY_BYTES + TAG_BYTES ||
      sealedLength > MAX_KEY_BYTES + TAG_BYTES
    ) {
      return yield* new DecryptionFailed();
    }
    // A ring holds a few keys; the authentication tag fails for every other key.
    for (const key of ring.keys) {
      const plain = yield* aesGcmDecrypt({
        key: yield* aesKeyOf(key.secret),
        nonce: stored.subarray(1, headerLength),
        sealed: stored.subarray(headerLength),
        additionalData: additionalData(key.id),
      });
      if (plain !== undefined) {
        return plain;
      }
    }
    return yield* new DecryptionFailed();
  });
