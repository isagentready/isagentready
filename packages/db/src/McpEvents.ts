import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { BatchError, QueryError } from "./Errors.ts";
import { MAX_SUBSCRIPTIONS } from "./Monitoring.ts";
import { McpEventDeliveryRow, McpEventSubscriptionRow, MonitoringAlertRow } from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** A claim of a delivery stays valid this long. */
export const MCP_DELIVERY_LEASE_MS = 120_000;

/** The stored state of a subscription. The caller verifies the callback and encrypts the secret. */
export interface SubscriptionInput {
  /** The id of the identity: site, principal, event name and callback URL. */
  readonly id: string;
  readonly siteId: string;
  readonly principalDigest: Uint8Array;
  readonly eventName: McpEventSubscriptionRow["event_name"];
  readonly callbackUrl: string;
  readonly secretCiphertext: Uint8Array;
  readonly previousSecretCiphertext: Uint8Array | null;
  readonly previousSecretExpiresAt: number | null;
  readonly expiresAt: number;
  readonly activatedAt: number;
  readonly verifiedAt: number;
  /**
   * The `updated_at` of the row that the caller read, or `null` when no row
   * existed. A row that changed after the read fails the batch, so two
   * concurrent requests cannot lose the key of the first (`FOR UPDATE` of
   * `subscribe/3`).
   */
  readonly expectedUpdatedAt: number | null;
}

