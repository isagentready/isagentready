import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export const UNSUBSCRIBE_AGE_MS = 3650 * 86_400_000;
const encoder = new TextEncoder();
const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const tokenPattern = /^SFMyNTY\.([A-Za-z0-9_-]{78,184})\.([A-Za-z0-9_-]{43})$/u;
export type PhoenixProof = { readonly leadId: string; readonly requestId: string | null };
type Purpose = "verify" | "unsubscribe";
type Verify = (
  purpose: Purpose,
  token: unknown,
  now: number,
) => Effect.Effect<PhoenixProof | "expired" | null>;

const prefix = (bytes: Uint8Array, offset: number, expected: Uint8Array): boolean =>
  expected.every((value, index) => bytes[offset + index] === value);

const decoder = new TextDecoder();
const requestMap = new Uint8Array([
  116,
  0,
  0,
  0,
  2,
  109,
  0,
  0,
  0,
  7,
  ...encoder.encode("lead_id"),
  109,
  0,
  0,
  0,
  36,
]);
const requestField = new Uint8Array([
  109,
  0,
  0,
  0,
  17,
  ...encoder.encode("report_request_id"),
  109,
  0,
  0,
  0,
  36,
]);
const uuidBinary = new Uint8Array([109, 0, 0, 0, 36]);

const signedAt = (body: Uint8Array): number | null => {
  const bytes = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const tail = body.length - 14;
  if (
    !prefix(body, tail, new Uint8Array([110, 6, 0])) ||
    bytes.getUint8(tail + 9) !== 98 ||
    bytes.getUint32(tail + 10) !== 86400
  )
    return null;
  return bytes.getUint32(tail + 3, true) + bytes.getUint16(tail + 7, true) * 2 ** 32;
};

// Phoenix signs either a UUID binary or a map with two UUID binaries.
// Decode only those term shapes after Web Crypto verifies the signature.
const decodeSubject = (body: Uint8Array, request: boolean): PhoenixProof | null => {
  const tail = body.length - 14;
  const start = request ? 25 : 8;
  const leadId = decoder.decode(body.subarray(start, start + 36));
  const requestId = request ? decoder.decode(body.subarray(tail - 36, tail)) : null;
  if (!isUuid(leadId) || (requestId !== null && !isUuid(requestId))) return null;
  return { leadId, requestId };
};

const matchesSubject = (body: Uint8Array, request: boolean): boolean =>
  prefix(body, 0, new Uint8Array([131, 104, 3])) &&
  prefix(body, 3, request ? requestMap : uuidBinary) &&
  (!request || prefix(body, 61, requestField));

const lifetime = { verify: 86_400_000, unsubscribe: UNSUBSCRIBE_AGE_MS };

const subject = (
  body: Uint8Array,
  purpose: Purpose,
  now: number,
): PhoenixProof | "expired" | null => {
  const request = body.length === 138 && purpose === "verify";
  if (!request && body.length !== 58) return null;
  if (!matchesSubject(body, request)) return null;
  const signed = signedAt(body);
  if (signed === null || now < signed) return null;
  const proof = decodeSubject(body, request);
  if (proof === null) return null;
  return now - signed > lifetime[purpose] ? "expired" : proof;
};

/** Derive a verify-only key once from the legacy SECRET_KEY_BASE binding. */
export const makePhoenixVerifier = (secret: Redacted.Redacted<string>): Effect.Effect<Verify> =>
  Effect.gen(function* () {
    const base = yield* Effect.promise(() =>
      crypto.subtle.importKey("raw", encoder.encode(Redacted.value(secret)), "PBKDF2", false, [
        "deriveKey",
      ]),
    );
    const derive = (salt: string) =>
      Effect.promise(() =>
        crypto.subtle.deriveKey(
          {
            name: "PBKDF2",
            hash: "SHA-256",
            iterations: 1000,
            salt: encoder.encode(salt),
          },
          base,
          { name: "HMAC", hash: "SHA-256", length: 256 },
          false,
          ["verify"],
        ),
      );
    const keys = {
      verify: yield* derive("lead-verification"),
      unsubscribe: yield* derive("lead-unsubscribe"),
    };
    return (purpose, token, now) =>
      Effect.gen(function* () {
        if (typeof token !== "string" || token.length > 236) return null;
        const match = tokenPattern.exec(token);
        if (match === null) return null;
        const payload = match[1] ?? "";
        const body = Base64Url.decode(payload);
        const tag = Base64Url.decode(match[2] ?? "");
        if (Result.isFailure(body) || Result.isFailure(tag)) return null;
        const valid = yield* Effect.promise(() =>
          crypto.subtle.verify(
            "HMAC",
            keys[purpose],
            new Uint8Array(tag.success),
            encoder.encode(`SFMyNTY.${payload}`),
          ),
        );
        return valid ? subject(body.success, purpose, now) : null;
      });
  });
