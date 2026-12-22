import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { MCP_DELIVERY_LEASE_MS, McpEvents, type SubscriptionInput } from "../src/McpEvents.ts";
import { Monitoring } from "../src/Monitoring.ts";
import { Scanning } from "../src/Scanning.ts";
import { completedScan, monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.mergeAll(McpEvents.layer, Monitoring.layer, Scanning.layer));

const ownerSite = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const web = yield* website("a.example");
  const siteId = yield* monitoredSite(web.id);
  const rows =
    yield* sql`SELECT management_token_digest AS d FROM monitored_sites WHERE id = ${siteId}`;
  const digest = rows[0]?.["d"];
  return {
    siteId,
    websiteId: web.id,
    digest: digest instanceof Uint8Array ? digest : new Uint8Array(32),
  };
});

const subscription = (siteId: string, digest: Uint8Array, index: number): SubscriptionInput => ({
  id: `00000000-0000-4000-8000-${Str.padStart(12, "0")(String(index))}`,
  siteId,
  principalDigest: digest,
  eventName: "monitoring.regression",
  callbackUrl: `https://hooks.example/${index}`,
  secretCiphertext: new Uint8Array(60).fill(1),
  previousSecretCiphertext: null,
  previousSecretExpiresAt: null,
  expiresAt: 1_000_000,
  activatedAt: 0,
  verifiedAt: 0,
  expectedUpdatedAt: null,
});

