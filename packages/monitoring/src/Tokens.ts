/**
 * Bearer tokens of monitoring.
 *
 * Random tokens (management, access link, browser session): 32 bytes from
 * the `SecureRandom` service, 256 bits of entropy, base64url after a fixed
 * prefix. The database stores only the SHA-256 digest. A lookup by digest
 * needs no key: nobody can find a 256-bit token from its digest, so a keyed
 * digest adds nothing and would only make a key rotation lock out every
 * session (a deliberate difference from Elixir, which keys the access and
 * session digests with the cookie secret).
 *
 * Signed link tokens (e-mail channel confirmation, management-token
 * recovery): an HMAC-SHA-256 tag (256 bits) over a purpose, a subject id, a
 * version and an expiry, under `MONITORING_LINK_KEYS`. The version makes a
 * link single use: the action moves the version on.
 *
 * No function here logs a token or puts it in an error.
 */
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { constantTimeEqual, hmacSha256, sha256 } from "./Crypto.ts";
import type { KeyRing } from "./Secrets.ts";

/** The random bytes of each token: 256 bits. */
export const TOKEN_BYTES = 32;

/** The length of 32 bytes in base64url without padding. */
const ENCODED_LENGTH = 43;

/** The prefix of each random token kind. */
export const TOKEN_PREFIX = {
  management: "iar_mon_",
  access: "iar_access_",
  session: "iar_session_",
} as const;

export type TokenKind = keyof typeof TOKEN_PREFIX;

/** A new token and the digest that the database stores. */
export interface IssuedToken {
  readonly raw: string;
  readonly digest: Uint8Array;
}

/** The digest of a raw token: SHA-256 of its UTF-8 bytes. */
export const tokenDigest = (raw: string): Effect.Effect<Uint8Array> => sha256(raw);

/** A new random token of a kind, and its digest. */
export const issueToken = (
  kind: TokenKind,
): Effect.Effect<IssuedToken, never, SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const raw = TOKEN_PREFIX[kind] + Base64Url.encode(yield* random.randomBytes(TOKEN_BYTES));
    return { raw, digest: yield* tokenDigest(raw) };
  });

const TOKEN_BODY = /^[A-Za-z0-9_-]{43}$/;

/**
 * The digest of a presented token when it has the exact form of its kind.
 * Any other value gives `None` without a database read: it cannot match.
 * Port of the format of `Auth.token_format/0`.
 */
export const presentedTokenDigest = (
  kind: TokenKind,
  raw: unknown,
): Effect.Effect<Option.Option<Uint8Array>> => {
  const prefix = TOKEN_PREFIX[kind];
  if (
    typeof raw !== "string" ||
    raw.length !== prefix.length + ENCODED_LENGTH ||
    !Str.startsWith(prefix)(raw) ||
    !TOKEN_BODY.test(Str.slice(prefix.length)(raw))
  ) {
    return Effect.succeedNone;
  }
  return Effect.asSome(tokenDigest(raw));
};

/** The public format of a management token. Port of `Auth.token_format/0`. */
export const managementTokenFormat = {
  prefix: TOKEN_PREFIX.management,
  length: TOKEN_PREFIX.management.length + ENCODED_LENGTH,
  pattern: `^${TOKEN_PREFIX.management}[A-Za-z0-9_-]{${ENCODED_LENGTH}}$`,
  bearerFormat: `${TOKEN_PREFIX.management}<${ENCODED_LENGTH}-base64url-chars>`,
} as const;

// ── Signed link tokens ─────────────────────────────────────────────────

/** The purposes of a signed link. Each purpose is a separate signature domain. */
export type LinkPurpose = "channel_verification" | "recovery";

/** The claims of a signed link. */
export interface LinkClaims {
  readonly purpose: LinkPurpose;
  /** The channel id or the site id. */
  readonly subject: string;
  /** The `secret_version` of the channel or the `ownership_token_version` of the site. */
  readonly version: number;
  /** Milliseconds since 1970. */
  readonly expiresAt: number;
}

/** The longest link token that `verifyLink` reads. */
const MAX_LINK_TOKEN_LENGTH = 512;

const LinkPayload = Schema.Struct({
  p: Schema.Literals(["channel_verification", "recovery"]),
  s: Schema.String.check(Schema.isMaxLength(80)),
  v: Schema.Int,
  e: Schema.Int,
});

const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(LinkPayload));
const encodePayload = Schema.encodeEffect(Schema.fromJsonString(LinkPayload));

const signingInput = (keyId: string, payload: string): string =>
  `isagentready:monitoring-link:v1.${keyId}.${payload}`;

/** Signs a link with the first key of the ring. Format: `v1.<key id>.<payload>.<tag>`. */
export const signLink = (ring: KeyRing, claims: LinkClaims): Effect.Effect<string> =>
  Effect.gen(function* () {
    const key = Arr.headNonEmpty(ring.keys);
    // The struct is typed, so the encoding cannot fail.
    const json = yield* Effect.orDie(
      encodePayload({
        p: claims.purpose,
        s: claims.subject,
        v: claims.version,
        e: claims.expiresAt,
      }),
    );
    const payload = Base64Url.encode(json);
    const tag = yield* hmacSha256(key.secret, signingInput(key.id, payload));
    return `v1.${key.id}.${payload}.${Base64Url.encode(tag)}`;
  });

/**
 * Verifies a link of one purpose: the key exists, the tag matches in
 * constant time, the purpose matches and the link has not expired at `now`.
 * Every failure gives `None`, so a caller cannot tell a wrong key from an
 * expired link.
 */
export const verifyLink = (
  ring: KeyRing,
  purpose: LinkPurpose,
  token: unknown,
  now: number,
): Effect.Effect<Option.Option<LinkClaims>> => {
  if (typeof token !== "string" || token.length > MAX_LINK_TOKEN_LENGTH) {
    return Effect.succeedNone;
  }
  const parts = Str.split(".")(token);
  const [version, keyId, payload, tag] = parts;
  const key = Arr.findFirst(ring.keys, (candidate) => candidate.id === keyId);
  if (
    parts.length !== 4 ||
    version !== "v1" ||
    keyId === undefined ||
    payload === undefined ||
    tag === undefined ||
    Option.isNone(key)
  ) {
    return Effect.succeedNone;
  }
  const presented = Base64Url.decode(tag);
  return Effect.map(hmacSha256(key.value.secret, signingInput(keyId, payload)), (expected) => {
    if (Result.isFailure(presented) || !constantTimeEqual(expected, presented.success)) {
      return Option.none();
    }
    const text = Result.map(Base64Url.decode(payload), (decoded) =>
      new TextDecoder().decode(decoded),
    );
    if (Result.isFailure(text)) {
      return Option.none();
    }
    return Option.flatMap(decodePayload(text.success), (claims) =>
      claims.p === purpose && claims.e > now
        ? Option.some({
            purpose: claims.p,
            subject: claims.s,
            version: claims.v,
            expiresAt: claims.e,
          })
        : Option.none(),
    );
  });
};
