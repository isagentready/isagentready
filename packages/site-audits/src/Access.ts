/**
 * The owner of an order and its private access links.
 *
 * The owner token is a random browser token of at least 32 bytes. The order
 * stores only its SHA-256 (`owner_hash`). A grant is a signed token for one
 * order: it carries the order id and the owner hash.
 *
 * - An access grant (`sa1`) proves the owner for one year. The browser keeps
 *   it in a cookie; it never goes into a URL.
 * - An access link (`sal1`) goes into a URL. It is valid for 24 hours and
 *   one exchange: the first request trades it for an access grant.
 *
 * Port of `authorization_hash/2`, `access_token/2` and `verify_access_token/1`.
 */
import type { DigestKeyRing } from "@isagentready/db/AccessDigests";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { constantTimeEqual, hex, hmacSha256, sha256, utf8 } from "./Crypto.ts";
import { InvalidOwnerToken, OrderNotFound } from "./Errors.ts";

/** `@access_max_age`: one year, in milliseconds. */
const accessMaxAgeMillis = 31_536_000_000;

/** The life of an access link in a URL: 24 hours. */
export const accessLinkMaxAgeMillis = 86_400_000;

const linkVersion = "sal1";

const minTokenBytes = 32;
const maxTokenBytes = 4096;
const version = "sa1";

/** The SHA-256 of an owner token, in lower-case hexadecimal (`digest/1`). */
export const ownerHash = (token: string): Effect.Effect<string> =>
  Effect.map(sha256(utf8(token)), hex);

/** A token of 32 to 4 096 bytes, as `authorization_hash/2` requires. */
export const validTokenSize = (token: string): boolean => {
  const size = utf8(token).length;
  return size >= minTokenBytes && size <= maxTokenBytes;
};

const Grant = Schema.Struct({ o: Schema.String, h: Schema.String, t: Schema.Int });
const GrantJson = Schema.fromJsonString(Grant);
const decodeGrant = Schema.decodeUnknownOption(GrantJson);
// A grant of two strings and an integer always encodes.
const encodeGrant = (grant: typeof Grant.Type): Effect.Effect<string> =>
  Effect.orDie(Schema.encodeEffect(GrantJson)(grant));

const mac = (key: Uint8Array, signed: string): Effect.Effect<string> =>
  Effect.map(hmacSha256(key, utf8(signed)), Base64Url.encode);

/** `access_token/2` after the owner check: a signed grant for one order. */
export const signAccessToken = (
  ring: DigestKeyRing,
  orderId: string,
  hash: string,
): Effect.Effect<string> => signToken(ring, version, orderId, hash);

/** An access link for a URL: a signed grant of one order, valid for 24 hours. */
export const signAccessLink = (
  ring: DigestKeyRing,
  orderId: string,
  hash: string,
): Effect.Effect<string> => signToken(ring, linkVersion, orderId, hash);

const signToken = (
  ring: DigestKeyRing,
  prefix: string,
  orderId: string,
  hash: string,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const key = Arr.headNonEmpty(ring.keys);
    const issued = yield* Clock.currentTimeMillis;
    const payload = Base64Url.encode(utf8(yield* encodeGrant({ o: orderId, h: hash, t: issued })));
    const signed = `${prefix}.${key.id}.${payload}`;
    return `${signed}.${yield* mac(key.secret, signed)}`;
  });

/** The order id and the owner hash of a valid, unexpired grant. */
interface AccessGrant {
  readonly orderId: string;
  readonly ownerHash: string;
}

/**
 * `verify_access_token/1`: the grant of a token that a key of the ring
 * signed less than one year ago, else `None`. A grant names one order only.
 */
export const verifyAccessToken = (
  ring: DigestKeyRing,
  token: string,
): Effect.Effect<Option.Option<AccessGrant>> =>
  verifyToken(ring, version, accessMaxAgeMillis, token);

/** The grant of an access link that a key of the ring signed less than 24 hours ago, else `None`. */
export const verifyAccessLink = (
  ring: DigestKeyRing,
  token: string,
): Effect.Effect<Option.Option<AccessGrant>> =>
  verifyToken(ring, linkVersion, accessLinkMaxAgeMillis, token);

const verifyToken = (
  ring: DigestKeyRing,
  prefix: string,
  maxAgeMillis: number,
  token: string,
): Effect.Effect<Option.Option<AccessGrant>> =>
  Effect.gen(function* () {
    if (utf8(token).length > maxTokenBytes) {
      return Option.none();
    }
    const parts = Str.split(token, ".");
    const [head, keyId, payload, signature] = parts;
    const key = Arr.findFirst(ring.keys, (candidate) => candidate.id === keyId);
    if (parts.length !== 4 || head !== prefix || payload === undefined || Option.isNone(key)) {
      return Option.none();
    }
    const expected = yield* mac(key.value.secret, `${prefix}.${keyId}.${payload}`);
    if (!constantTimeEqual(signature ?? "", expected)) {
      return Option.none();
    }
    const text = Base64Url.decodeString(payload);
    const grant = Result.isSuccess(text) ? decodeGrant(text.success) : Option.none();
    const now = yield* Clock.currentTimeMillis;
    return Option.flatMap(grant, (value) =>
      value.t <= now && now - value.t <= maxAgeMillis
        ? Option.some({ orderId: value.o, ownerHash: value.h })
        : Option.none(),
    );
  });

/**
 * `authorization_hash/2`: the owner hash that a token proves for an order.
 * A valid grant proves the hash it carries, for its own order only. Any
 * other token proves the hash of itself.
 */
export const authorizationHash = (
  ring: DigestKeyRing,
  orderId: string,
  token: string,
): Effect.Effect<string, OrderNotFound | InvalidOwnerToken> =>
  Effect.gen(function* () {
    if (!validTokenSize(token)) {
      return yield* new InvalidOwnerToken();
    }
    const grant = yield* verifyAccessToken(ring, token);
    if (Option.isNone(grant)) {
      return yield* ownerHash(token);
    }
    return grant.value.orderId === orderId ? grant.value.ownerHash : yield* new OrderNotFound();
  });
