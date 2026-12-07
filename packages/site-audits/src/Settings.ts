/**
 * The configuration of the site audits. The app reads it from its
 * environment and secrets and supplies it as a service. The package never
 * reads the environment.
 */
import type { DigestKeyRing } from "@isagentready/db/AccessDigests";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";

/** One one-time purchase option. Port of an entry of `@plans`. */
export interface Plan {
  readonly id: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly maxPages: number;
}

/** The default purchase options: EUR 39 for 100 pages and EUR 99 for 500 pages. */
export const defaultPlans: ReadonlyArray<Plan> = [
  { id: "standard", amountCents: 3900, currency: "eur", maxPages: 100 },
  { id: "large", amountCents: 9900, currency: "eur", maxPages: 500 },
];

export interface SiteAuditSettingsShape {
  /** `SITE_AUDITS_ENABLED`. */
  readonly enabled: boolean;
  readonly plans: ReadonlyArray<Plan>;
  /** `SITE_AUDIT_AUTOMATIC_TAX`. */
  readonly automaticTax: boolean;
  /** The public origin for the Stripe return URLs, for example `https://isagentready.com`. */
  readonly baseUrl: string;
  /** `SITE_AUDIT_STRIPE_SECRET_KEY`, or `null` when it is not set. */
  readonly stripeSecretKey: Redacted.Redacted<string> | null;
  /**
   * `SITE_AUDIT_STRIPE_WEBHOOK_SECRET`. More than one secret lets the
   * endpoint secret rotate: a signature with any of them is valid.
   */
  readonly webhookSecrets: ReadonlyArray<Redacted.Redacted<string>>;
  /**
   * The keys of the private access links (`SITE_AUDIT_ACCESS_KEYS`). This is
   * a secret of its own: no other part of the product signs with it.
   */
  readonly accessKeys: DigestKeyRing;
}

export class SiteAuditSettings extends Context.Service<SiteAuditSettings, SiteAuditSettingsShape>()(
  "@isagentready/site-audits/SiteAuditSettings",
) {}

const nonEmpty = (value: Redacted.Redacted<string> | null): boolean =>
  value !== null && Redacted.value(value) !== "";

/** `available?/0`: checkout is on, and both payment credentials are present. */
export const auditsAvailable = (settings: SiteAuditSettingsShape): boolean =>
  settings.enabled &&
  nonEmpty(settings.stripeSecretKey) &&
  Arr.some(settings.webhookSecrets, (secret) => nonEmpty(secret));
