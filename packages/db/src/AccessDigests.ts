/**
 * The keyed digests of e-mail keys that the access flows store and compare.
 * Each digest carries the identifier of its HMAC key, so a key can rotate:
 * the first key of a ring signs, every key of the ring verifies, and a
 * stored digest with an unknown key identifier matches nothing.
 *
 * The package never reads the environment. The app reads the key list from
 * a redacted secret (`parseDigestKeys`) and passes the digests to the flows.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Str from "effect/String";

/** A digest and the identifier of the key that made it. */
export interface AccessDigest {
  readonly keyId: string;
  readonly digest: Uint8Array;
}

/** One HMAC key and its identifier. */
export interface DigestKey {
  readonly id: string;
  readonly secret: Uint8Array;
}

/** The keys in use. The first key signs; every key verifies. */
export interface DigestKeyRing {
  readonly keys: Arr.NonEmptyReadonlyArray<DigestKey>;
}

/** The key list is not valid. The message never holds key material. */
export class InvalidDigestKeys extends Schema.TaggedError<InvalidDigestKeys>()(
  "@isagentready/db/InvalidDigestKeys",
  { message: Schema.String },
) {}

const KEY_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/**
 * Parses a key list: `id:secret` entries separated by commas, the secret in
 * base64url, at least 32 bytes. The first entry signs.
 */
export const parseDigestKeys = (text: string): Result.Result<DigestKeyRing, InvalidDigestKeys> => {
  const fail = (message: string) => Result.fail(new InvalidDigestKeys({ message }));
  const entries = Arr.filter(Arr.map(Str.split(",")(text), Str.trim), (entry) => entry !== "");
  const keys: Array<DigestKey> = [];
  for (const [index, entry] of entries.entries()) {
    const [id, secret = ""] = Str.split(":")(entry);
    if (!KEY_ID.test(id)) {
      return fail(`entry ${index + 1}: the key identifier is not valid`);
    }
    if (Arr.some(keys, (key) => key.id === id)) {
      return fail(`entry ${index + 1}: the key identifier ${id} repeats`);
    }
    const bytes = Base64Url.decode(secret);
    if (Result.isFailure(bytes) || bytes.success.length < 32) {
      return fail(`entry ${index + 1}: the secret must be base64url with at least 32 bytes`);
    }
    keys.push({ id, secret: bytes.success });
  }
  return Arr.isReadonlyArrayNonEmpty(keys)
    ? Result.succeed({ keys })
    : fail("the key list is empty");
};

const hmac = (secret: Uint8Array, data: string): Effect.Effect<Uint8Array> =>
  Effect.promise(() =>
    crypto.subtle.importKey(
      "raw",
      new Uint8Array(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    ),
  ).pipe(
    Effect.flatMap((key) =>
      Effect.promise(() => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))),
    ),
    Effect.map((tag) => new Uint8Array(tag)),
  );

const digestWith = (key: DigestKey, emailKey: string): Effect.Effect<AccessDigest> =>
  Effect.map(hmac(key.secret, emailKey), (digest) => ({ keyId: key.id, digest }));

/** The digest of an e-mail key with the signing key, for a write. */
export const signAccessDigest = (
  ring: DigestKeyRing,
  emailKey: string,
): Effect.Effect<AccessDigest> => digestWith(Arr.headNonEmpty(ring.keys), emailKey);

/** The digests of an e-mail key with every key of the ring, for a comparison. */
export const accessDigests = (
  ring: DigestKeyRing,
  emailKey: string,
): Effect.Effect<ReadonlyArray<AccessDigest>> =>
  Effect.forEach(ring.keys, (key) => digestWith(key, emailKey));

/**
 * The SQL condition that a stored digest is one of `digests`: the key
 * identifier and the digest together. A stored digest without a key
 * identifier, or with an unknown one, matches nothing (fail closed).
 */
export const digestMatch = (
  sql: SqlClient.SqlClient,
  keyIdColumn: string,
  digestColumn: string,
  digests: ReadonlyArray<AccessDigest>,
): Statement.Fragment =>
  Arr.isReadonlyArrayNonEmpty(digests)
    ? sql.or(
        Arr.map(
          digests,
          (item) =>
            sql`(${sql(keyIdColumn)} = ${item.keyId} AND ${sql(digestColumn)} = ${item.digest})`,
        ),
      )
    : sql`1 = 0`;
