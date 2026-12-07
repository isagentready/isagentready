/**
 * The key material of monitoring. Each purpose has its own secret, so no
 * secret serves two purposes, and none of them is the cookie secret of the
 * web framework (a deliberate difference from Elixir, which derives every
 * monitoring secret from `SECRET_KEY_BASE`).
 *
 * The package never reads the environment. The app entry reads each value as
 * a redacted secret, parses it with `parseMonitoringSecrets` and supplies the
 * `MonitoringSecrets` layer.
 *
 * | Secret | Purpose | Rotation |
 * | --- | --- | --- |
 * | `ACCESS_DIGEST_KEYS` | Keyed digests of e-mail keys (`@isagentready/db/AccessDigests`) | Ring: the first key signs, every key verifies |
 * | `MONITORING_LINK_KEYS` | Signed links: e-mail channel confirmation, management-token recovery | Ring: the first key signs, every key verifies |
 * | `OWNERSHIP_CHALLENGE_KEY` | Derived ownership challenges | A new key changes every derived challenge |
 * | `WEBHOOK_SECRET_KEY` | Derived signing secrets of webhook channels | A new key changes every channel secret |
 * | `EVENT_SECRET_KEYS` | AES-256-GCM of MCP callback signing keys | Ring: the ciphertext names its key |
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import {
  type DigestKey,
  type DigestKeyRing,
  parseDigestKeys,
} from "@isagentready/db/AccessDigests";
import { InvalidSecrets } from "./Errors.ts";

/** One key and its identifier. */
export type SecretKey = DigestKey;

/** A list of keys. The first key signs or encrypts; every key verifies or decrypts. */
export type KeyRing = DigestKeyRing;

export interface MonitoringSecretsShape {
  readonly accessDigestKeys: KeyRing;
  readonly linkKeys: KeyRing;
  readonly challengeKey: SecretKey;
  readonly webhookKey: SecretKey;
  readonly eventSecretKeys: KeyRing;
}

/** The key material of monitoring, supplied by the app entry. */
export class MonitoringSecrets extends Context.Service<MonitoringSecrets, MonitoringSecretsShape>()(
  "@isagentready/monitoring/MonitoringSecrets",
) {}

/** The raw texts of the secrets: `id:base64url` entries, comma separated, at least 32 bytes each. */
export interface SecretTexts {
  readonly accessDigestKeys: string;
  readonly linkKeys: string;
  readonly challengeKey: string;
  readonly webhookKey: string;
  readonly eventSecretKeys: string;
}

const ring = (name: string, text: string): Result.Result<KeyRing, InvalidSecrets> =>
  Result.mapError(
    parseDigestKeys(text),
    (error) => new InvalidSecrets({ message: `${name}: ${error.message}` }),
  );

const single = (name: string, text: string): Result.Result<SecretKey, InvalidSecrets> =>
  Result.flatMap(ring(name, text), (parsed) =>
    parsed.keys.length === 1
      ? Result.succeed(Arr.headNonEmpty(parsed.keys))
      : Result.fail(new InvalidSecrets({ message: `${name}: expected exactly one key` })),
  );

/** Parses the five secrets. The error names the secret, never its value. */
export const parseMonitoringSecrets = (
  texts: SecretTexts,
): Result.Result<MonitoringSecretsShape, InvalidSecrets> =>
  Result.gen(function* () {
    return {
      accessDigestKeys: yield* ring("ACCESS_DIGEST_KEYS", texts.accessDigestKeys),
      linkKeys: yield* ring("MONITORING_LINK_KEYS", texts.linkKeys),
      challengeKey: yield* single("OWNERSHIP_CHALLENGE_KEY", texts.challengeKey),
      webhookKey: yield* single("WEBHOOK_SECRET_KEY", texts.webhookKey),
      eventSecretKeys: yield* ring("EVENT_SECRET_KEYS", texts.eventSecretKeys),
    };
  });

const testKey = (id: string, byte: number): SecretKey => ({
  id,
  secret: new Uint8Array(32).fill(byte),
});

/** Fixed keys for tests. Never use them outside tests. */
export const testSecrets: MonitoringSecretsShape = {
  accessDigestKeys: { keys: [testKey("a1", 1)] },
  linkKeys: { keys: [testKey("l1", 2)] },
  challengeKey: testKey("c1", 3),
  webhookKey: testKey("w1", 4),
  eventSecretKeys: { keys: [testKey("e1", 5)] },
};

/** The layer of `testSecrets`. */
export const testSecretsLayer: Layer.Layer<MonitoringSecrets> = Layer.succeed(
  MonitoringSecrets,
  testSecrets,
);
