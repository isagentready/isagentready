/**
 * The configuration of the site audits. The Worker reads it in its init
 * phase: Alchemy then binds each value to the Worker, and a secret as a
 * secret binding. No value is in the repository.
 *
 * | Name | Kind | Default |
 * | --- | --- | --- |
 * | `SITE_AUDITS_ENABLED` | `true` or `false` | `false` |
 * | `SITE_AUDIT_STRIPE_SECRET_KEY` | secret | none: checkout is off |
 * | `SITE_AUDIT_STRIPE_WEBHOOK_SECRET` | secret, comma-separated for a rotation | none: the webhook answers 503 |
 * | `SITE_AUDIT_ACCESS_KEYS` | secret, `id:base64url` entries | none: checkout is off |
 * | `SITE_AUDIT_AUTOMATIC_TAX` | `true` or `false` | `false` |
 * | `SITE_AUDIT_BASE_URL` | the origin of the Stripe return URLs | `https://isagentready.com` |
 * | `SITE_AUDIT_PLANS` | JSON list of `{id, amountCents, currency, maxPages}` | EUR 39 for 100 pages, EUR 99 for 500 pages |
 */
import { type DigestKeyRing, parseDigestKeys } from "@isagentready/db/AccessDigests";
import {
  defaultPlans,
  type Plan,
  type SiteAuditSettingsShape,
} from "@isagentready/site-audits/settings";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const PlanList = Schema.NonEmptyArray(
  Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,32}$/)),
    amountCents: Schema.Int.check(Schema.isGreaterThan(0)),
    currency: Schema.String.check(Schema.isPattern(/^[a-z]{3}$/)),
    maxPages: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  }),
);

const decodePlans = Schema.decodeUnknownOption(Schema.fromJsonString(PlanList));

/** The raw configuration values, as the Worker init reads them. */
interface SiteAuditConfig {
  readonly enabled: boolean;
  readonly automaticTax: boolean;
  readonly baseUrl: string;
  readonly stripeSecretKey: Option.Option<Redacted.Redacted<string>>;
  readonly webhookSecrets: Option.Option<Redacted.Redacted<string>>;
  readonly accessKeys: Option.Option<Redacted.Redacted<string>>;
  readonly plans: Option.Option<string>;
}

const flag = (name: string) => Config.Boolean(name).pipe(Config.withDefault(false));

/** Reads the configuration. Call it in the init phase of the Worker. */
export const readSiteAuditConfig: Effect.Effect<SiteAuditConfig, Config.ConfigError> = Effect.gen(
  function* () {
    return {
      enabled: yield* flag("SITE_AUDITS_ENABLED"),
      automaticTax: yield* flag("SITE_AUDIT_AUTOMATIC_TAX"),
      baseUrl: yield* Config.String("SITE_AUDIT_BASE_URL").pipe(
        Config.withDefault("https://isagentready.com"),
      ),
      stripeSecretKey: yield* Config.option(Config.Redacted("SITE_AUDIT_STRIPE_SECRET_KEY")),
      webhookSecrets: yield* Config.option(Config.Redacted("SITE_AUDIT_STRIPE_WEBHOOK_SECRET")),
      accessKeys: yield* Config.option(Config.Redacted("SITE_AUDIT_ACCESS_KEYS")),
      plans: yield* Config.option(Config.String("SITE_AUDIT_PLANS")),
    };
  },
);

/** A key ring that no stored link uses: 32 random bytes, for a Worker without access keys. */
const ephemeralRing = (): DigestKeyRing => ({
  keys: [{ id: "ephemeral", secret: crypto.getRandomValues(new Uint8Array(32)) }],
});

/**
 * The settings of the domain package. Without access keys, or with a key
 * ring that does not parse, checkout is off: a private access link needs a
 * stable key. A plan list that does not decode gives the default plans and
 * a warning in the log.
 */
export const siteAuditSettings = (config: SiteAuditConfig): Effect.Effect<SiteAuditSettingsShape> =>
  Effect.gen(function* () {
    const ring = Option.flatMap(config.accessKeys, (secret) =>
      Result.getSuccess(parseDigestKeys(Redacted.value(secret))),
    );
    if (Option.isSome(config.accessKeys) && Option.isNone(ring)) {
      yield* Effect.logError("SITE_AUDIT_ACCESS_KEYS does not parse: checkout is off");
    }
    const plans: ReadonlyArray<Plan> = Option.match(config.plans, {
      onNone: () => defaultPlans,
      onSome: (text) => Option.getOrElse(decodePlans(text), () => defaultPlans),
    });
    if (Option.isSome(config.plans) && Option.isNone(Option.flatMap(config.plans, decodePlans))) {
      yield* Effect.logError("SITE_AUDIT_PLANS does not decode: the default plans apply");
    }
    const webhookSecrets = Option.match(config.webhookSecrets, {
      onNone: () => [],
      onSome: (secret) =>
        Arr.map(
          Arr.filter(Arr.map(Str.split(Redacted.value(secret), ","), Str.trim), Str.isNonEmpty),
          (value) => Redacted.make(value),
        ),
    });
    return {
      enabled: config.enabled && Option.isSome(ring),
      plans,
      automaticTax: config.automaticTax,
      baseUrl: config.baseUrl,
      stripeSecretKey: Option.getOrNull(config.stripeSecretKey),
      webhookSecrets,
      accessKeys: Option.getOrElse(ring, ephemeralRing),
    };
  });
