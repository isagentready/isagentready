/**
 * The effects that the caller supplies to monitoring, besides the data
 * layer (`@isagentready/db`), the outbound transport
 * (`@isagentready/outbound-transport`), `Clock`, `SecureRandom`,
 * `MonitoringSecrets` and `DnsResolver`. Each service has a test layer.
 *
 * | Service | Worker layer |
 * | --- | --- |
 * | `MonitoringConfig` | The public base URL of the site |
 * | `Mailer` | The e-mail provider (Resend) |
 * | `AccessRateLimiter` | The access rate limit Durable Object |
 * | `ConfirmationLimiter` | Window counters on the quota Durable Objects |
 * | `Throttle` | A Durable Object that admits one key per window |
 * | `ScanQuota` | The site Durable Object and the global scan quota |
 * | `WebsiteDirectory` | The URL check and website row of the scan pipeline |
 * | `SecurityReporter` | Sentry, without personal data |
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type { WebsiteRow } from "@isagentready/db/Rows";
import { InvalidInput, type LimitUnavailable, RateLimited } from "./Errors.ts";

/** Fixed configuration. */
export class MonitoringConfig extends Context.Service<
  MonitoringConfig,
  {
    /** The public origin without a trailing slash, for example `https://isagentready.com`. */
    readonly baseUrl: string;
    /**
     * True outside production: a webhook channel may use `http`. Production
     * accepts `https` only. Port of the `:environment` check of
     * `validate_channel_target/4`.
     */
    readonly allowHttpWebhooks: boolean;
  }
>()("@isagentready/monitoring/MonitoringConfig") {
  static readonly test: Layer.Layer<MonitoringConfig> = Layer.succeed(MonitoringConfig, {
    baseUrl: "https://isagentready.test",
    allowHttpWebhooks: false,
  });
}

export {
  MAIL_SENDER as MONITORING_SENDER,
  Mailer,
  MailFailed,
  isRetryableMail,
  type OutgoingEmail,
} from "@isagentready/mail/Mailer";

/**
 * The rate limit of access requests: by e-mail digest, by scope (a website
 * id or `workspace`) and by client address. Port of
 * `RateLimit.check_monitoring_access/3`.
 */
export class AccessRateLimiter extends Context.Service<
  AccessRateLimiter,
  {
    readonly check: (input: {
      readonly emailDigest: Uint8Array;
      readonly scope: string;
      readonly ip: string;
    }) => Effect.Effect<void, RateLimited>;
  }
>()("@isagentready/monitoring/AccessRateLimiter") {
  static readonly unlimited: Layer.Layer<AccessRateLimiter> = Layer.succeed(AccessRateLimiter, {
    check: () => Effect.void,
  });
}

/** One taken unit of the limits of `ConfirmationLimiter`. */
export interface ConfirmationUnit {
  /** Gives the unit back, when no confirmation e-mail goes out for it. */
  readonly giveBack: Effect.Effect<void>;
}

/**
 * The limit of the confirmation e-mails of new channels: by mailbox, over all
 * sites, and by site.
 */
export class ConfirmationLimiter extends Context.Service<
  ConfirmationLimiter,
  {
    readonly take: (input: {
      readonly siteId: string;
      /** The canonical key of the address. */
      readonly emailKey: string;
    }) => Effect.Effect<ConfirmationUnit, RateLimited | LimitUnavailable>;
  }
>()("@isagentready/monitoring/ConfirmationLimiter") {
  static readonly unlimited: Layer.Layer<ConfirmationLimiter> = Layer.succeed(ConfirmationLimiter, {
    take: () => Effect.succeed({ giveBack: Effect.void }),
  });
}

/**
 * Admits a key once per window. Port of the Oban `unique` periods that
 * stop a second recovery e-mail within five minutes.
 */
export class Throttle extends Context.Service<
  Throttle,
  { readonly admit: (key: string, windowMs: number) => Effect.Effect<boolean> }
>()("@isagentready/monitoring/Throttle") {
  /** A throttle in memory, for tests. */
  static readonly memory: Layer.Layer<Throttle> = Layer.effect(
    Throttle,
    Effect.map(Ref.make<ReadonlySet<string>>(new Set()), (seen) => ({
      admit: (key) =>
        Ref.modify(seen, (keys) =>
          keys.has(key) ? [false, keys] : [true, new Set([...keys, key])],
        ),
    })),
  );
}

/** A reserved unit of the scan quota. */
export interface QuotaReservation {
  readonly id: string;
}

/**
 * The scan quota of scheduled runs: per site and global. The site Durable
 * Object reserves one unit before `scheduleSite`, confirms it when the batch
 * created a scan, and releases it otherwise. Port of
 * `RateLimit.scan_quota_preflight/4` and `scan_quota_consume/3`.
 */
export class ScanQuota extends Context.Service<
  ScanQuota,
  {
    readonly reserve: (siteId: string) => Effect.Effect<QuotaReservation, RateLimited>;
    readonly confirm: (reservation: QuotaReservation) => Effect.Effect<void>;
    readonly release: (reservation: QuotaReservation) => Effect.Effect<void>;
  }
>()("@isagentready/monitoring/ScanQuota") {
  static readonly unlimited: Layer.Layer<ScanQuota> = Layer.succeed(ScanQuota, {
    reserve: (siteId) => Effect.succeed({ id: siteId }),
    confirm: () => Effect.void,
    release: () => Effect.void,
  });
}

/**
 * The website of a URL that a person entered: the scan URL rules
 * (`Scanning.validate_scan_url/1`) and `Scanning.find_or_create_website/1`.
 * The scan pipeline owns both rules.
 */
export class WebsiteDirectory extends Context.Service<
  WebsiteDirectory,
  { readonly findOrCreate: (url: string) => Effect.Effect<WebsiteRow, InvalidInput> }
>()("@isagentready/monitoring/WebsiteDirectory") {}

/** Security signals for the error tracker. The fields hold ids only. */
export class SecurityReporter extends Context.Service<
  SecurityReporter,
  {
    /** Port of `report_membership_conflict/3`. */
    readonly membershipConflict: (input: {
      readonly accountId: string;
      readonly siteId: string;
    }) => Effect.Effect<void>;
  }
>()("@isagentready/monitoring/SecurityReporter") {
  static readonly silent: Layer.Layer<SecurityReporter> = Layer.succeed(SecurityReporter, {
    membershipConflict: () => Effect.void,
  });
}