/** A claimed delivery with its subscription and alert. */
export interface McpDeliveryClaim {
  readonly delivery: McpEventDeliveryRow;
  readonly subscription: McpEventSubscriptionRow;
  readonly alert: MonitoringAlertRow;
}

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const { sql } = db;

  /**
   * The owner of the site holds a current ownership (verified or paused, not
   * expired). Port of `Auth.current_ownership?/2`. The alias of the site is `m`.
   */
  const currentOwnership = (now: number) =>
    sql`m.status IN ('verified', 'paused') AND m.ownership_expires_at > ${now}`;

  /**
   * The subscription `s` may receive events of the site `m`.
   * Port of `authorized_subscription?/3`.
   */
  const authorized = (now: number) =>
    sql`s.status = 'active' AND s.expires_at > ${now} AND ${currentOwnership(now)}
      AND s.principal_digest = m.management_token_digest`;

  /** The active, unexpired subscriptions of a principal. Port of `Events.list/2`. */
  const activeSubscriptions = (
    siteId: string,
    principalDigest: Uint8Array,
  ): Effect.Effect<ReadonlyArray<McpEventSubscriptionRow>, QueryError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      db.all(
        "mcpEvents.activeSubscriptions",
        McpEventSubscriptionRow,
        sql`SELECT s.* FROM mcp_event_subscriptions AS s
            JOIN monitored_sites AS m ON m.id = s.monitored_site_id
            WHERE s.monitored_site_id = ${siteId} AND s.principal_digest = ${principalDigest}
              AND ${authorized(now)}
            ORDER BY s.inserted_at, s.id`,
      ),
    );

  /** A subscription by id. */
  const getSubscription = (
    id: string,
  ): Effect.Effect<Option.Option<McpEventSubscriptionRow>, QueryError> =>
    db.first(
      "mcpEvents.getSubscription",
      McpEventSubscriptionRow,
      sql`SELECT * FROM mcp_event_subscriptions WHERE id = ${id}`,
    );

  /**
   * Stores a subscription in one batch: the owner still holds the token, the
   * site stays under 64 active subscriptions (a refresh of an active one
   * does not count), then the upsert. The caller verifies the callback
   * before the call. Port of `persist_subscription/6`.
   */
  const persistSubscription = (
    input: SubscriptionInput,
  ): Effect.Effect<McpEventSubscriptionRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.checkedBatch("mcpEvents.persistSubscription", [
        sql`UPDATE monitored_sites AS m SET updated_at = updated_at
            WHERE m.id = ${input.siteId} AND m.management_token_digest = ${input.principalDigest}
              AND ${currentOwnership(now)}`,
        db.assertChanged,
        sql`UPDATE batch_assertions SET ok = (
              EXISTS (SELECT 1 FROM mcp_event_subscriptions WHERE id = ${input.id}
                AND status = 'active' AND expires_at > ${now})
              OR (SELECT count(*) FROM mcp_event_subscriptions WHERE monitored_site_id = ${input.siteId}
                AND principal_digest = ${input.principalDigest}
                AND status = 'active' AND expires_at > ${now}) < ${MAX_SUBSCRIPTIONS})
            WHERE id = 1`,
        sql`INSERT INTO mcp_event_subscriptions (id, monitored_site_id, event_name, callback_url,
              principal_digest, secret_ciphertext, previous_secret_ciphertext, previous_secret_expires_at,
              expires_at, activated_at, verified_at, status, inserted_at, updated_at)
            VALUES (${input.id}, ${input.siteId}, ${input.eventName}, ${input.callbackUrl},
              ${input.principalDigest}, ${input.secretCiphertext}, ${input.previousSecretCiphertext},
              ${input.previousSecretExpiresAt}, ${input.expiresAt}, ${input.activatedAt}, ${input.verifiedAt},
              'active', ${now}, ${now})
            ON CONFLICT (id) DO UPDATE SET principal_digest = excluded.principal_digest,
              secret_ciphertext = excluded.secret_ciphertext,
              previous_secret_ciphertext = excluded.previous_secret_ciphertext,
              previous_secret_expires_at = excluded.previous_secret_expires_at,
              expires_at = excluded.expires_at, activated_at = excluded.activated_at,
              verified_at = excluded.verified_at, status = 'active', updated_at = excluded.updated_at
            WHERE mcp_event_subscriptions.updated_at IS ${input.expectedUpdatedAt}`,
        db.assertChanged,
        sql`SELECT * FROM mcp_event_subscriptions WHERE id = ${input.id}`,
      ]);
      return yield* db.decodeOne(
        "mcpEvents.persistSubscription",
        McpEventSubscriptionRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /** Revokes a subscription of a site. Port of `Events.unsubscribe/3`. */
  const revokeSubscription = (
    siteId: string,
    principalDigest: Uint8Array,
    id: string,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      // Only the current owner of the site may revoke. Port of `lock_owner!`.
      const rows = yield* db.run(
        "mcpEvents.revokeSubscription",
        sql`UPDATE mcp_event_subscriptions SET status = 'revoked', updated_at = ${now}
            WHERE id = ${id} AND monitored_site_id = ${siteId} AND status = 'active'
              AND principal_digest = ${principalDigest}
              AND EXISTS (SELECT 1 FROM monitored_sites AS m WHERE m.id = ${siteId}
                AND m.management_token_digest = ${principalDigest} AND ${currentOwnership(now)})
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /** An event delivery by id. */
  const getDelivery = (id: string): Effect.Effect<Option.Option<McpEventDeliveryRow>, QueryError> =>
    db.first(
      "mcpEvents.getDelivery",
      McpEventDeliveryRow,
      sql`SELECT * FROM mcp_event_deliveries WHERE id = ${id}`,
    );

  /**
   * Claims a pending delivery with a lease on `updated_at`. `None` means it
   * is final, another worker holds a live lease, or the subscription may no
   * longer receive events (the delivery is then `skipped`). Port of `Delivery.deliver/1`
   * without the row locks: no external call holds a lock.
   *
   * - `last`: the claim of the last attempt stores `failed` before the send.
   *   A worker that stops then leaves a final row, so no worker sends again.
   *   `finishDelivery` changes it to `delivered` after a good answer.
   * - `updatedAt`: the claim holds only for this version of the row, so a late
   *   or a second message of the sweep does nothing.
   */
  const claimDelivery = (
    id: string,
    options: { readonly last?: boolean; readonly updatedAt?: number | undefined } = {},
  ): Effect.Effect<Option.Option<McpDeliveryClaim>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const claimed = options.last === true ? "failed" : "pending";
      const seen = options.updatedAt ?? null;
      const results = yield* db.batch("mcpEvents.claimDelivery", [
        // A delivery of a subscription that may no longer receive events is skipped.
        sql`UPDATE mcp_event_deliveries SET status = 'skipped', updated_at = max(${now}, inserted_at + 1)
            WHERE id = ${id} AND status = 'pending' AND (${seen} IS NULL OR updated_at = ${seen}) AND NOT EXISTS (
              SELECT 1 FROM mcp_event_subscriptions AS s JOIN monitored_sites AS m ON m.id = s.monitored_site_id
              WHERE s.id = mcp_event_deliveries.subscription_id AND ${authorized(now)})`,
        sql`UPDATE mcp_event_deliveries SET status = ${claimed}, updated_at = max(${now}, inserted_at + 1)
            WHERE id = ${id} AND status = 'pending' AND (${seen} IS NULL OR updated_at = ${seen})
              AND (updated_at <= inserted_at OR updated_at <= ${now - MCP_DELIVERY_LEASE_MS})
            RETURNING id`,
        sql`SELECT * FROM mcp_event_deliveries WHERE id = ${id}`,
        sql`SELECT s.* FROM mcp_event_subscriptions AS s JOIN mcp_event_deliveries AS d
              ON d.subscription_id = s.id WHERE d.id = ${id}`,
        sql`SELECT a.* FROM monitoring_alerts AS a JOIN mcp_event_deliveries AS d ON d.alert_id = a.id
            WHERE d.id = ${id}`,
      ]);
      if (changed(results[1]) === 0) {
        return Option.none();
      }
      return Option.some({
        delivery: yield* db.decodeOne("mcpEvents.claimDelivery", McpEventDeliveryRow, results[2]),
        subscription: yield* db.decodeOne(
          "mcpEvents.claimDelivery",
          McpEventSubscriptionRow,
          results[3],
        ),
        alert: yield* db.decodeOne("mcpEvents.claimDelivery", MonitoringAlertRow, results[4]),
      });
    });

  /**
   * Finishes a claimed delivery when the lease still holds. A `revoke`
   * outcome also revokes the subscription in the same batch. `false` means
   * the lease was lost. Port of `finalize/2` and the revoke path.
   *
   * The row has no column for the claim, so `updated_at` of a pending row holds
   * its state:
   *
   * - Equal to `inserted_at`: no worker claimed it.
   * - After `inserted_at`: a worker claimed it at that time.
   * - Before `inserted_at`: an attempt failed, and the next one is planned. The
   *   distance to `inserted_at`, less 1 ms, is the age of the row at that time.
   *
   * So a planned attempt never has the time of a claim, and a worker with an
   * old claim cannot finish it.
   */
  const finishDelivery = (
    claim: McpDeliveryClaim,
    status: "delivered" | "failed" | "skipped" | "pending",
    options: { readonly revokeSubscription?: boolean | undefined } = {},
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { inserted_at: insertedAt } = claim.delivery;
      const updatedAt =
        status === "pending"
          ? insertedAt - Math.max(now - insertedAt, 0) - 1
          : Math.max(now, claim.delivery.updated_at + 1);
      const results = yield* db.batch("mcpEvents.finishDelivery", [
        sql`UPDATE mcp_event_deliveries SET status = ${status}, updated_at = ${updatedAt}
            WHERE id = ${claim.delivery.id} AND status = ${claim.delivery.status} AND updated_at = ${claim.delivery.updated_at}
            RETURNING id`,
        sql`UPDATE mcp_event_subscriptions SET status = 'revoked', updated_at = ${now}
            WHERE id = ${claim.subscription.id} AND changes() = 1
              AND ${options.revokeSubscription === true ? 1 : 0} = 1`,
      ]);
      return changed(results[0]) === 1;
    });

  return {
    activeSubscriptions,
    getSubscription,
    persistSubscription,
    revokeSubscription,
    getDelivery,
    claimDelivery,
    finishDelivery,
  } as const;
});

/** MCP event subscriptions and their deliveries. Port of `Monitoring.Events`. */
export class McpEvents extends Context.Service<McpEvents, Effect.Success<typeof make>>()(
  "@isagentready/db/McpEvents",
) {
  static readonly layer: Layer.Layer<McpEvents, never, DatabaseServices> = Layer.effect(
    McpEvents,
    make,
  );
}