describe("McpEvents subscriptions", () => {
  it.effect(
    "stores up to 64 active subscriptions, and a refresh of an active one still works",
    () =>
      Effect.gen(function* () {
        const events = yield* McpEvents;
        const { siteId, digest } = yield* ownerSite;
        for (const index of Arr.range(1, 64)) {
          yield* events.persistSubscription(subscription(siteId, digest, index));
        }
        const over = yield* Effect.flip(
          events.persistSubscription(subscription(siteId, digest, 65)),
        );
        expect(over._tag).toBe("@isagentready/db/BatchConflict");
        const stored = Option.getOrThrow(
          yield* events.getSubscription(subscription(siteId, digest, 1).id),
        );
        const refreshed = yield* events.persistSubscription({
          ...subscription(siteId, digest, 1),
          expiresAt: 2_000_000,
          expectedUpdatedAt: stored.updated_at,
        });
        expect(refreshed.expires_at).toBe(2_000_000);
        expect(yield* events.activeSubscriptions(siteId, digest)).toHaveLength(64);
        // Another token cannot revoke the subscription of the owner.
        expect(yield* events.revokeSubscription(siteId, new Uint8Array(32), refreshed.id)).toBe(
          false,
        );
        expect(yield* events.revokeSubscription(siteId, digest, refreshed.id)).toBe(true);
        expect(yield* events.activeSubscriptions(siteId, digest)).toHaveLength(63);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a subscription and hides the list when ownership expired", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const sql = yield* SqlClient.SqlClient;
      const { siteId, digest } = yield* ownerSite;
      yield* events.persistSubscription(subscription(siteId, digest, 1));
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = 0 WHERE id = ${siteId}`;
      yield* TestClock.setTime(1);
      expect(yield* events.activeSubscriptions(siteId, digest)).toEqual([]);
      const error = yield* Effect.flip(events.persistSubscription(subscription(siteId, digest, 2)));
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts the limit per token and refuses a write over a changed row", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const sql = yield* SqlClient.SqlClient;
      const { siteId, digest } = yield* ownerSite;
      // 64 active subscriptions of a replaced token do not count.
      const old = new Uint8Array(32).fill(9);
      for (const index of Arr.range(100, 163)) {
        yield* sql`INSERT INTO mcp_event_subscriptions (id, monitored_site_id, event_name, callback_url,
            principal_digest, secret_ciphertext, expires_at, activated_at, verified_at, status, inserted_at,
            updated_at)
          VALUES (${subscription(siteId, old, index).id}, ${siteId}, 'monitoring.regression',
            ${`https://old.example/${index}`}, ${old}, ${new Uint8Array(60).fill(1)}, 1000000, 0, 0, 'active', 0, 0)`;
      }
      const first = yield* events.persistSubscription(subscription(siteId, digest, 1));
      // A second request that read no row loses against the first write.
      const raced = yield* Effect.flip(events.persistSubscription(subscription(siteId, digest, 1)));
      expect(raced._tag).toBe("@isagentready/db/BatchConflict");
      const replaced = yield* events.persistSubscription({
        ...subscription(siteId, digest, 1),
        secretCiphertext: new Uint8Array(60).fill(2),
        expectedUpdatedAt: first.updated_at,
      });
      expect(replaced.secret_ciphertext).toEqual(new Uint8Array(60).fill(2));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a subscription when the owner token changed", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const { siteId } = yield* ownerSite;
      const error = yield* Effect.flip(
        events.persistSubscription(subscription(siteId, new Uint8Array(32), 1)),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );
});

describe("McpEvents deliveries", () => {
  /** A regression alert of a site with two subscriptions, one for this event. */
  const evaluated = Effect.gen(function* () {
    const events = yield* McpEvents;
    const monitoring = yield* Monitoring;
    const sql = yield* SqlClient.SqlClient;
    const { siteId, websiteId, digest } = yield* ownerSite;
    yield* events.persistSubscription(subscription(siteId, digest, 1));
    yield* events.persistSubscription({
      ...subscription(siteId, digest, 2),
      eventName: "monitoring.recovery",
    });
    const baseline = yield* completedScan(websiteId, { score: 50, at: 1_000 });
    const policy = yield* monitoring.createPolicy({
      siteId,
      expectedPolicyVersion: 0,
      requestId: "p1",
      methodologyVersion: "x",
      profile: "x",
      baselineScanId: baseline.id,
      requiredChecks: [],
      exceptions: [],
      event: null,
    });
    yield* sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
      scheduled_for, status, methodology_changed, inserted_at, updated_at)
      VALUES ('00000000-0000-4000-8000-0000000000f1', ${siteId}, ${baseline.id}, ${policy.id}, ${baseline.id},
        1000, 'awaiting_scan', 0, 0, 0)`;
    const run = Option.getOrThrow(
      yield* monitoring.getRun(siteId, "00000000-0000-4000-8000-0000000000f1"),
    );
    const stored = yield* monitoring.persistEvaluation({
      run,
      status: "evaluated",
      conclusion: "failure",
      severity: "warning",
      methodologyChanged: false,
      result: {},
      alert: {
        kind: "regression",
        eventKey: "run:f1:regression",
        payload: {},
        mcpEventName: "monitoring.regression",
      },
    });
    yield* TestClock.setTime(2_000);
    return stored.mcpDeliveries;
  });

  it.effect("an evaluation enqueues one delivery per matching subscription, claimed once", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const deliveries = yield* evaluated;
      expect(deliveries).toHaveLength(1);
      const id = deliveries[0]?.id ?? "";
      const claim = Option.getOrThrow(yield* events.claimDelivery(id));
      expect(claim.subscription.event_name).toBe("monitoring.regression");
      expect(Option.isNone(yield* events.claimDelivery(id))).toBe(true);
      yield* TestClock.adjust(MCP_DELIVERY_LEASE_MS);
      const second = Option.getOrThrow(yield* events.claimDelivery(id));
      expect(yield* events.finishDelivery(claim, "delivered")).toBe(false);
      expect(yield* events.finishDelivery(second, "failed", { revokeSubscription: true })).toBe(
        true,
      );
      expect(Option.getOrThrow(yield* events.getSubscription(second.subscription.id)).status).toBe(
        "revoked",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the subscription of a delivery that ends without a revoke", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const id = (yield* evaluated)[0]?.id ?? "";
      const claim = Option.getOrThrow(yield* events.claimDelivery(id));
      expect(yield* events.finishDelivery(claim, "failed")).toBe(true);
      expect(Option.getOrThrow(yield* events.getDelivery(id)).status).toBe("failed");
      expect(Option.getOrThrow(yield* events.getSubscription(claim.subscription.id)).status).toBe(
        "active",
      );
    }).pipe(Effect.provide(layer)),
  );
});
