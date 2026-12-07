/**
 * The generated keys of a stage, in the format that each parser expects:
 *
 * - a key ring (`parseDigestKeys`): one `id:base64url` entry of 32 random bytes;
 * - one key (`OWNERSHIP_CHALLENGE_KEY`, `WEBHOOK_SECRET_KEY`): one ring entry;
 * - `REPORT_DOWNLOAD_SECRETS` and `INTERNAL_API_SECRET`: base64url of 32 bytes;
 * - `SECRET_KEY_BASE`: base64url of 64 bytes (86 characters, at least 64 bytes of text).
 *
 * The production stage takes `SECRET_KEY_BASE` from the Phoenix application,
 * so that the e-mail links from before the cutover stay valid. For that
 * stage the generator leaves it out.
 */
import * as Arr from "effect/Array";
import * as Base64Url from "effect/encoding/Base64Url";

/** The names of the generated keys, in the order of the 1Password item. */
export const GENERATED_KEYS = [
  "INTERNAL_API_SECRET",
  "ACCESS_DIGEST_KEYS",
  "LEAD_LINK_KEYS",
  "SECRET_KEY_BASE",
  "REPORT_DOWNLOAD_SECRETS",
  "SITE_AUDIT_ACCESS_KEYS",
  "MONITORING_LINK_KEYS",
  "OWNERSHIP_CHALLENGE_KEY",
  "WEBHOOK_SECRET_KEY",
  "EVENT_SECRET_KEYS",
] as const;

type GeneratedKey = (typeof GENERATED_KEYS)[number];

type Kind = "ring" | "secret32" | "secret64";

const KIND: Readonly<Record<GeneratedKey, Kind>> = {
  INTERNAL_API_SECRET: "secret32",
  ACCESS_DIGEST_KEYS: "ring",
  LEAD_LINK_KEYS: "ring",
  SECRET_KEY_BASE: "secret64",
  REPORT_DOWNLOAD_SECRETS: "secret32",
  SITE_AUDIT_ACCESS_KEYS: "ring",
  MONITORING_LINK_KEYS: "ring",
  OWNERSHIP_CHALLENGE_KEY: "ring",
  WEBHOOK_SECRET_KEY: "ring",
  EVENT_SECRET_KEYS: "ring",
};

const valueOf = (kind: Kind, random: (bytes: number) => Uint8Array, keyId: string): string => {
  switch (kind) {
    case "ring":
      return `${keyId}:${Base64Url.encode(random(32))}`;
    case "secret32":
      return Base64Url.encode(random(32));
    case "secret64":
      return Base64Url.encode(random(64));
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
};

/**
 * The keys of a stage. `random` gives cryptographically random bytes, and
 * `keyId` names the key of each ring (for example `k20261203`).
 */
export const stageKeys = (input: {
  readonly random: (bytes: number) => Uint8Array;
  readonly keyId: string;
  readonly withSecretKeyBase: boolean;
}): ReadonlyArray<readonly [GeneratedKey, string]> =>
  Arr.map(
    Arr.filter(GENERATED_KEYS, (name) => input.withSecretKeyBase || name !== "SECRET_KEY_BASE"),
    (name) => [name, valueOf(KIND[name], input.random, input.keyId)] as const,
  );

/**
 * Why the stage key program must not write its template, or `undefined`.
 * The template holds the secrets, so only `generate-stage-keys.sh` may run
 * the program: it sets `STAGE_KEYS_TO_OP=1` and pipes stdout into `op`.
 */
export const refusal = (input: {
  readonly title: string;
  readonly stage: string;
  readonly handshake: string;
  readonly terminal: boolean;
}): string | undefined => {
  if (input.title === "" || input.stage === "") {
    return "usage: tooling/secrets/generate-stage-keys.sh <stage>";
  }
  return input.handshake === "1" && !input.terminal
    ? undefined
    : "the template holds secrets: run tooling/secrets/generate-stage-keys.sh";
};
