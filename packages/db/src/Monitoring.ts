import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Statement from "effect/sql/Statement";
import { carryChannelEmails } from "./ChannelEmails.ts";
import { endSiteEmailChanges } from "./EmailChanges.ts";
import type { BatchError, QueryError } from "./Errors.ts";
import {
  MonitoredSiteRow,
  MonitoringAlertRow,
  MonitoringChannelRow,
  MonitoringDeliveryRow,
  MonitoringOutboxRow,
  MonitoringEventRow,
  MonitoringPolicyRow,
  MonitoringRunRow,
  ScanRow,
} from "./Rows.ts";
import { changed, makeDatabase, UUID_V4_SQL, type DatabaseServices, type Row } from "./Sql.ts";
import { type InvalidEmailAddress, parseChannelTarget } from "./Addresses.ts";

/** The most channels of one site. Port of the limit of `create_channel_within_limit`. */
export const MAX_CHANNELS = 10;

/** The most active MCP subscriptions of one site. Port of `@maximum_subscriptions`. */
export const MAX_SUBSCRIPTIONS = 64;

/** A claim older than this is free again. Port of `@webhook_claim_timeout_seconds`. */
export const DELIVERY_CLAIM_TIMEOUT_MS = 120_000;

/** The marker of a claimed delivery. Port of `@webhook_claim_marker`. */
export const DELIVERY_CLAIM_MARKER = "delivery_in_progress";

/** One site event. The `(site, event_key)` index makes it idempotent. Port of `Event.insert!/5`. */
export interface EventInput {
  readonly kind: MonitoringEventRow["kind"];
  readonly eventKey: string;
  readonly data: unknown;
  readonly occurredAt: number;
}

/** The columns of a site that a flow can change. */
export type SiteChanges = Partial<
  Pick<
    MonitoredSiteRow,
    | "status"
    | "management_token_digest"
    | "ownership_token_version"
    | "ownership_method"
    | "ownership_challenge"
    | "challenge_expires_at"
    | "ownership_verified_at"
    | "ownership_checked_at"
    | "ownership_expires_at"
    | "ownership_failure_count"
    | "ownership_failed_at"
    | "schedule"
    | "next_run_at"
    | "deferred_scheduled_for"
    | "locale"
    | "access_email"
    | "access_email_digest"
    | "access_email_key"
  >
>;

/** The site columns that a snapshot can hold. */
const SNAPSHOT_COLUMNS = [
  "status",
  "management_token_digest",
  "ownership_token_version",
  "ownership_method",
  "ownership_challenge",
  "challenge_expires_at",
  "ownership_verified_at",
  "ownership_checked_at",
  "ownership_expires_at",
  "ownership_failure_count",
  "ownership_failed_at",
  "schedule",
  "next_run_at",
  "deferred_scheduled_for",
  "locale",
  "access_email",
  "access_email_digest",
  "access_email_key",
] as const satisfies ReadonlyArray<keyof SiteChanges>;

/**
 * The fields of the site row that a decision read. The compare-and-set
 * checks each of them inside the batch. Port of the snapshot of
 * `with_locked_ownership_snapshot/2` and the `FOR UPDATE` reads.
 */
export type SiteSnapshot = Pick<MonitoredSiteRow, "id" | "updated_at"> & SiteChanges;

/** A new alert of an evaluation. Port of `persist_alert_and_deliveries/4`. */
export interface AlertInput {
  readonly kind: MonitoringAlertRow["kind"];
  readonly eventKey: string;
  readonly payload: unknown;
  /** The MCP event name, for the matching subscriptions. */
  readonly mcpEventName: "monitoring.regression" | "monitoring.recovery" | null;
}

/** The result of `scheduleSite`. */
export interface ScheduledRun {
  readonly run: MonitoringRunRow;
  /** True when the batch created the scan. False when the run reuses an active scan. */
  readonly scanCreated: boolean;
  /** The outbox row of the scan start, when the batch created the scan. */
  readonly outboxId: string | null;
}

/**
 * A channel of `createChannel`. `created` is false for a replay of the same
 * request. `outboxId` names the outbox row of the confirmation e-mail of a
 * new e-mail channel.
 */
export type CreatedChannel = MonitoringChannelRow & {
  readonly created: boolean;
  readonly outboxId: string | null;
};

/** A claim of an outbox row expires after 2 minutes, so a crashed sender does not block the row. */
export const OUTBOX_LEASE_MS = 120_000;
/** The sweep stops after 5 attempts of one row. The row stays for an operator. */
export const OUTBOX_MAX_ATTEMPTS = 5;

/** A claimed delivery. The finalize calls check the claim again. */
export interface DeliveryClaim {
  readonly delivery: MonitoringDeliveryRow;
  readonly channel: MonitoringChannelRow;
  readonly alert: MonitoringAlertRow;
}

const NewDelivery = Schema.Struct({
  id: Schema.String,
  kind: MonitoringChannelRow.fields.kind,
});

export type NewDelivery = typeof NewDelivery.Type;

const McpDelivery = Schema.Struct({ id: Schema.String, subscription_id: Schema.String });

/** A delivery that the sweep sends again, with its attempts at the time of the sweep. */
const UnsentDelivery = Schema.Struct({ ...NewDelivery.fields, attempts: Schema.Int });

/**
 * An MCP delivery that the sweep sends again. `claimed` is 1 when a worker
 * claimed it before. `updated_at` is its version at the time of the sweep.
 */
const UnsentMcpDelivery = Schema.Struct({
  id: Schema.String,
  updated_at: Schema.Int,
  claimed: Schema.Literals([0, 1]),
});

/**
 * The state of a delivery that the sweep saw. A claim for the sweep holds only
 * when no worker claimed the row after it. A row with an attempt also needs an
 * insert after `insertedAfter`.
 */
export interface ResendGuard {
  readonly attempts: number;
  readonly insertedAfter: number;
}

/** The times and the limits of `unsentDeliveries`. Each time is in milliseconds. */
export interface UnsentDeliveryRules {
  /** A delivery without a claim is late when its insert is at or before this time. */
  readonly insertedBefore: number;
  /** A claim without an end is stranded when it started at or before this time. */
  readonly claimedBefore: number;
  /** A planned attempt is lost when the last attempt ended at or before this time. */
  readonly attemptedBefore: number;
  /** A claimed e-mail or webhook goes out again only when its insert is after this time. */
  readonly insertedAfter: number;
  /** The most attempts of each kind of channel. */
  readonly maxAttempts: Readonly<Record<MonitoringChannelRow["kind"], number>>;
}

