import {
  type DigestKeyRing,
  type InvalidDigestKeys,
  parseDigestKeys,
} from "@isagentready/db/AccessDigests";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/**
 * The HMAC keys of the access digests: a secret of the Worker, separate from
 * every other secret. Format: `id:base64url` entries, comma separated; the
 * first key signs and every key verifies. Rotation: put a new entry first,
 * keep the old one until no stored digest uses it.
 */
export const ACCESS_DIGEST_KEYS = "ACCESS_DIGEST_KEYS";

/** Reads the key ring from the redacted secret. The data layer gets the ring, never the environment. */
export const loadAccessDigestKeys: Effect.Effect<
  DigestKeyRing,
  Config.ConfigError | InvalidDigestKeys
> = Effect.gen(function* () {
  const secret = yield* Config.Redacted(ACCESS_DIGEST_KEYS);
  return yield* Effect.fromResult(parseDigestKeys(Redacted.value(secret)));
});
