import { parseDigestKeys } from "@isagentready/db/AccessDigests";
import { LeadLinks } from "@isagentready/leads/Links";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { isResendApiKey } from "../monitoring/settings.ts";

/** Phoenix requires at least 64 bytes for `SECRET_KEY_BASE`. */
const MIN_SECRET_KEY_BASE_BYTES = 64;

const encoder = new TextEncoder();

class InvalidLeadLinksSecret extends Schema.TaggedError<InvalidLeadLinksSecret>()(
  "@isagentready/api/InvalidLeadLinksSecret",
  { reason: Schema.String },
) {}

/**
 * Each report action uses the dedicated signing ring and the Phoenix
 * verification secret. Derives the PBKDF2 keys one time per isolate.
 */
export const leadLinksConfig = Effect.gen(function* () {
  const ring = yield* Config.Redacted("LEAD_LINK_KEYS");
  const legacy = yield* Config.Redacted("SECRET_KEY_BASE");
  if (encoder.encode(Redacted.value(legacy)).length < MIN_SECRET_KEY_BASE_BYTES) {
    return yield* new InvalidLeadLinksSecret({ reason: "short_secret_key_base" });
  }
  const keys = yield* Effect.fromResult(parseDigestKeys(Redacted.value(ring)));
  const cached = yield* Effect.cached(
    Effect.service(LeadLinks).pipe(Effect.provide(LeadLinks.layer(keys, legacy))),
  );
  return Layer.effect(LeadLinks, cached);
});

/** Reads `RESEND_API_KEY` and drops blank or malformed values to `Option.none()`. */
export const resendApiKeyConfig: Effect.Effect<
  Option.Option<Redacted.Redacted<string>>,
  Config.ConfigError
> = Config.option(Config.Redacted("RESEND_API_KEY")).pipe(
  Effect.map(Option.filter((key) => isResendApiKey(Redacted.value(key)))),
);
