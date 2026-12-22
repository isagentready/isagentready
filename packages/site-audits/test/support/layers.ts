/** Test layers of the site audits: settings, Stripe, the destination check and the data layer. */
import { parseDigestKeys } from "@isagentready/db/AccessDigests";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import type { SqlBatch } from "@isagentready/db/Sql";
import * as Arr from "effect/Array";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { withDatabase } from "../../../db/test/support/layers.ts";
import { concat, hex, hmacSha256, utf8 } from "../../src/Crypto.ts";
import { CheckoutUnavailable, DestinationRefused } from "../../src/Errors.ts";
import { DestinationCheck } from "../../src/Orders.ts";
import type { ClaimedRun } from "../../src/Runs.ts";
import {
  defaultPlans,
  SiteAuditSettings,
  type SiteAuditSettingsShape,
} from "../../src/Settings.ts";
import { type CheckoutOrder, StripeCheckout } from "../../src/Stripe.ts";

export const webhookSecret = "whsec_fixture";

const ring = parseDigestKeys(
  "k1:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8,k0:HyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4",
);

export const accessKeys = Result.getOrThrow(ring);

export const settings: SiteAuditSettingsShape = {
  enabled: true,
  plans: defaultPlans,
  automaticTax: false,
  baseUrl: "https://isagentready.com",
  stripeSecretKey: Redacted.make("sk_test_fixture"),
  webhookSecrets: [Redacted.make(webhookSecret)],
  accessKeys,
};

/** A Stripe stub: one session per order, or a refusal for an order of `refuse`. */
export const stripeStub = (refuse = false): Layer.Layer<StripeCheckout> =>
  Layer.succeed(StripeCheckout, {
    create: (order: CheckoutOrder) =>
      Effect.suspend(() => {
        return refuse
          ? Effect.fail(new CheckoutUnavailable())
          : Effect.succeed({
              id: `cs_${order.id}`,
              url: `https://checkout.stripe.com/c/pay/cs_${order.id}`,
            });
      }),
  });

/** A destination check that refuses the hosts in `refused`. */
export const destinationCheck = (
  refused: ReadonlyArray<string> = [],
): Layer.Layer<DestinationCheck> =>
  Layer.succeed(DestinationCheck, {
    validate: (url: string) =>
      Arr.some(refused, (host) => Str.includes(url, host))
        ? Effect.fail(new DestinationRefused())
        : Effect.void,
  });

/** The data layer, the settings and the stubs on one fresh database. */
export const auditLayer = (
  overrides: Partial<SiteAuditSettingsShape> = {},
): Layer.Layer<
  | SiteAudits
  | SiteAuditSettings
  | StripeCheckout
  | DestinationCheck
  | SqlClient.SqlClient
  | SqlBatch
  | SecureRandom.SecureRandom
> =>
  Layer.mergeAll(
    withDatabase(SiteAudits.layer),
    Layer.succeed(SiteAuditSettings, { ...settings, ...overrides }),
    stripeStub(),
    destinationCheck(),
  );

/** A `Stripe-Signature` header for a body at a time in seconds. */
export const signature = (
  body: Uint8Array,
  timestamp: number,
  secret = webhookSecret,
): Effect.Effect<string> =>
  Effect.map(
    hmacSha256(utf8(secret), concat(utf8(`${timestamp}.`), body)),
    (digest) => `t=${timestamp},v1=${hex(digest)}`,
  );

/** JSON text of a test value. A test value always encodes. */
export const jsonText = (value: unknown): Effect.Effect<string> =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value));

/** The claim of the first attempt of a run, for the steps of that attempt. */
export const firstAttempt = (runId: string): ClaimedRun => ({ runId, generation: 0, attempt: 1 });
