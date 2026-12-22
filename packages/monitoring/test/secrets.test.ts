/**
 * The stored form of a sealed signing key and the key material of the app:
 * a value that another release or another key made must open, or fail closed.
 */
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import { aesGcmEncrypt, hmacSha256, utf8 } from "../src/Crypto.ts";
import { decryptSigningKey, encryptSigningKey } from "../src/EventSecret.ts";
import {
  type MonitoringSecretsShape,
  parseMonitoringSecrets,
  type SecretTexts,
  testSecrets,
} from "../src/Secrets.ts";

const ring = testSecrets.eventSecretKeys;
const [ringKey] = ring.keys;

/** Seals `raw` as version 2 does, without the size check of `encryptSigningKey`. */
const sealV2 = (raw: Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.gen(function* () {
    const nonce = new Uint8Array(12).fill(7);
    const sealed = yield* aesGcmEncrypt({
      key: yield* hmacSha256(ringKey.secret, "isagentready:mcp-events:secret:v2"),
      nonce,
      plaintext: raw,
      additionalData: utf8("isagentready:mcp-events:secret:v2:e1"),
    });
    return Uint8Array.from([2, ...nonce, ...sealed]);
  });

const refused = (stored: Uint8Array, keys = ring): Effect.Effect<string, Uint8Array> =>
  Effect.map(Effect.flip(decryptSigningKey(keys, stored)), (error) => error._tag);

describe("Sealed signing keys", () => {
  it.effect("opens the stored form of version 2", () =>
    Effect.gen(function* () {
      const raw = new Uint8Array(32).fill(9);
      expect(yield* decryptSigningKey(ring, yield* sealV2(raw))).toEqual(raw);
    }),
  );

  it.effect("refuses another version and a key outside 24 to 64 bytes", () =>
    Effect.gen(function* () {
      const failed = "@isagentready/monitoring/DecryptionFailed";
      const versionOne = Uint8Array.from(yield* sealV2(new Uint8Array(32)));
      versionOne[0] = 1;
      expect(yield* refused(versionOne)).toBe(failed);
      // The tag of these two values is valid: only the size refuses them.
      expect(yield* refused(yield* sealV2(new Uint8Array(23)))).toBe(failed);
      expect(yield* refused(yield* sealV2(new Uint8Array(65)))).toBe(failed);
    }),
  );

  it.effect("binds a value to the identifier of its key", () =>
    Effect.gen(function* () {
      const sealed = yield* encryptSigningKey(ring, new Uint8Array(32).fill(9));
      const renamed = { keys: [{ ...ringKey, id: "e2" }] as const };
      expect(yield* refused(sealed, renamed)).toBe("@isagentready/monitoring/DecryptionFailed");
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
});

describe("Key material of the app", () => {
  const entry = (id: string, byte: number): string =>
    `${id}:${Base64Url.encode(new Uint8Array(32).fill(byte))}`;
  const texts: SecretTexts = {
    accessDigestKeys: `${entry("a1", 1)},${entry("a0", 11)}`,
    linkKeys: entry("l1", 2),
    challengeKey: entry("c1", 3),
    webhookKey: entry("w1", 4),
    eventSecretKeys: entry("e1", 5),
  };

  it("puts each text in the secret of its purpose", () => {
    const expected: MonitoringSecretsShape = {
      ...testSecrets,
      accessDigestKeys: {
        keys: [
          testSecrets.accessDigestKeys.keys[0],
          { id: "a0", secret: new Uint8Array(32).fill(11) },
        ],
      },
    };
    expect(parseMonitoringSecrets(texts)).toEqual(Result.succeed(expected));
  });

  it("names the wrong secret and never its value", () => {
    const messageOf = (change: Partial<SecretTexts>): string =>
      Result.match(parseMonitoringSecrets({ ...texts, ...change }), {
        onFailure: (error) => error.message,
        onSuccess: () => "valid",
      });
    const short = `k1:${Base64Url.encode(new Uint8Array(31))}`;
    const reason = "entry 1: the secret must be base64url with at least 32 bytes";
    expect([
      messageOf({ accessDigestKeys: short }),
      messageOf({ linkKeys: short }),
      messageOf({ challengeKey: short }),
      messageOf({ webhookKey: short }),
      messageOf({ eventSecretKeys: short }),
    ]).toEqual([
      `ACCESS_DIGEST_KEYS: ${reason}`,
      `MONITORING_LINK_KEYS: ${reason}`,
      `OWNERSHIP_CHALLENGE_KEY: ${reason}`,
      `WEBHOOK_SECRET_KEY: ${reason}`,
      `EVENT_SECRET_KEYS: ${reason}`,
    ]);
    const two = `${entry("k1", 1)},${entry("k2", 2)}`;
    expect(messageOf({ challengeKey: two })).toBe(
      "OWNERSHIP_CHALLENGE_KEY: expected exactly one key",
    );
    expect(messageOf({ webhookKey: two })).toBe("WEBHOOK_SECRET_KEY: expected exactly one key");
  });
});