const RunRef = Schema.Struct({ id: Schema.String, monitored_site_id: Schema.String });

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  /** The insert of site events. Each event key is idempotent per site. */
  /** A random UUID v4 in SQL. SQLite runs each `randomblob()` once per row. */
  const uuid = sql.literal(UUID_V4_SQL);

  const eventStatements = (
    siteId: string,
    events: ReadonlyArray<EventInput>,
    now: number,
  ): Effect.Effect<ReadonlyArray<Statement.Statement<Row>>, QueryError> =>
    Effect.forEach(events, (event) =>
      Effect.gen(function* () {
        const id = yield* random.uuidV4();
        const data = yield* db.json(event.data);
        return sql`INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data,
            occurred_at, inserted_at)
          VALUES (${id}, ${siteId}, ${event.kind}, ${event.eventKey}, ${data}, ${event.occurredAt}, ${now})
          ON CONFLICT (monitored_site_id, event_key) DO NOTHING`;
      }),
    );

  /** The compare-and-set on the fields of a snapshot. `updated_at` moves forward. */
  const siteCompareAndSet = (snapshot: SiteSnapshot, changes: SiteChanges, now: number) => {
    const conditions = [
      sql`updated_at = ${snapshot.updated_at}`,
      ...Arr.flatMap(SNAPSHOT_COLUMNS, (column) =>
        column in snapshot ? [sql`${sql(column)} IS ${snapshot[column] ?? null}`] : [],
      ),
    ];
    // Only the allowed columns. A full row is assignable to SiteChanges, so a
    // spread of the argument could overwrite `id` or `current_policy_version`.
    const allowed = Record.fromEntries(
      Arr.flatMap(SNAPSHOT_COLUMNS, (column) =>
        column in changes ? [[column, changes[column] ?? null] as const] : [],
      ),
    );
    return sql`UPDATE monitored_sites SET ${sql.update({ ...allowed, updated_at: now })}
      WHERE id = ${snapshot.id} AND ${sql.and(conditions)}`;
  };

  /**
   * The deliveries of an alert: one per verified channel and one per active
   * MCP subscription of the event, each with an assertion that none is
   * missing. Port of `persist_alert_and_deliveries/4` and
   * `Events.enqueue_alert/1`.
   */
  const alertDeliveries = (
    siteId: string,
    eventKey: string,
    mcpEventName: AlertInput["mcpEventName"],
    now: number,
  ): ReadonlyArray<Statement.Statement<Row>> => [
    // One delivery per verified channel. The id comes from SQL, one per row,
    // because the channel count has no fixed limit: the access-managed
    // e-mail channel does not count against MAX_CHANNELS.
    sql`INSERT INTO monitoring_deliveries (id, alert_id, channel_id, status, attempts, inserted_at, updated_at)
          SELECT ${uuid}, a.id, c.id, 'pending', 0, ${now}, ${now}
          FROM monitoring_channels AS c
          JOIN monitoring_alerts AS a ON a.event_key = ${eventKey}
          WHERE c.monitored_site_id = ${siteId} AND c.status = 'verified'
          ON CONFLICT (alert_id, channel_id) DO NOTHING`,
    // Without the alert (an ownership loss on a site without runs), no
    // delivery is due.
    sql`UPDATE batch_assertions SET ok = NOT EXISTS (
            SELECT 1 FROM monitoring_alerts WHERE event_key = ${eventKey}) OR (
            (SELECT count(*) FROM monitoring_deliveries AS d
              JOIN monitoring_alerts AS a ON a.id = d.alert_id
              JOIN monitoring_channels AS c ON c.id = d.channel_id
              WHERE a.event_key = ${eventKey} AND c.monitored_site_id = ${siteId}
                AND c.status = 'verified')
            = (SELECT count(*) FROM monitoring_channels
              WHERE monitored_site_id = ${siteId} AND status = 'verified'))
          WHERE id = 1`,
    sql`INSERT INTO mcp_event_deliveries (id, subscription_id, alert_id, status, inserted_at, updated_at)
          SELECT ${uuid}, s.id, a.id, 'pending', ${now}, ${now}
          FROM mcp_event_subscriptions AS s
          JOIN monitoring_alerts AS a ON a.event_key = ${eventKey}
          WHERE s.monitored_site_id = ${siteId} AND s.event_name = ${mcpEventName}
            AND s.status = 'active' AND s.expires_at > ${now}
          ON CONFLICT (subscription_id, alert_id) DO NOTHING`,
    sql`UPDATE batch_assertions SET ok = (
            (SELECT count(*) FROM mcp_event_deliveries AS d
              JOIN monitoring_alerts AS a ON a.id = d.alert_id
              JOIN mcp_event_subscriptions AS s ON s.id = d.subscription_id
              WHERE a.event_key = ${eventKey} AND s.event_name = ${mcpEventName}
                AND s.status = 'active' AND s.expires_at > ${now})
            = (SELECT count(*) FROM mcp_event_subscriptions
              WHERE monitored_site_id = ${siteId} AND event_name = ${mcpEventName}
                AND status = 'active' AND expires_at > ${now}))
          WHERE id = 1`,
  ];

  /**
   * The authorization of an action by the management token, then its
   * assertion: the site still has this token digest, and with `current`, a
   * current ownership (verified or paused, not expired). Put these
   * statements first in the batch of the action, so a token that a recovery
   * replaced after the read fails the batch. Port of `Auth.authorize/2` and
   * `Auth.authorize_current/3` inside the transaction of the action.
   */
  const authorizeManagementToken = (
    siteId: string,
    tokenDigest: Uint8Array,
    requirement: "any" | "current",
    now: number,
  ): ReadonlyArray<Statement.Statement<Row>> => [
    sql`UPDATE monitored_sites SET updated_at = updated_at
        WHERE id = ${siteId} AND management_token_digest = ${tokenDigest}
          AND ${
            requirement === "current"
              ? sql`status IN ('verified', 'paused') AND ownership_expires_at > ${now}`
              : sql`1 = 1`
          }`,
    db.assertChanged,
  ];

  // ── Sites ──────────────────────────────────────────────────────────────

  /** A site by id. */
  const getSite = (siteId: string): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError> =>
    db.first(
      "monitoring.getSite",
      MonitoredSiteRow,
      sql`SELECT * FROM monitored_sites WHERE id = ${siteId}`,
    );

  /** The site of a website. */
  const getSiteByWebsite = (
    websiteId: string,
  ): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError> =>
    db.first(
      "monitoring.getSiteByWebsite",
      MonitoredSiteRow,
      sql`SELECT * FROM monitored_sites WHERE website_id = ${websiteId}`,
    );

  /** The site of a management token digest. */
  const getSiteByTokenDigest = (
    digest: Uint8Array,
  ): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError> =>
    db.first(
      "monitoring.getSiteByTokenDigest",
      MonitoredSiteRow,
      sql`SELECT * FROM monitored_sites WHERE management_token_digest = ${digest}`,
    );

  /**
   * Creates a pending claim, or replaces a pending claim whose challenge
   * expired, in one statement. `None` means `:claim_pending` or
   * `:domain_already_monitored`: read the site to tell them apart.
   * Port of `create_or_replace_claim/4`.
   */
  const claimSite = (input: {
    readonly websiteId: string;
    readonly locale: MonitoredSiteRow["locale"];
    readonly tokenDigest: Uint8Array;
    readonly challengeExpiresAt: number;
  }): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError> =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "monitoring.claimSite",
        MonitoredSiteRow,
        sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
              ownership_token_version, challenge_expires_at, locale, inserted_at, updated_at)
            VALUES (${id}, ${input.websiteId}, 'pending', ${input.tokenDigest}, 1,
              ${input.challengeExpiresAt}, ${input.locale}, ${now}, ${now})
            ON CONFLICT (website_id) DO UPDATE SET status = 'pending',
              management_token_digest = excluded.management_token_digest,
              ownership_token_version = monitored_sites.ownership_token_version + 1,
              challenge_expires_at = excluded.challenge_expires_at, ownership_verified_at = NULL,
              ownership_checked_at = NULL, ownership_expires_at = NULL, ownership_failure_count = 0,
              ownership_failed_at = NULL,
              schedule = NULL, next_run_at = NULL, current_policy_version = 0,
              locale = excluded.locale,
              updated_at = max(excluded.updated_at, monitored_sites.updated_at + 1)
            WHERE monitored_sites.status = 'pending' AND monitored_sites.challenge_expires_at <= ${now}
            RETURNING *`,
      );
    });

  /**
   * Changes a site when every field of the snapshot is unchanged, and
   * records the events, in one batch. `BatchConflict` means the site
   * changed after the read: read again and decide again.
   * For an owned-site action, `authorization` holds the statements of
   * `MonitoringAccess.statements.authorizeOwnedSite` and runs before the
   * update so authorization checks the pre-change row. `after` runs after the
   * update in the same atomic batch.
   * Port of `update_site/3`, `activate_site/2`, `verify_locked_ownership/2`,
   * `record_exact_proof_failure` and `confirm_recovery_transaction/2`.
   */
  const changeSite = (
    snapshot: SiteSnapshot,
    changes: SiteChanges,
    events: ReadonlyArray<EventInput> = [],
    authorization: ReadonlyArray<Statement.Statement<Row>> = [],
    after: ReadonlyArray<Statement.Statement<Row>> = [],
  ): Effect.Effect<MonitoredSiteRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const eventInserts = yield* eventStatements(snapshot.id, events, now);
      const results = yield* db.checkedBatch("monitoring.changeSite", [
        ...authorization,
        siteCompareAndSet(snapshot, changes, Math.max(now, snapshot.updated_at + 1)),
        db.assertChanged,
        ...eventInserts,
        ...after,
        sql`SELECT * FROM monitored_sites WHERE id = ${snapshot.id}`,
      ]);
      return yield* db.decodeOne(
        "monitoring.changeSite",
        MonitoredSiteRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /**
   * Records a lost ownership, after the third failed check or after an
   * expiry without a new proof: the site change, the `ownership_lost`
   * event, and an alert on the latest run of the site with
   * its deliveries, in one batch. A site without runs gets no alert. The
   * batch adds `run_id` and `observed_at` to the alert payload. Port of
   * `record_exact_proof_failure/3` and `create_ownership_lost_alert/3`.
   * `BatchConflict` means the site changed after the read, or it already
   * lost its ownership.
   */
  const markOwnershipLost = (input: {
    readonly snapshot: SiteSnapshot;
    readonly changes: SiteChanges;
    readonly event: EventInput;
    readonly alert: { readonly eventKey: string; readonly payload: unknown };
  }): Effect.Effect<
    { readonly site: MonitoredSiteRow; readonly deliveries: ReadonlyArray<NewDelivery> },
    BatchError
  > =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const siteId = input.snapshot.id;
      const events = yield* eventStatements(siteId, [input.event], now);
      const alertId = yield* random.uuidV4();
      const payload = yield* db.json(input.alert.payload);
      const observedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
      const results = yield* db.checkedBatch("monitoring.markOwnershipLost", [
        // Elixir records the event and the alert only when the status changes.
        // A site that lost its ownership before gets the change through
        // `changeSite`, without an event.
        sql`UPDATE batch_assertions SET ok = EXISTS (SELECT 1 FROM monitored_sites
              WHERE id = ${siteId} AND status <> 'ownership_lost')
            WHERE id = 1`,
        siteCompareAndSet(
          input.snapshot,
          input.changes,
          Math.max(now, input.snapshot.updated_at + 1),
        ),
        db.assertChanged,
        ...events,
        sql`INSERT INTO monitoring_alerts (id, run_id, kind, event_key, payload, inserted_at, updated_at)
            SELECT ${alertId}, r.id, 'ownership_lost', ${input.alert.eventKey},
              json_set(${payload}, '$.run_id', r.id, '$.observed_at', ${observedAt}), ${now}, ${now}
            FROM monitoring_runs AS r WHERE r.monitored_site_id = ${siteId}
            ORDER BY r.inserted_at DESC, r.id DESC LIMIT 1
            ON CONFLICT DO NOTHING`,
        ...alertDeliveries(siteId, input.alert.eventKey, null, now),
        sql`SELECT * FROM monitored_sites WHERE id = ${siteId}`,
        sql`SELECT d.id, c.kind FROM monitoring_deliveries AS d
            JOIN monitoring_alerts AS a ON a.id = d.alert_id
            JOIN monitoring_channels AS c ON c.id = d.channel_id
            WHERE a.event_key = ${input.alert.eventKey} AND d.status = 'pending' ORDER BY d.id`,
      ]);
      return {
        site: yield* db.decodeOne(
          "monitoring.markOwnershipLost",
          MonitoredSiteRow,
          results[results.length - 2],
        ),
        deliveries: yield* db.decodeAll(
          "monitoring.markOwnershipLost",
          NewDelivery,
          results[results.length - 1],
        ),
      };
    });

  /**
   * Replaces the management credential of a recovered site, in one batch.
   * The site must still be verified with a current ownership and a verified
   * e-mail channel, and the stored token version must be the version of the
   * recovery link. The unsent confirmation e-mails move to the new version.
   * Port of `confirm_recovery_transaction/2`. The caller
   * computes the changes (`recovery_credential_attrs/3`).
   */
  const confirmRecovery = (
    snapshot: SiteSnapshot,
    /** The token version of the recovery link. */
    version: number,
    changes: SiteChanges,
  ): Effect.Effect<MonitoredSiteRow, BatchError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      changeSite(
        { ...snapshot, status: "verified", ownership_token_version: version },
        changes,
        [],
        [
          sql`UPDATE batch_assertions SET ok = EXISTS (
                SELECT 1 FROM monitored_sites AS s WHERE s.id = ${snapshot.id}
                  AND s.ownership_expires_at > ${now} AND EXISTS (
                    SELECT 1 FROM monitoring_channels WHERE monitored_site_id = s.id
                      AND kind = 'email' AND status = 'verified'))
              WHERE id = 1`,
        ],
        [carryChannelEmails(sql, snapshot.id, now), endSiteEmailChanges(sql, snapshot.id, now)],
      ),
    );

  /**
   * Deletes a site with its pending setups. The cascade removes the child
   * rows, and the event trigger allows the cascade. Port of `delete_site/1`.
   * `authorization` holds the statements of
   * `MonitoringAccess.statements.authorizeOwnedSite` for `delete_owned_site/3`.
   */
  const deleteSite = (
    siteId: string,
    authorization: ReadonlyArray<Statement.Statement<Row>> = [],
  ): Effect.Effect<boolean, BatchError> =>
    Effect.gen(function* () {
      const results = yield* db.checkedBatch("monitoring.deleteSite", [
        ...authorization,
        sql`DELETE FROM monitoring_pending_setups WHERE website_id =
              (SELECT website_id FROM monitored_sites WHERE id = ${siteId})`,
        sql`DELETE FROM monitored_sites WHERE id = ${siteId} RETURNING id`,
      ]);
      return changed(Arr.last(results).pipe(Option.getOrUndefined)) === 1;
    });

  // ── Policies ───────────────────────────────────────────────────────────

  /**
   * Stores the next policy version in one batch: a compare-and-set on the
   * site (verified, ownership current, expected version), the policy insert
   * (idempotent by request id), the version step only when the insert added
   * a row, and the event. Port of `create_policy/3` and `insert_policy`.
   */
  const createPolicy = (input: {
    readonly siteId: string;
    readonly expectedPolicyVersion: number;
    readonly requestId: string;
    readonly methodologyVersion: string;
    readonly profile: string;
    readonly baselineScanId: string;
    readonly requiredChecks: ReadonlyArray<unknown>;
    readonly exceptions: ReadonlyArray<unknown>;
    readonly event: EventInput | null;
    /** The statements of `authorizeOwnedSite` for `create_owned_policy/4`. */
    readonly authorization?: ReadonlyArray<Statement.Statement<Row>> | undefined;
  }): Effect.Effect<MonitoringPolicyRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const required = yield* db.json(input.requiredChecks);
      const exceptions = yield* db.json(input.exceptions);
      const events = yield* eventStatements(
        input.siteId,
        input.event === null ? [] : [input.event],
        now,
      );
      const sameRequest = sql`EXISTS (SELECT 1 FROM monitoring_policies
        WHERE monitored_site_id = ${input.siteId} AND request_id = ${input.requestId})`;
      const results = yield* db.checkedBatch("monitoring.createPolicy", [
        ...(input.authorization ?? []),
        sql`UPDATE monitored_sites SET updated_at = max(updated_at + 1, ${now})
            WHERE id = ${input.siteId} AND status = 'verified' AND ownership_expires_at > ${now}
              -- A replay of the same request passes after a concurrent first write.
              AND (current_policy_version = ${input.expectedPolicyVersion} OR ${sameRequest})`,
        db.assertChanged,
        sql`INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id, schema_version,
              methodology_version, profile, baseline_scan_id, required_checks, exceptions,
              inserted_at, updated_at)
            SELECT ${id}, m.id, m.current_policy_version + 1, ${input.requestId}, '1',
              ${input.methodologyVersion}, ${input.profile}, ${input.baselineScanId}, ${required},
              ${exceptions}, ${now}, ${now}
            FROM monitored_sites AS m
            WHERE m.id = ${input.siteId}
              AND EXISTS (SELECT 1 FROM scans AS b WHERE b.id = ${input.baselineScanId}
                AND b.website_id = m.website_id AND b.status = 'completed')
              AND NOT ${sameRequest}`,
        // A new policy, or a replay of the same request. A baseline of another website fails here.
        sql`UPDATE batch_assertions SET ok = (changes() = 1 OR ${sameRequest}) WHERE id = 1`,
        sql`UPDATE monitored_sites SET current_policy_version = current_policy_version + 1
            WHERE id = ${input.siteId} AND EXISTS (SELECT 1 FROM monitoring_policies WHERE monitored_site_id = ${input.siteId}
                AND request_id = ${input.requestId} AND version = current_policy_version + 1)`,
        ...events,
        sql`SELECT * FROM monitoring_policies WHERE monitored_site_id = ${input.siteId}
              AND request_id = ${input.requestId}`,
      ]);
      return yield* db.decodeOne(
        "monitoring.createPolicy",
        MonitoringPolicyRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /** Port of `current_policy/1`. */
  const currentPolicy = (
    siteId: string,
  ): Effect.Effect<Option.Option<MonitoringPolicyRow>, QueryError> =>
    db.first(
      "monitoring.currentPolicy",
      MonitoringPolicyRow,
      sql`SELECT p.* FROM monitoring_policies AS p JOIN monitored_sites AS m
            ON m.id = p.monitored_site_id AND m.current_policy_version = p.version
          WHERE m.id = ${siteId}`,
    );

  /** Port of `policy_by_request/2`. */
  const policyByRequest = (
    siteId: string,
    requestId: string,
  ): Effect.Effect<Option.Option<MonitoringPolicyRow>, QueryError> =>
    db.first(
      "monitoring.policyByRequest",
      MonitoringPolicyRow,
      sql`SELECT * FROM monitoring_policies WHERE monitored_site_id = ${siteId} AND request_id = ${requestId}`,
    );

  /** A policy version of a site by id. The run of a site names its policy. */
  const getPolicy = (
    siteId: string,
    policyId: string,
  ): Effect.Effect<Option.Option<MonitoringPolicyRow>, QueryError> =>
    db.first(
      "monitoring.getPolicy",
      MonitoringPolicyRow,
      sql`SELECT * FROM monitoring_policies WHERE id = ${policyId} AND monitored_site_id = ${siteId}`,
    );

  /**
   * The completed scans of a website that can be a baseline: a headline
   * score or a stable-core score, newest first. Port of `RecommendedBaseline.eligible/2`.
   */
  const baselineCandidates = (
    websiteId: string,
    methodologyVersion: string,
    limit = 20,
  ): Effect.Effect<ReadonlyArray<ScanRow>, QueryError> =>
    db.all(
      "monitoring.baselineCandidates",
      ScanRow,
      sql`SELECT * FROM scans WHERE website_id = ${websiteId} AND status = 'completed'
            AND methodology_version = ${methodologyVersion}
            AND (overall_score IS NOT NULL OR stable_core_score IS NOT NULL)
          ORDER BY completed_at DESC, id DESC LIMIT ${limit}`,
    );

  // ── Schedule ───────────────────────────────────────────────────────────

  const dueCondition = (now: number) => sql`status = 'verified' AND schedule IS NOT NULL
    AND current_policy_version > 0 AND ownership_expires_at > ${now} AND next_run_at <= ${now}`;

  /** The ids of due sites, oldest slot first. Port of `due_site_ids/1`. */
  const dueSites = (limit = 100): Effect.Effect<ReadonlyArray<MonitoredSiteRow>, QueryError> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      db.all(
        "monitoring.dueSites",
        MonitoredSiteRow,
        sql`SELECT * FROM monitored_sites WHERE ${dueCondition(now)} ORDER BY next_run_at, id LIMIT ${limit}`,
      ),
    );

  /**
   * Schedules the run of a due site in one batch: a conditional scan insert
   * when no scan is active, the run on the active scan (new or reused), and
   * a compare-and-set on `next_run_at`. A second scheduler for the same slot
   * fails with `BatchConflict`. The site Durable Object reserves the quota
   * before the call and confirms it only when `scanCreated` is true.
   * Port of `schedule_site/3` and `schedule_multi/5`.
   */
  const scheduleSite = (input: {
    readonly site: MonitoredSiteRow;
    readonly methodologyVersion: string;
    readonly nextRunAt: number;
    /**
     * A scan of the website that completed inside the scan cooldown. The run
     * uses it and the batch creates no scan. Port of the `{:reuse, scan,
     * :cooldown}` plan of `prepare_website_scan/2`.
     */
    readonly reuseScanId?: string | undefined;
    /**
     * Attach the run to the active scan of the website and create no scan.
     * Without an active scan the batch fails. Port of the `{:reuse, scan,
     * :active}` plan, which takes no quota unit.
     */
    readonly attachActiveScan?: boolean | undefined;
  }): Effect.Effect<ScheduledRun, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { site } = input;
      const scanId = yield* random.uuidV4();
      const runId = yield* random.uuidV4();
      const outboxId = yield* random.uuidV4();
      const scheduledFor = site.deferred_scheduled_for ?? site.next_run_at;
      const active = sql`status IN ('pending', 'running')`;
      const results = yield* db.checkedBatch("monitoring.scheduleSite", [
        // The slot first: a second scheduler for the same slot stops here.
        sql`UPDATE monitored_sites SET next_run_at = ${input.nextRunAt}, deferred_scheduled_for = NULL,
              updated_at = max(${now}, updated_at + 1)
            WHERE id = ${site.id} AND next_run_at IS ${site.next_run_at} AND ${dueCondition(now)}`,
        db.assertChanged,
        ...(input.reuseScanId === undefined && input.attachActiveScan !== true
          ? [
              sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at, updated_at)
                  SELECT ${scanId}, ${site.website_id}, 'pending', ${input.methodologyVersion}, ${now}, ${now}
                  WHERE NOT EXISTS (SELECT 1 FROM scans WHERE website_id = ${site.website_id} AND ${active})`,
            ]
          : []),
        sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
              scheduled_for, status, methodology_changed, inserted_at, updated_at)
            SELECT ${runId}, m.id, s.id, p.id, p.baseline_scan_id, ${scheduledFor}, 'awaiting_scan', 0,
              ${now}, ${now}
            FROM monitored_sites AS m
            JOIN monitoring_policies AS p ON p.monitored_site_id = m.id AND p.version = m.current_policy_version
            JOIN scans AS s ON s.website_id = m.website_id AND ${
              input.reuseScanId === undefined
                ? sql`s.status IN ('pending', 'running')`
                : sql`s.id = ${input.reuseScanId} AND s.status = 'completed'`
            }
            WHERE m.id = ${site.id}`,
        db.assertChanged,
        // A new scan needs its workflow; the sender uses the scan id as the instance id.
        sql`INSERT INTO monitoring_outbox (id, monitored_site_id, kind, payload, inserted_at, updated_at)
            SELECT ${outboxId}, ${site.id}, 'scan_start',
              json_object('scan_id', ${scanId}, 'run_id', ${runId}), ${now}, ${now}
            WHERE EXISTS (SELECT 1 FROM scans WHERE id = ${scanId})`,
        sql`SELECT * FROM monitoring_runs WHERE id = ${runId}`,
        sql`SELECT id FROM scans WHERE id = ${scanId}`,
      ]);
      const run = yield* db.decodeOne(
        "monitoring.scheduleSite",
        MonitoringRunRow,
        results[results.length - 2],
      );
      const scanCreated = changed(results[results.length - 1]) === 1;
      return { run, scanCreated, outboxId: scanCreated ? outboxId : null };
    });

  /**
   * Moves a due slot to a later time when the quota is exhausted, and keeps
   * the logical slot. Port of `defer_due_site/3`. `false` means the site was
   * no longer due.
   */
  const deferDueSite = (
    siteId: string,
    expectedNextRunAt: number,
    retryAt: number,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "monitoring.deferDueSite",
        sql`UPDATE monitored_sites SET deferred_scheduled_for = coalesce(deferred_scheduled_for, next_run_at),
              next_run_at = ${retryAt}, updated_at = max(${now}, updated_at + 1)
            WHERE id = ${siteId} AND next_run_at = ${expectedNextRunAt} AND ${dueCondition(now)}
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /**
   * Starts the first schedule of a verified site in one batch: the site is
   * unchanged since the read, verified with a current ownership and without
   * a schedule; its current policy exists; and its access-managed e-mail
   * channel for the access e-mail is verified. Then the schedule, the first
   * slot and the event. Port of `activate_site/3`. The caller reads first to
   * name the failed rule; `BatchConflict` means a rule failed after the read.
   * `authorization` holds the statements of
   * `MonitoringAccess.statements.authorizeOwnedSite` for `activate_owned_site/4`.
   */
  const activateSite = (input: {
    readonly snapshot: Pick<MonitoredSiteRow, "id" | "updated_at">;
    readonly schedule: NonNullable<MonitoredSiteRow["schedule"]>;
    readonly nextRunAt: number;
    readonly event: EventInput;
    readonly authorization?: ReadonlyArray<Statement.Statement<Row>> | undefined;
  }): Effect.Effect<MonitoredSiteRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const siteId = input.snapshot.id;
      const events = yield* eventStatements(siteId, [input.event], now);
      const results = yield* db.checkedBatch("monitoring.activateSite", [
        ...(input.authorization ?? []),
        sql`UPDATE monitored_sites SET schedule = ${input.schedule}, next_run_at = ${input.nextRunAt},
              deferred_scheduled_for = NULL, updated_at = max(${now}, updated_at + 1)
            WHERE id = ${siteId} AND updated_at = ${input.snapshot.updated_at} AND status = 'verified'
              AND schedule IS NULL AND ownership_expires_at > ${now}
              AND EXISTS (SELECT 1 FROM monitoring_policies AS p WHERE p.monitored_site_id = monitored_sites.id
                AND p.version = monitored_sites.current_policy_version)
              AND EXISTS (SELECT 1 FROM monitoring_channels AS c WHERE c.monitored_site_id = monitored_sites.id
                AND c.kind = 'email' AND c.status = 'verified' AND c.access_managed = 1
                AND c.target_key = monitored_sites.access_email_key AND c.verified_at IS NOT NULL)`,
        db.assertChanged,
        ...events,
        sql`SELECT * FROM monitored_sites WHERE id = ${siteId}`,
      ]);
      return yield* db.decodeOne(
        "monitoring.activateSite",
        MonitoredSiteRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  // ── Runs and alerts ────────────────────────────────────────────────────

  /** A page of runs, newest first, before an optional cursor run. Port of `list_runs/2`. */
  const listRuns = (
    siteId: string,
    options: {
      readonly limit?: number | undefined;
      readonly before?: MonitoringRunRow | undefined;
    } = {},
  ): Effect.Effect<ReadonlyArray<MonitoringRunRow>, QueryError> => {
    const before = options.before;
    const cursor =
      before === undefined
        ? sql`1 = 1`
        : sql`(inserted_at < ${before.inserted_at} OR (inserted_at = ${before.inserted_at} AND id < ${before.id}))`;
    return db.all(
      "monitoring.listRuns",
      MonitoringRunRow,
      sql`SELECT * FROM monitoring_runs WHERE monitored_site_id = ${siteId} AND ${cursor}
          ORDER BY inserted_at DESC, id DESC LIMIT ${options.limit ?? 25}`,
    );
  };

  /** Port of `get_run/2`. */
  const getRun = (
    siteId: string,
    runId: string,
  ): Effect.Effect<Option.Option<MonitoringRunRow>, QueryError> =>
    db.first(
      "monitoring.getRun",
      MonitoringRunRow,
      sql`SELECT * FROM monitoring_runs WHERE id = ${runId} AND monitored_site_id = ${siteId}`,
    );

  /** Port of `latest_run/1`. */
  const latestRun = (siteId: string): Effect.Effect<Option.Option<MonitoringRunRow>, QueryError> =>
    db.first(
      "monitoring.latestRun",
      MonitoringRunRow,
      sql`SELECT * FROM monitoring_runs WHERE monitored_site_id = ${siteId}
          ORDER BY inserted_at DESC, id DESC LIMIT 1`,
    );

  /** The newest evaluated run before a run. Port of the read of `maybe_create_alert/1`. */
  const previousEvaluatedRun = (
    run: MonitoringRunRow,
  ): Effect.Effect<Option.Option<MonitoringRunRow>, QueryError> =>
    db.first(
      "monitoring.previousEvaluatedRun",
      MonitoringRunRow,
      sql`SELECT * FROM monitoring_runs WHERE monitored_site_id = ${run.monitored_site_id}
            AND status = 'evaluated' AND (scheduled_for < ${run.scheduled_for}
              OR (scheduled_for = ${run.scheduled_for} AND id < ${run.id}))
          ORDER BY scheduled_for DESC, id DESC LIMIT 1`,
    );

  /** True when an earlier run of the site still waits. Port of `earlier_run_pending?/1`. */
  const earlierRunPending = (run: MonitoringRunRow): Effect.Effect<boolean, QueryError> =>
    Effect.map(
      db.run(
        "monitoring.earlierRunPending",
        sql`SELECT 1 FROM monitoring_runs WHERE monitored_site_id = ${run.monitored_site_id}
              AND status = 'awaiting_scan' AND (scheduled_for < ${run.scheduled_for}
                OR (scheduled_for = ${run.scheduled_for} AND id < ${run.id})) LIMIT 1`,
      ),
      Arr.isReadonlyArrayNonEmpty,
    );

  /**
   * Stores the evaluation of a waiting run, and an optional alert with its
   * channel deliveries and MCP deliveries, in one batch. The run changes
   * once. An earlier waiting run, or a second evaluation, fails the batch
   * with `BatchConflict`. The caller sends one Queue message per delivery.
   * Port of `persist_evaluation/2`, `evaluate_locked_run/3` and
   * `persist_alert_and_deliveries/4` with `Events.enqueue_alert/1`.
   */
  const persistEvaluation = (input: {
    readonly run: MonitoringRunRow;
    readonly status: "evaluated" | "scan_failed";
    readonly conclusion: NonNullable<MonitoringRunRow["conclusion"]>;
    readonly severity: NonNullable<MonitoringRunRow["severity"]>;
    readonly methodologyChanged: boolean;
    readonly result: unknown;
    readonly alert: AlertInput | null;
  }): Effect.Effect<
    {
      readonly run: MonitoringRunRow;
      readonly deliveries: ReadonlyArray<NewDelivery>;
      readonly mcpDeliveries: ReadonlyArray<typeof McpDelivery.Type>;
    },
    BatchError
  > =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { run, alert } = input;
      const result = yield* db.json(input.result);
      const alertId = yield* random.uuidV4();
      const payload = yield* db.json(alert?.payload ?? {});
      const alertStatements =
        alert === null
          ? []
          : [
              sql`INSERT INTO monitoring_alerts (id, run_id, kind, event_key, payload, inserted_at, updated_at)
                  VALUES (${alertId}, ${run.id}, ${alert.kind}, ${alert.eventKey}, ${payload}, ${now}, ${now})
                  ON CONFLICT DO NOTHING`,
              ...alertDeliveries(run.monitored_site_id, alert.eventKey, alert.mcpEventName, now),
            ];
      const eventKey = alert?.eventKey ?? null;
      const results = yield* db.checkedBatch("monitoring.persistEvaluation", [
        sql`UPDATE monitoring_runs SET status = ${input.status}, conclusion = ${input.conclusion},
              severity = ${input.severity}, methodology_changed = ${input.methodologyChanged ? 1 : 0},
              result = ${result}, evaluated_at = ${now}, updated_at = ${now}
            WHERE id = ${run.id} AND status = 'awaiting_scan' AND NOT EXISTS (
              SELECT 1 FROM monitoring_runs AS earlier WHERE earlier.monitored_site_id = ${run.monitored_site_id}
                AND earlier.status = 'awaiting_scan' AND (earlier.scheduled_for < ${run.scheduled_for}
                  OR (earlier.scheduled_for = ${run.scheduled_for} AND earlier.id < ${run.id})))`,
        db.assertChanged,
        ...alertStatements,
        sql`SELECT * FROM monitoring_runs WHERE id = ${run.id}`,
        sql`SELECT d.id, c.kind FROM monitoring_deliveries AS d
            JOIN monitoring_alerts AS a ON a.id = d.alert_id
            JOIN monitoring_channels AS c ON c.id = d.channel_id
            WHERE a.event_key = ${eventKey} AND d.status = 'pending' ORDER BY d.id`,
        sql`SELECT d.id, d.subscription_id FROM mcp_event_deliveries AS d
            JOIN monitoring_alerts AS a ON a.id = d.alert_id
            WHERE a.event_key = ${eventKey} AND d.status = 'pending' ORDER BY d.id`,
      ]);
      return {
        run: yield* db.decodeOne(
          "monitoring.persistEvaluation",
          MonitoringRunRow,
          results[results.length - 3],
        ),
        deliveries: yield* db.decodeAll(
          "monitoring.persistEvaluation",
          NewDelivery,
          results[results.length - 2],
        ),
        mcpDeliveries: yield* db.decodeAll(
          "monitoring.persistEvaluation",
          McpDelivery,
          results[results.length - 1],
        ),
      };
    });

  // ── Channels ───────────────────────────────────────────────────────────

  /** The channels of a site. */
  const channels = (
    siteId: string,
  ): Effect.Effect<ReadonlyArray<MonitoringChannelRow>, QueryError> =>
    db.all(
      "monitoring.channels",
      MonitoringChannelRow,
      sql`SELECT * FROM monitoring_channels WHERE monitored_site_id = ${siteId} ORDER BY inserted_at, id`,
    );

  /**
   * Creates a channel under the limit of 10, idempotent by request id, with
   * its event, in one batch. The event key must come from the request id,
   * because the channel id exists only after the insert. The caller checks
   * the DNS of a webhook first. `BatchConflict` means the limit was reached,
   * the ownership is not current, or the authorization failed. Port of
   * `create_channel/3`.
   */
  const createChannel = (input: {
    readonly siteId: string;
    readonly requestId: string;
    readonly kind: MonitoringChannelRow["kind"];
    readonly target: string;
    readonly accessManaged: boolean;
    readonly event: EventInput | null;
    /** The statements of an authorization (`authorizeManagementToken` or `authorizeOwnedSite`). */
    readonly authorization?: ReadonlyArray<Statement.Statement<Row>> | undefined;
  }): Effect.Effect<CreatedChannel, BatchError | InvalidEmailAddress> =>
    Effect.gen(function* () {
      const target = yield* parseChannelTarget(input.kind, input.target);
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const events = yield* eventStatements(
        input.siteId,
        input.event === null ? [] : [input.event],
        now,
      );
      const sameRequest = sql`EXISTS (SELECT 1 FROM monitoring_channels
        WHERE monitored_site_id = ${input.siteId} AND request_id = ${input.requestId})`;
      const outboxId = yield* random.uuidV4();
      const results = yield* db.checkedBatch("monitoring.createChannel", [
        ...(input.authorization ?? []),
        // Port of `validate_channel_owner/3`: a new channel needs a verified
        // site with a current ownership. A replay of the same request passes.
        sql`UPDATE batch_assertions SET ok = (${sameRequest} OR EXISTS (SELECT 1 FROM monitored_sites
              WHERE id = ${input.siteId} AND status = 'verified' AND ownership_expires_at > ${now}))
            WHERE id = 1`,
        sql`UPDATE batch_assertions SET ok = (${sameRequest} OR (SELECT count(*) FROM monitoring_channels
              WHERE monitored_site_id = ${input.siteId}) < ${MAX_CHANNELS}) WHERE id = 1`,
        sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
              secret_version, access_managed, inserted_at, updated_at)
            SELECT ${id}, ${input.siteId}, ${input.requestId}, ${input.kind}, ${target.entered}, ${target.key}, 'pending', 1,
              ${input.accessManaged ? 1 : 0}, ${now}, ${now}
            WHERE NOT ${sameRequest}`,
        // A new e-mail channel of a request needs its confirmation e-mail.
        sql`INSERT INTO monitoring_outbox (id, monitored_site_id, kind, payload, inserted_at, updated_at)
            SELECT ${outboxId}, c.monitored_site_id, 'channel_email',
              json_object('purpose', 'verification', 'channel_id', c.id, 'channel_updated_at', c.updated_at,
                'ownership_token_version', m.ownership_token_version), ${now}, ${now}
            FROM monitoring_channels AS c JOIN monitored_sites AS m ON m.id = c.monitored_site_id
            WHERE c.id = ${id} AND c.kind = 'email' AND c.access_managed = 0`,
        ...events,
        sql`SELECT * FROM monitoring_channels WHERE monitored_site_id = ${input.siteId}
              AND request_id = ${input.requestId}`,
      ]);
      const channel = yield* db.decodeOne(
        "monitoring.createChannel",
        MonitoringChannelRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
      const created = channel.id === id;
      const mailed = created && channel.kind === "email" && !channel.access_managed;
      return { ...channel, created, outboxId: mailed ? outboxId : null };
    });

  /**
   * Verifies a pending e-mail channel when its secret version still matches.
   * Port of `verify_email_channel/1`.
   */
  const verifyChannel = (
    channelId: string,
    secretVersion: number,
  ): Effect.Effect<Option.Option<MonitoringChannelRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "monitoring.verifyChannel",
        MonitoringChannelRow,
        sql`UPDATE monitoring_channels SET status = 'verified', verified_at = ${now}, updated_at = ${now}
            WHERE id = ${channelId} AND kind = 'email' AND status = 'pending'
              AND secret_version = ${secretVersion}
            RETURNING *`,
      );
    });

  /**
   * Moves a webhook channel to its next secret version and back to `pending`
   * until the receiver accepts a request under the new secret. Port of
   * `bump_webhook_secret_version/2`.
   */
  const bumpSecretVersion = (
    siteId: string,
    channelId: string,
    authorization: ReadonlyArray<Statement.Statement<Row>> = [],
  ): Effect.Effect<Option.Option<MonitoringChannelRow>, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.checkedBatch("monitoring.bumpSecretVersion", [
        ...authorization,
        sql`UPDATE monitoring_channels SET secret_version = secret_version + 1, status = 'pending',
              updated_at = ${now}
            WHERE id = ${channelId} AND monitored_site_id = ${siteId} AND kind = 'webhook'
            RETURNING *`,
      ]);
      const rows = Arr.last(results).pipe(Option.getOrElse(() => []));
      return Arr.isReadonlyArrayEmpty(rows)
        ? Option.none()
        : Option.some(
            yield* db.decodeOne("monitoring.bumpSecretVersion", MonitoringChannelRow, rows),
          );
    });

  /**
   * Records the result of the signed verification request of a pending
   * webhook channel, while its secret version is still the version that the
   * request used. Port of `verify_webhook_channel/3`: a 2xx answer verifies,
   * a 410 answer disables.
   */
  const settleWebhookChannel = (
    channelId: string,
    secretVersion: number,
    status: "verified" | "disabled",
  ): Effect.Effect<Option.Option<MonitoringChannelRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "monitoring.settleWebhookChannel",
        MonitoringChannelRow,
        sql`UPDATE monitoring_channels SET status = ${status},
              verified_at = CASE WHEN ${status} = 'verified' THEN ${now} ELSE verified_at END,
              updated_at = ${now}
            WHERE id = ${channelId} AND kind = 'webhook' AND status = 'pending'
              AND secret_version = ${secretVersion}
            RETURNING *`,
      );
    });

  /** Deletes a channel and records the event. Port of `delete_cast_channel/2`. */
  const deleteChannel = (
    siteId: string,
    channelId: string,
    event: EventInput | null,
    authorization: ReadonlyArray<Statement.Statement<Row>> = [],
  ): Effect.Effect<void, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const events = yield* eventStatements(siteId, event === null ? [] : [event], now);
      yield* db.checkedBatch("monitoring.deleteChannel", [
        ...authorization,
        sql`DELETE FROM monitoring_channels WHERE id = ${channelId} AND monitored_site_id = ${siteId}`,
        db.assertChanged,
        ...events,
      ]);
    });

  // ── Deliveries ─────────────────────────────────────────────────────────

  /** A channel delivery by id. */
  const getDelivery = (
    deliveryId: string,
  ): Effect.Effect<Option.Option<MonitoringDeliveryRow>, QueryError> =>
    db.first(
      "monitoring.getDelivery",
      MonitoringDeliveryRow,
      sql`SELECT * FROM monitoring_deliveries WHERE id = ${deliveryId}`,
    );

  /**
   * Claims a pending delivery of a verified channel: one attempt more and
   * the claim marker, unless a live claim exists. A delivery of a channel
   * that is no longer verified fails here. `None` means nothing to send now.
   * The send happens outside the database; `finishDelivery` checks the claim.
   * With a `resend` guard, the claim also needs the state that the sweep saw,
   * so a late or a second message of the sweep takes no attempt.
   * Port of `claim_webhook_delivery/1`, `locked_delivery/2` and `deliver_email/1`.
   */
  const claimDelivery = (
    deliveryId: string,
    kind: MonitoringChannelRow["kind"],
    resend: ResendGuard | null = null,
  ): Effect.Effect<Option.Option<DeliveryClaim>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const guard =
        resend === null
          ? sql`1 = 1`
          : sql`attempts = ${resend.attempts} AND (attempts = 0 OR inserted_at > ${resend.insertedAfter})`;
      const results = yield* db.batch("monitoring.claimDelivery", [
        sql`UPDATE monitoring_deliveries SET status = 'failed', last_error = 'channel_not_verified',
              updated_at = ${now}
            WHERE id = ${deliveryId} AND status = 'pending' AND EXISTS (SELECT 1 FROM monitoring_channels AS c
              WHERE c.id = monitoring_deliveries.channel_id AND c.kind = ${kind} AND c.status <> 'verified')`,
        sql`UPDATE monitoring_deliveries SET attempts = attempts + 1, last_error = ${DELIVERY_CLAIM_MARKER},
              updated_at = ${now}
            WHERE id = ${deliveryId} AND status = 'pending' AND ${guard}
              AND NOT (last_error IS ${DELIVERY_CLAIM_MARKER} AND updated_at > ${now - DELIVERY_CLAIM_TIMEOUT_MS})
              AND EXISTS (SELECT 1 FROM monitoring_channels AS c WHERE c.id = monitoring_deliveries.channel_id
                AND c.kind = ${kind} AND c.status = 'verified')
            RETURNING id`,
        sql`SELECT * FROM monitoring_deliveries WHERE id = ${deliveryId}`,
        sql`SELECT c.* FROM monitoring_channels AS c JOIN monitoring_deliveries AS d ON d.channel_id = c.id
            WHERE d.id = ${deliveryId}`,
        sql`SELECT a.* FROM monitoring_alerts AS a JOIN monitoring_deliveries AS d ON d.alert_id = a.id
            WHERE d.id = ${deliveryId}`,
      ]);
      if (changed(results[1]) === 0) {
        return Option.none();
      }
      return Option.some({
        delivery: yield* db.decodeOne(
          "monitoring.claimDelivery",
          MonitoringDeliveryRow,
          results[2],
        ),
        channel: yield* db.decodeOne("monitoring.claimDelivery", MonitoringChannelRow, results[3]),
        alert: yield* db.decodeOne("monitoring.claimDelivery", MonitoringAlertRow, results[4]),
      });
    });

  /**
   * Finishes a claimed delivery when the claim still holds: the same attempt
   * count and the marker. With `disableChannel`, the channel is disabled in
   * the same batch, only when the claim held. Port of `finalize_claimed_webhook`,
   * `retry_claimed_webhook` and `disable_claimed_webhook`. `false` means the
   * claim was lost, and the call changed nothing.
   */
  const finishDelivery = (
    claim: DeliveryClaim,
    outcome:
      | { readonly status: "delivered" }
      | {
          readonly status: "failed";
          readonly error: string;
          readonly disableChannel?: boolean | undefined;
        }
      | { readonly status: "retry"; readonly error: string },
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { delivery } = claim;
      const status = outcome.status === "retry" ? "pending" : outcome.status;
      const error = outcome.status === "delivered" ? null : outcome.error;
      const results = yield* db.batch("monitoring.finishDelivery", [
        sql`UPDATE monitoring_deliveries SET status = ${status}, last_error = ${error},
              delivered_at = ${outcome.status === "delivered" ? now : null}, updated_at = ${now}
            WHERE id = ${delivery.id} AND status = 'pending' AND attempts = ${delivery.attempts}
              AND last_error IS ${DELIVERY_CLAIM_MARKER}
            RETURNING id`,
        sql`UPDATE monitoring_channels SET status = 'disabled', updated_at = ${now}
            WHERE id = ${claim.channel.id} AND changes() = 1
              AND ${outcome.status === "failed" && outcome.disableChannel === true ? 1 : 0} = 1`,
      ]);
      return changed(results[0]) === 1;
    });

  // ── Events and dashboard ───────────────────────────────────────────────

  /** The newest events of a site (`10_monitoring_dashboard.sql`, `dashboard_events`). */
  const events = (
    siteId: string,
    limit = 25,
  ): Effect.Effect<ReadonlyArray<MonitoringEventRow>, QueryError> =>
    db.all(
      "monitoring.events",
      MonitoringEventRow,
      sql`SELECT * FROM monitoring_events WHERE monitored_site_id = ${siteId}
          ORDER BY occurred_at DESC, inserted_at DESC, id DESC LIMIT ${limit}`,
    );

  /** The newest `schedule_updated` event of a site. The number of other events does not matter. */
  const latestScheduleEvent = (
    siteId: string,
  ): Effect.Effect<Option.Option<MonitoringEventRow>, QueryError> =>
    db.first(
      "monitoring.latestScheduleEvent",
      MonitoringEventRow,
      sql`SELECT * FROM monitoring_events
          WHERE monitored_site_id = ${siteId} AND kind = 'schedule_updated'
          ORDER BY occurred_at DESC, inserted_at DESC, id DESC LIMIT 1`,
    );

  /** The alerts of runs, with one JSON parameter. Port of `DashboardSnapshot.load_alerts/3`. */
  const alertsForRuns = (
    siteId: string,
    runIds: ReadonlyArray<string>,
    limit = 200,
  ): Effect.Effect<ReadonlyArray<MonitoringAlertRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(runIds)) {
        return [];
      }
      const list = yield* db.json(runIds);
      return yield* db.all(
        "monitoring.alertsForRuns",
        MonitoringAlertRow,
        sql`SELECT a.* FROM monitoring_alerts AS a
            JOIN monitoring_runs AS r ON r.id = a.run_id AND r.monitored_site_id = ${siteId}
            WHERE a.run_id IN (SELECT value FROM json_each(${list}))
            ORDER BY a.inserted_at DESC, a.id DESC LIMIT ${limit}`,
      );
    });

  /** The deliveries of alerts, with one JSON parameter. Port of `DashboardSnapshot.load_deliveries/1`. */
  const deliveriesForAlerts = (
    siteId: string,
    alertIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<MonitoringDeliveryRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(alertIds)) {
        return [];
      }
      const list = yield* db.json(alertIds);
      return yield* db.all(
        "monitoring.deliveriesForAlerts",
        MonitoringDeliveryRow,
        sql`SELECT d.* FROM monitoring_deliveries AS d
            JOIN monitoring_channels AS c ON c.id = d.channel_id AND c.monitored_site_id = ${siteId}
            WHERE d.alert_id IN (SELECT value FROM json_each(${list}))
            ORDER BY d.inserted_at DESC, d.id DESC`,
      );
    });

  /**
   * The latest run of each site that an account owns. Port of
   * `Accounts.latest_runs_by_site/1`, scoped to the account.
   */
  const latestRunsForAccount = (
    accountId: string,
  ): Effect.Effect<ReadonlyMap<string, MonitoringRunRow>, QueryError> =>
    Effect.map(
      db.all(
        "monitoring.latestRunsForAccount",
        MonitoringRunRow,
        sql`SELECT r.* FROM monitoring_memberships AS m
            JOIN monitoring_runs AS r ON r.id = (SELECT x.id FROM monitoring_runs AS x
              WHERE x.monitored_site_id = m.monitored_site_id ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1)
            WHERE m.account_id = ${accountId}`,
      ),
      (rows) => new Map(Arr.map(rows, (run) => [run.monitored_site_id, run])),
    );

  /**
   * The runs that wait for a scan that has ended, oldest slot first, for the
   * evaluation sweeper. Each item names the site, so the sweeper can send
   * the message of `evaluateRun`.
   */
  const awaitingRuns = (
    limit = 100,
  ): Effect.Effect<ReadonlyArray<{ readonly id: string; readonly siteId: string }>, QueryError> =>
    Effect.map(
      db.all(
        "monitoring.awaitingRuns",
        RunRef,
        sql`SELECT r.id, r.monitored_site_id FROM monitoring_runs AS r JOIN scans AS s ON s.id = r.scan_id
            WHERE r.status = 'awaiting_scan' AND s.status IN ('completed', 'failed', 'canceled')
            ORDER BY r.scheduled_for, r.id LIMIT ${limit}`,
      ),
      Arr.map((row) => ({ id: row.id, siteId: row.monitored_site_id })),
    );

  /**
   * The deliveries of a run that no worker claimed yet: e-mail and webhook
   * deliveries without an attempt, and MCP deliveries without a claim. A
   * repeated evaluation message sends them again, so a message that was
   * lost after the evaluation batch does not leave them pending. Port of the
   * jobs that `persist_evaluation/2` inserts in its transaction.
   */
  const unsentDeliveriesOfRun = (
    runId: string,
  ): Effect.Effect<
    {
      readonly deliveries: ReadonlyArray<NewDelivery>;
      readonly mcpDeliveries: ReadonlyArray<typeof McpDelivery.Type>;
    },
    QueryError
  > =>
    Effect.gen(function* () {
      const results = yield* db.batch("monitoring.unsentDeliveriesOfRun", [
        sql`SELECT d.id, c.kind FROM monitoring_deliveries AS d
            JOIN monitoring_alerts AS a ON a.id = d.alert_id
            JOIN monitoring_channels AS c ON c.id = d.channel_id
            WHERE a.run_id = ${runId} AND d.status = 'pending' AND d.attempts = 0
            ORDER BY d.id`,
        sql`SELECT d.id, d.subscription_id FROM mcp_event_deliveries AS d
            JOIN monitoring_alerts AS a ON a.id = d.alert_id
            WHERE a.run_id = ${runId} AND d.status = 'pending' AND d.updated_at = d.inserted_at
            ORDER BY d.id`,
      ]);
      return {
        deliveries: yield* db.decodeAll(
          "monitoring.unsentDeliveriesOfRun",
          NewDelivery,
          results[0],
        ),
        mcpDeliveries: yield* db.decodeAll(
          "monitoring.unsentDeliveriesOfRun",
          McpDelivery,
          results[1],
        ),
      };
    });

  /**
   * The pending alert deliveries that no queue message serves any more, oldest
   * first, for the five-minute sweep:
   *
   * - No worker claimed the delivery. The queue send after `persistEvaluation`
   *   or `markOwnershipLost` failed.
   * - A worker claimed the delivery and stopped before the end.
   * - An attempt failed, and the message of the next attempt was lost.
   *
   * An e-mail or a webhook of the last two kinds has attempts left and an
   * insert after `insertedAfter`. The states of an MCP delivery are in
   * `McpEvents.finishDelivery`.
   */
  const unsentDeliveries = (
    rules: UnsentDeliveryRules,
    limit = 100,
  ): Effect.Effect<
    {
      readonly deliveries: ReadonlyArray<typeof UnsentDelivery.Type>;
      readonly mcpDeliveries: ReadonlyArray<typeof UnsentMcpDelivery.Type>;
    },
    QueryError
  > =>
    Effect.gen(function* () {
      const results = yield* db.batch("monitoring.unsentDeliveries", [
        sql`SELECT d.id, c.kind, d.attempts FROM monitoring_deliveries AS d
            JOIN monitoring_channels AS c ON c.id = d.channel_id
            WHERE d.status = 'pending' AND ((d.attempts = 0 AND d.inserted_at <= ${rules.insertedBefore})
              OR (d.attempts > 0 AND d.inserted_at > ${rules.insertedAfter}
                AND d.attempts < CASE c.kind WHEN 'email' THEN ${rules.maxAttempts.email}
                  ELSE ${rules.maxAttempts.webhook} END
                AND d.updated_at <= CASE WHEN d.last_error IS ${DELIVERY_CLAIM_MARKER}
                  THEN ${rules.claimedBefore} ELSE ${rules.attemptedBefore} END))
            ORDER BY d.inserted_at, d.id LIMIT ${limit}`,
        sql`SELECT d.id, d.updated_at, d.updated_at <> d.inserted_at AS claimed
            FROM mcp_event_deliveries AS d
            WHERE d.status = 'pending' AND (
              (d.updated_at = d.inserted_at AND d.inserted_at <= ${rules.insertedBefore})
              OR (d.updated_at > d.inserted_at AND d.updated_at <= ${rules.claimedBefore})
              OR (d.updated_at < d.inserted_at
                AND 2 * d.inserted_at - d.updated_at - 1 <= ${rules.attemptedBefore}))
            ORDER BY d.inserted_at, d.id LIMIT ${limit}`,
      ]);
      return {
        deliveries: yield* db.decodeAll("monitoring.unsentDeliveries", UnsentDelivery, results[0]),
        mcpDeliveries: yield* db.decodeAll(
          "monitoring.unsentDeliveries",
          UnsentMcpDelivery,
          results[1],
        ),
      };
    });

  /**
   * The outbox rows that are still unsent at `before` and that no sender
   * holds, oldest first, for the sweep. A row with 5 attempts stays out.
   */
  const unsentOutbox = (
    before: number,
    limit = 100,
  ): Effect.Effect<ReadonlyArray<MonitoringOutboxRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.all(
        "monitoring.unsentOutbox",
        MonitoringOutboxRow,
        sql`SELECT * FROM monitoring_outbox WHERE sent_at IS NULL AND inserted_at <= ${before}
              AND attempts < ${OUTBOX_MAX_ATTEMPTS}
              AND (claimed_at IS NULL OR claimed_at <= ${now - OUTBOX_LEASE_MS})
            ORDER BY inserted_at, id LIMIT ${limit}`,
      );
    });

  /**
   * Claims an unsent outbox row for one sender. `None` when it is sent or held,
   * and for a confirmation e-mail also after `OUTBOX_MAX_ATTEMPTS`.
   * `snapshot_attempts` counts the attempts of the senders that save the
   * confirmation before they send. The claim removes a count that is not equal
   * to `attempts`: an older sender had the row. A payload without space for the
   * count stays the same. The limit of 1000 characters leaves space for a
   * longer token version.
   */
  const claimOutbox = (id: string): Effect.Effect<Option.Option<MonitoringOutboxRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "monitoring.claimOutbox",
        sql`UPDATE monitoring_outbox SET attempts = attempts + 1, claimed_at = ${now}, updated_at = ${now},
              payload = CASE
                WHEN kind <> 'channel_email' THEN payload
                WHEN length(json_set(payload, '$.snapshot_attempts', attempts + 1)) <= 1000
                  AND (json_extract(payload, '$.snapshot_attempts') = attempts
                      AND json_type(payload, '$.snapshot_attempts') = 'integer'
                    OR attempts = 0 AND json_type(payload, '$.snapshot_attempts') IS NULL)
                THEN json_set(payload, '$.snapshot_attempts', attempts + 1)
                ELSE json_remove(payload, '$.snapshot_attempts') END
            WHERE id = ${id} AND sent_at IS NULL
              AND (kind <> 'channel_email' OR attempts < ${OUTBOX_MAX_ATTEMPTS})
              AND (claimed_at IS NULL OR claimed_at <= ${now - OUTBOX_LEASE_MS})
            RETURNING *`,
      );
      return Arr.head(yield* db.decodeAll("monitoring.claimOutbox", MonitoringOutboxRow, rows));
    });

  /**
   * Saves the unsigned confirmation before the first provider call for this
   * claim. The saved digest protects each later attempt, so the count of the
   * attempts goes away.
   */
  const saveConfirmation = (
    row: MonitoringOutboxRow,
    confirmation: unknown,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const encoded = yield* db.json(confirmation);
      const rows = yield* db.run(
        "monitoring.saveConfirmation",
        sql`UPDATE monitoring_outbox SET payload = json_insert(
              json_remove(payload, '$.snapshot_attempts'), '$.confirmation', json(${encoded}))
            WHERE id = ${row.id} AND kind = 'channel_email' AND attempts = ${row.attempts}
              AND claimed_at IS NOT NULL AND sent_at IS NULL AND json_type(payload, '$.confirmation') IS NULL
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /**
   * Ends a claimed confirmation e-mail that is stale at the given token
   * version. When a recovery moved the row to another version after the read,
   * the row stays open, and the sender gets it to decide again. `None` means
   * that the row ended or that another sender has it.
   */
  const retireOutbox = (
    row: MonitoringOutboxRow,
    version: number,
  ): Effect.Effect<Option.Option<MonitoringOutboxRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("monitoring.retireOutbox", [
        sql`UPDATE monitoring_outbox SET claimed_at = NULL, updated_at = ${now}, sent_at = ${now}
            WHERE id = ${row.id} AND sent_at IS NULL AND attempts = ${row.attempts}
              AND json_extract(payload, '$.ownership_token_version') = ${version}`,
        sql`SELECT * FROM monitoring_outbox
            WHERE id = ${row.id} AND sent_at IS NULL AND attempts = ${row.attempts}`,
      ]);
      return Arr.head(
        yield* db.decodeAll("monitoring.retireOutbox", MonitoringOutboxRow, results[1]),
      );
    });

  /** Marks a claimed row sent (`sent`), or frees it for the sweep after a failed send. */
  const finishOutbox = (
    id: string,
    outcome: "sent" | "failed",
    attempt?: number,
  ): Effect.Effect<void, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* db.run(
        "monitoring.finishOutbox",
        sql`UPDATE monitoring_outbox SET claimed_at = NULL, updated_at = ${now},
              sent_at = ${outcome === "sent" ? now : null}
            WHERE id = ${id} AND sent_at IS NULL AND (${attempt ?? null} IS NULL OR attempts = ${attempt ?? null})`,
      );
    });

  /**
   * The sites whose alarm is late at `before`. A Durable Object alarm that a
   * lost call never set leaves such a site:
   *
   * - A verified site with a due slot.
   * - A verified site in its recheck window (`recheckWindowMs` before the
   *   ownership expiry) without a recent check.
   * - A verified or paused site whose ownership expired `expiryGraceMs` ago.
   *
   * The site that waits longest comes first, so the limit hides no kind of
   * late site behind another kind. The alarm of a slot has a jitter, so a due
   * slot is not always late. It sorts as if it had the longest jitter
   * (`slotJitterMs`). So a slot that is not late yet comes after each expiry and
   * each recheck that is late. The place of a late slot in the order can be
   * wrong by that jitter at most.
   */
  const lateSites = (
    before: number,
    {
      recheckWindowMs,
      recheckIntervalMs,
      expiryGraceMs,
      slotJitterMs,
    }: {
      readonly recheckWindowMs: number;
      readonly recheckIntervalMs: number;
      readonly expiryGraceMs: number;
      readonly slotJitterMs: number;
    },
    limit = 100,
  ): Effect.Effect<ReadonlyArray<MonitoredSiteRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.all(
        "monitoring.lateSites",
        MonitoredSiteRow,
        sql`SELECT * FROM monitored_sites WHERE (status = 'verified' AND ownership_expires_at > ${now}
              AND ((schedule IS NOT NULL AND next_run_at <= ${before})
                OR (ownership_expires_at <= ${before + recheckWindowMs}
                  AND (ownership_checked_at IS NULL OR ownership_checked_at <= ${before - recheckIntervalMs}))))
              OR (status IN ('verified', 'paused') AND ownership_expires_at <= ${before - expiryGraceMs})
            ORDER BY CASE WHEN ownership_expires_at <= ${now} THEN ownership_expires_at + ${expiryGraceMs}
              ELSE min(coalesce(next_run_at + ${slotJitterMs}, ownership_expires_at),
                max(ownership_expires_at - ${recheckWindowMs}, coalesce(ownership_checked_at + ${recheckIntervalMs}, 0)))
              END, id LIMIT ${limit}`,
      );
    });

  return {
    statements: { authorizeManagementToken },
    getSite,
    getSiteByWebsite,
    getSiteByTokenDigest,
    claimSite,
    changeSite,
    markOwnershipLost,
    confirmRecovery,
    deleteSite,
    createPolicy,
    currentPolicy,
    policyByRequest,
    getPolicy,
    baselineCandidates,
    dueSites,
    scheduleSite,
    deferDueSite,
    activateSite,
    listRuns,
    getRun,
    latestRun,
    previousEvaluatedRun,
    earlierRunPending,
    persistEvaluation,
    channels,
    createChannel,
    verifyChannel,
    bumpSecretVersion,
    settleWebhookChannel,
    deleteChannel,
    getDelivery,
    claimDelivery,
    finishDelivery,
    events,
    latestScheduleEvent,
    alertsForRuns,
    deliveriesForAlerts,
    latestRunsForAccount,
    awaitingRuns,
    unsentDeliveriesOfRun,
    unsentDeliveries,
    unsentOutbox,
    claimOutbox,
    saveConfirmation,
    retireOutbox,
    finishOutbox,
    lateSites,
  } as const;
});

/** Monitoring of owned sites. Port of the data functions of `Isagentready.Monitoring`. */
export class Monitoring extends Context.Service<Monitoring, Effect.Success<typeof make>>()(
  "@isagentready/db/Monitoring",
) {
  static readonly layer: Layer.Layer<Monitoring, never, DatabaseServices> = Layer.effect(
    Monitoring,
    make,
  );
}
