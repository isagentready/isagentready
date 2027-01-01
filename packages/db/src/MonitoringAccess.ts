import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Statement from "effect/sql/Statement";
import { endSessionEmailChanges } from "./EmailChanges.ts";
import type { BatchError, QueryError } from "./Errors.ts";
import {
  MonitoredSiteRow,
  MonitoringAccessRequestRow,
  MonitoringAccountRow,
  MonitoringBrowserSessionRow,
  MonitoringMembershipRow,
  MonitoringPendingSetupRow,
} from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices, type Row } from "./Sql.ts";
import {
  type EmailAddress,
  type InvalidEmailAddress,
  keyOrNone,
  parseAddress,
} from "./Addresses.ts";
import { type AccessDigest, digestMatch } from "./AccessDigests.ts";

/** The subject of a session or an access request: exactly one of three. */
export type AccessSubject =
  | { readonly kind: "pending_setup"; readonly id: string }
  | { readonly kind: "site"; readonly id: string }
  | { readonly kind: "account"; readonly id: string };

/** A new browser session. The caller hashes the token. */
export interface SessionInput {
  readonly subject: AccessSubject;
  readonly emailDigest: AccessDigest;
  readonly tokenDigest: Uint8Array;
  readonly idleExpiresAt: number;
  readonly expiresAt: number;
}

/** A new access request. The caller hashes the token. */
export interface RequestInput {
  readonly subject: AccessSubject;
  readonly purpose: MonitoringAccessRequestRow["purpose"];
  readonly email: string;
  readonly emailDigest: AccessDigest;
  readonly tokenDigest: Uint8Array;
  readonly expiresAt: number;
  /**
   * The session that asks for the request. The batch checks that it is live
   * and belongs to the subject. With `freshSince`, it must also be fresh
   * (`require_fresh_session/3`). With `authority`, the session must still
   * have the authority of the site (`session_authority_current?/3`).
   */
  readonly session?:
    | {
        readonly id: string;
        readonly freshSince?: number | undefined;
        readonly authority?: SessionAuthority | undefined;
      }
    | undefined;
  /**
   * Statements that the batch runs first, for example the check of a
   * management token (`issue_legacy_migration/6`).
   */
  readonly authorization?: ReadonlyArray<AccessStatement> | undefined;
  /** Stored only for the reauthentication of an account (the schema checks it). */
  readonly sourceSessionId?: string | null | undefined;
  readonly selectedSiteId?: string | null | undefined;
}

/**
 * The authority of a site session. `accessEmail` is the access e-mail that the
 * caller read. `digests` holds the digest of that e-mail under each HMAC key in
 * use (`read_secrets/1`).
 */
export interface SessionAuthority {
  readonly siteId: string;
  readonly accessEmail: string;
  readonly digests: ReadonlyArray<AccessDigest>;
}

/** A statement of an access batch. */
export type AccessStatement = Statement.Statement<Row>;

const subjectColumns = (subject: AccessSubject) => ({
  pending_setup_id: subject.kind === "pending_setup" ? subject.id : null,
  monitored_site_id: subject.kind === "site" ? subject.id : null,
  account_id: subject.kind === "account" ? subject.id : null,
});

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  /** A session of the site, or an account session of its owner. Port of `lock_route_membership/2`. */
  const routesToSite = (siteId: string) =>
    sql`(monitored_site_id = ${siteId} OR (account_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM monitoring_memberships AS m
      WHERE m.account_id = monitoring_browser_sessions.account_id
        AND m.monitored_site_id = ${siteId} AND m.role = 'owner')))`;

  const subjectCondition = (subject: AccessSubject) => {
    switch (subject.kind) {
      case "pending_setup":
        return sql`pending_setup_id = ${subject.id}`;
      case "site":
        return sql`monitored_site_id = ${subject.id}`;
      case "account":
        return sql`account_id = ${subject.id}`;
    }
  };

  // ── Reads ──────────────────────────────────────────────────────────────

  /** The request of a token digest. */
  const requestByToken = (
    digest: Uint8Array,
  ): Effect.Effect<Option.Option<MonitoringAccessRequestRow>, QueryError> =>
    db.first(
      "access.requestByToken",
      MonitoringAccessRequestRow,
      sql`SELECT * FROM monitoring_access_requests WHERE token_digest = ${digest}`,
    );

  /** The session of a token digest. */
  const sessionByToken = (
    digest: Uint8Array,
  ): Effect.Effect<Option.Option<MonitoringBrowserSessionRow>, QueryError> =>
    db.first(
      "access.sessionByToken",
      MonitoringBrowserSessionRow,
      sql`SELECT * FROM monitoring_browser_sessions WHERE token_digest = ${digest}`,
    );

  /** A session by id. */
  const session = (
    id: string,
  ): Effect.Effect<Option.Option<MonitoringBrowserSessionRow>, QueryError> =>
    db.first(
      "access.session",
      MonitoringBrowserSessionRow,
      sql`SELECT * FROM monitoring_browser_sessions WHERE id = ${id}`,
    );

  /** A pending setup by id. */
  const pendingSetup = (
    id: string,
  ): Effect.Effect<Option.Option<MonitoringPendingSetupRow>, QueryError> =>
    db.first(
      "access.pendingSetup",
      MonitoringPendingSetupRow,
      sql`SELECT * FROM monitoring_pending_setups WHERE id = ${id}`,
    );

  /** The account of an e-mail digest. */
  const accountByDigest = (
    digest: AccessDigest,
  ): Effect.Effect<Option.Option<MonitoringAccountRow>, QueryError> =>
    db.first(
      "access.accountByDigest",
      MonitoringAccountRow,
      sql`SELECT * FROM monitoring_accounts WHERE email_digest_key_id = ${digest.keyId}
          AND email_digest = ${digest.digest}`,
    );

  /** The sites that an account owns, by domain. Port of `Accounts.list_sites/1`. */
  const sitesOfAccount = (
    accountId: string,
  ): Effect.Effect<ReadonlyArray<MonitoredSiteRow>, QueryError> =>
    db.all(
      "access.sitesOfAccount",
      MonitoredSiteRow,
      sql`SELECT s.* FROM monitoring_memberships AS m
          JOIN monitored_sites AS s ON s.id = m.monitored_site_id
          JOIN websites AS w ON w.id = s.website_id
          WHERE m.account_id = ${accountId} ORDER BY w.domain`,
    );

  /** The owner membership of a site. */
  const membershipOfSite = (
    siteId: string,
  ): Effect.Effect<Option.Option<MonitoringMembershipRow>, QueryError> =>
    db.first(
      "access.membershipOfSite",
      MonitoringMembershipRow,
      sql`SELECT * FROM monitoring_memberships WHERE monitored_site_id = ${siteId}`,
    );

  // ── Statement builders ─────────────────────────────────────────────────

  /**
   * The compare-and-set on a live session, then its assertion. A revoked or
   * idle session fails the batch. With a subject, the session must belong to
   * that subject. Port of the `FOR UPDATE` session reads.
   */
  const assertLiveSession = (
    sessionId: string,
    now: number,
    options: {
      readonly subject?: AccessSubject | undefined;
      /**
       * A site that the session routes to: a session of the site, or an
       * account session of its owner. Port of `lock_route_site_then_session/2`.
       */
      readonly routeSiteId?: string | undefined;
      readonly freshSince?: number | undefined;
      readonly authority?: SessionAuthority | undefined;
    } = {},
  ): ReadonlyArray<AccessStatement> => [
    // Port of `Session.active?/2`, and of `Session.fresh?/3` with `freshSince`.
    sql`UPDATE monitoring_browser_sessions SET updated_at = updated_at
        WHERE id = ${sessionId} AND revoked_at IS NULL AND idle_expires_at > ${now} AND expires_at > ${now}
          AND ${options.subject === undefined ? sql`1 = 1` : subjectCondition(options.subject)}
          AND ${options.routeSiteId === undefined ? sql`1 = 1` : routesToSite(options.routeSiteId)}
          AND ${
            options.freshSince === undefined
              ? sql`1 = 1`
              : sql`authenticated_at >= ${options.freshSince} AND authenticated_at <= ${now}`
          }
          AND ${
            // Port of `session_authority_current?/3`: the site still has the
            // access e-mail that the caller read, and the session digest is one
            // of the digests of that e-mail (one for each HMAC key in use).
            options.authority === undefined
              ? sql`1 = 1`
              : sql`EXISTS (SELECT 1 FROM monitored_sites AS m
                  WHERE m.id = ${options.authority.siteId}
                    AND m.access_email_key = ${keyOrNone(options.authority.accessEmail)})
                AND ${digestMatch(sql, "email_digest_key_id", "email_digest", options.authority.digests)}`
          }`,
    db.assertChanged,
  ];

  /**
   * The authorization of an action on an owned site, then its assertion.
   * Port of `with_locked_owned_site/4` and `authorize_owned_site_action/4`:
   *
   * - The session is live. A site session belongs to the site. An account
   *   session belongs to the owner of the site (`lock_route_membership/2`).
   * - The session has the authority of the site (`session_authority_current?/3`).
   * - `manage` and `fresh_manage` need a current ownership.
   * - `fresh_manage` needs a fresh sign-in.
   *
   * Put these statements first in the batch of the action, for example in
   * `changeSite(..., authorization)`, `createPolicy({ authorization })` or
   * `deleteSite(siteId, authorization)`.
   */
  const authorizeOwnedSite = (
    input: {
      readonly sessionId: string;
      readonly authority: SessionAuthority;
      readonly requirement: "owner" | "manage" | "fresh_manage";
      /** The time after which a sign-in counts as fresh, for `fresh_manage`. */
      readonly freshSince?: number | undefined;
    },
    now: number,
  ): ReadonlyArray<AccessStatement> => {
    const siteId = input.authority.siteId;
    const ownership =
      input.requirement === "owner"
        ? sql`1 = 1`
        : sql`s.status IN ('verified', 'paused') AND s.ownership_expires_at > ${now}`;
    const fresh =
      input.requirement === "fresh_manage"
        ? sql`authenticated_at >= ${input.freshSince ?? now} AND authenticated_at <= ${now}`
        : sql`1 = 1`;
    return [
      sql`UPDATE monitoring_browser_sessions SET updated_at = updated_at
          WHERE id = ${input.sessionId} AND revoked_at IS NULL
            AND idle_expires_at > ${now} AND expires_at > ${now}
            AND ${routesToSite(siteId)}
            AND ${digestMatch(sql, "email_digest_key_id", "email_digest", input.authority.digests)}
            AND EXISTS (SELECT 1 FROM monitored_sites AS s WHERE s.id = ${siteId}
              AND s.access_email_key = ${keyOrNone(input.authority.accessEmail)} AND ${ownership})
            AND ${fresh}`,
      db.assertChanged,
    ];
  };

  /** The compare-and-set on the snapshot of a pending setup, then its assertion. */
  const assertPendingSetup = (
    setup: Pick<
      MonitoringPendingSetupRow,
      "id" | "purpose" | "state" | "proof_version" | "updated_at"
    >,
    now: number,
  ): ReadonlyArray<AccessStatement> => [
    // The snapshot, and `Request.valid_pending_setup?/3`.
    sql`UPDATE monitoring_pending_setups SET updated_at = updated_at
        WHERE id = ${setup.id} AND purpose = ${setup.purpose} AND state = ${setup.state}
          AND proof_version = ${setup.proof_version} AND updated_at = ${setup.updated_at}
          AND cancelled_at IS NULL AND consumed_at IS NULL
          AND state IN ('awaiting_email', 'email_confirmed', 'proof_pending') AND expires_at > ${now}`,
    db.assertChanged,
  ];

  /** The compare-and-set on a site row by `updated_at`, then its assertion. */
  const assertSite = (
    site: Pick<MonitoredSiteRow, "id" | "updated_at">,
  ): ReadonlyArray<AccessStatement> => [
    sql`UPDATE monitored_sites SET updated_at = updated_at WHERE id = ${site.id} AND updated_at = ${site.updated_at}`,
    db.assertChanged,
  ];

  /** The compare-and-set on the owner of a site, then its assertion. */
  const assertMembership = (siteId: string, accountId: string): ReadonlyArray<AccessStatement> => [
    sql`UPDATE monitoring_memberships SET updated_at = updated_at
        WHERE monitored_site_id = ${siteId} AND account_id = ${accountId}`,
    db.assertChanged,
  ];

  /**
   * Consumes a request once, then its assertion. A second consumer, a
   * revoked or an expired request fails the batch. Port of `consume_locked_request`.
   */
  const consumeRequest = (requestId: string, now: number): ReadonlyArray<AccessStatement> => [
    // Port of `Request.valid?/2`: the e-mail went out (activated), not consumed,
    // not revoked, not expired.
    sql`UPDATE monitoring_access_requests SET consumed_at = ${now}, updated_at = ${now}
        WHERE id = ${requestId} AND activated_at IS NOT NULL AND consumed_at IS NULL
          AND revoked_at IS NULL AND expires_at > ${now}`,
    db.assertChanged,
  ];

  /** Inserts a session. */
  const insertSession = (id: string, input: SessionInput, now: number): AccessStatement => {
    const subject = subjectColumns(input.subject);
    return sql`INSERT INTO monitoring_browser_sessions (id, pending_setup_id, monitored_site_id, account_id,
        email_digest, email_digest_key_id, token_digest, authenticated_at, last_used_at, idle_expires_at,
        expires_at,
        inserted_at, updated_at)
      VALUES (${id}, ${subject.pending_setup_id}, ${subject.monitored_site_id}, ${subject.account_id},
        ${input.emailDigest.digest}, ${input.emailDigest.keyId}, ${input.tokenDigest}, ${now}, ${now},
        ${input.idleExpiresAt},
        ${input.expiresAt}, ${now}, ${now})`;
  };

  /** Revokes a session. */
  const revokeSessionStatement = (sessionId: string, now: number): AccessStatement =>
    sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}, updated_at = ${now}
        WHERE id = ${sessionId} AND revoked_at IS NULL`;

  /**
   * Revokes the open requests of a subject and purpose, or of a source
   * session and purpose. Port of `issue_subject_request` and
   * `issue_account_reauthentication_request`.
   */
  const revokeOpenRequests = (
    subject: AccessSubject,
    purpose: MonitoringAccessRequestRow["purpose"],
    now: number,
    sourceSessionId?: string | null,
  ): AccessStatement =>
    sql`UPDATE monitoring_access_requests SET revoked_at = ${now}, updated_at = ${now}
        WHERE ${subjectCondition(subject)} AND ${
          // The reauthentication of an account replaces only the open requests of
          // the same session, so a second browser session leaves the link of the
          // first. Port of `issue_account_reauthentication_request`.
          purpose === "reauth" &&
          subject.kind === "account" &&
          sourceSessionId !== undefined &&
          sourceSessionId !== null
            ? sql`source_session_id = ${sourceSessionId}`
            : sql`1 = 1`
        } AND purpose = ${purpose}
          AND consumed_at IS NULL AND revoked_at IS NULL`;

  /** Inserts an access request. */
  /**
   * The delivery address of a request: the stored entered form of an
   * existing identity, when its key matches the request. Two entered forms
   * can share a key but be two mailboxes (a mail server may treat case
   * differently), so a mail for an existing identity never goes to a new
   * variant. A new address (`change_email`) uses its entered form.
   */
  const deliveryAddress = (input: RequestInput, address: EmailAddress) => {
    const { subject } = input;
    if (subject.kind === "site" && input.purpose !== "change_email") {
      // The access e-mail, or for a site without one (`legacy_channel_matches?/4`)
      // the target of a verified e-mail channel with the key.
      return sql`coalesce(
        (SELECT access_email FROM monitored_sites WHERE id = ${subject.id} AND access_email_key = ${address.key}),
        (SELECT target FROM monitoring_channels WHERE monitored_site_id = ${subject.id} AND kind = 'email'
          AND status = 'verified' AND target_key = ${address.key} ORDER BY id LIMIT 1))`;
    }
    if (subject.kind === "account") {
      return sql`(SELECT email FROM monitoring_accounts WHERE id = ${subject.id} AND email_key = ${address.key})`;
    }
    if (subject.kind === "pending_setup") {
      return sql`(SELECT email FROM monitoring_pending_setups
        WHERE id = ${subject.id} AND email_key = ${address.key})`;
    }
    return sql`${address.entered}`;
  };

  /**
   * Inserts an access request, then its assertion. The request of an
   * existing identity takes the stored address (`deliveryAddress`); an
   * address with another key fails the batch.
   */
  const insertRequest = (
    id: string,
    input: RequestInput,
    address: EmailAddress,
    now: number,
  ): ReadonlyArray<AccessStatement> => {
    const subject = subjectColumns(input.subject);
    return [
      sql`INSERT INTO monitoring_access_requests (id, pending_setup_id, monitored_site_id, account_id,
          source_session_id, selected_site_id, purpose, email, email_key, email_digest, email_digest_key_id,
          token_digest,
          expires_at, inserted_at, updated_at)
        SELECT ${id}, ${subject.pending_setup_id}, ${subject.monitored_site_id}, ${subject.account_id},
          ${input.sourceSessionId ?? null}, ${input.selectedSiteId ?? null}, ${input.purpose},
          d.email, ${address.key}, ${input.emailDigest.digest}, ${input.emailDigest.keyId},
          ${input.tokenDigest}, ${input.expiresAt},
          ${now}, ${now}
        FROM (SELECT ${deliveryAddress(input, address)} AS email) AS d WHERE d.email IS NOT NULL`,
      db.assertChanged,
    ];
  };

  /**
   * Creates or keeps the account of an e-mail key. A known key keeps its
   * stored entered form, so a variant of the address cannot become the
   * delivery address of an account. It gets the digest and a new
   * verification time. Port of `Accounts.ensure_account/3`.
   */
  const upsertAccount = (
    id: string,
    address: EmailAddress,
    emailDigest: AccessDigest,
    now: number,
  ): AccessStatement =>
    sql`INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id, verified_at,
        inserted_at,
        updated_at)
      VALUES (${id}, ${address.entered}, ${address.key}, ${emailDigest.digest}, ${emailDigest.keyId}, ${now},
        ${now}, ${now})
      ON CONFLICT (email_key) DO UPDATE SET email_digest = excluded.email_digest,
        email_digest_key_id = excluded.email_digest_key_id,
        verified_at = excluded.verified_at,
        updated_at = excluded.updated_at`;

  /**
   * Links a site to the account of an e-mail digest. With `transfer`, an
   * existing owner gives the site to this account. Without it, an existing
   * other owner keeps the site, and the assertion after it fails the batch.
   * Port of `Accounts.link_site/2` and `transfer_site*`.
   */
  const linkSite = (
    id: string,
    siteId: string,
    emailDigest: AccessDigest,
    transfer: boolean,
    now: number,
  ): ReadonlyArray<AccessStatement> => [
    sql`INSERT INTO monitoring_memberships (id, account_id, monitored_site_id, role, inserted_at, updated_at)
      SELECT ${id}, a.id, ${siteId}, 'owner', ${now}, ${now} FROM monitoring_accounts AS a
      WHERE a.email_digest_key_id = ${emailDigest.keyId} AND a.email_digest = ${emailDigest.digest}
      ON CONFLICT (monitored_site_id) DO UPDATE SET account_id = excluded.account_id,
        updated_at = excluded.updated_at
      WHERE monitoring_memberships.account_id = excluded.account_id OR ${transfer ? 1 : 0} = 1`,
    db.assertChanged,
  ];

  /** Cancels a pending setup that is still open. */
  const cancelSetupStatement = (setupId: string, now: number): AccessStatement =>
    sql`UPDATE monitoring_pending_setups SET state = 'cancelled', cancelled_at = ${now}, updated_at = ${now}
        WHERE id = ${setupId} AND state NOT IN ('consumed', 'cancelled')`;

  /** Moves a pending setup to a new state. */
  const setupStateStatement = (
    setupId: string,
    state: MonitoringPendingSetupRow["state"],
    now: number,
  ): AccessStatement =>
    sql`UPDATE monitoring_pending_setups SET state = ${state},
          consumed_at = CASE WHEN ${state} = 'consumed' THEN ${now} ELSE consumed_at END, updated_at = ${now}
        WHERE id = ${setupId}`;

  /**
   * Runs an access batch: the compare-and-sets with their assertions, then
   * the writes. `BatchConflict` means a row that the decision read changed.
   */
  const transact = (
    operation: string,
    statements: ReadonlyArray<AccessStatement>,
  ): Effect.Effect<ReadonlyArray<ReadonlyArray<Row>>, BatchError> =>
    db.checkedBatch(operation, statements);

  // ── Flows ──────────────────────────────────────────────────────────────

  /**
   * Finds or creates the open setup of a website, e-mail digest and purpose,
   * revokes its open request, and issues a new request, in one batch. Two
   * concurrent requests share one setup, and one open request remains.
   * The rate limit Durable Object decides first. Port of `request_setup/3`,
   * `request_recovery/3`, `request_access/3` and `issue_pending_request`.
   */
  const issueSetupRequest = (input: {
    readonly websiteId: string;
    readonly email: string;
    readonly emailDigest: AccessDigest;
    /**
     * The digests of the address under the other keys of the ring. An open
     * setup with one of them is the same setup. Port of `email_digests` of
     * `issue_setup_request/7`.
     */
    readonly readDigests?: ReadonlyArray<AccessDigest> | undefined;
    readonly locale: MonitoringPendingSetupRow["locale"];
    readonly purpose: MonitoringPendingSetupRow["purpose"];
    readonly setupExpiresAt: number;
    readonly tokenDigest: Uint8Array;
    readonly requestExpiresAt: number;
  }): Effect.Effect<
    { readonly setup: MonitoringPendingSetupRow; readonly request: MonitoringAccessRequestRow },
    QueryError | InvalidEmailAddress
  > =>
    Effect.gen(function* () {
      const address = yield* parseAddress(input.email);
      const now = yield* Clock.currentTimeMillis;
      const setupId = yield* random.uuidV4();
      const requestId = yield* random.uuidV4();
      const open = sql`SELECT id FROM monitoring_pending_setups
        WHERE website_id = ${input.websiteId}
          AND ${digestMatch(sql, "email_digest_key_id", "email_digest", [input.emailDigest, ...(input.readDigests ?? [])])}
          AND purpose = ${input.purpose} AND state IN ('awaiting_email', 'email_confirmed', 'proof_pending')
          AND cancelled_at IS NULL AND consumed_at IS NULL AND expires_at > ${now}
        ORDER BY inserted_at DESC, id DESC LIMIT 1`;
      const results = yield* db.batch("access.issueSetupRequest", [
        sql`INSERT INTO monitoring_pending_setups (id, website_id, email, email_key, email_digest,
              email_digest_key_id, locale,
              purpose, state, proof_version, expires_at, inserted_at, updated_at)
            SELECT ${setupId}, ${input.websiteId}, ${address.entered}, ${address.key},
              ${input.emailDigest.digest}, ${input.emailDigest.keyId},
              ${input.locale},
              ${input.purpose}, 'awaiting_email', 1, ${input.setupExpiresAt}, ${now}, ${now}
            WHERE NOT EXISTS (${open})`,
        sql`UPDATE monitoring_access_requests SET revoked_at = ${now}, updated_at = ${now}
            WHERE pending_setup_id = (${open}) AND consumed_at IS NULL AND revoked_at IS NULL`,
        sql`INSERT INTO monitoring_access_requests (id, pending_setup_id, purpose, email, email_key,
              email_digest, email_digest_key_id, token_digest, expires_at, inserted_at, updated_at)
            SELECT ${requestId}, (${open}), ${input.purpose},
              (SELECT email FROM monitoring_pending_setups WHERE id = (${open})), ${address.key},
              ${input.emailDigest.digest}, ${input.emailDigest.keyId},
              ${input.tokenDigest},
              -- Port of Request.expiry/3: a link does not outlive its setup.
              min(${input.requestExpiresAt}, (SELECT expires_at FROM monitoring_pending_setups WHERE id = (${open}))),
              ${now}, ${now}`,
        sql`SELECT * FROM monitoring_access_requests WHERE id = ${requestId}`,
        sql`SELECT s.* FROM monitoring_pending_setups AS s JOIN monitoring_access_requests AS r
              ON r.pending_setup_id = s.id WHERE r.id = ${requestId}`,
      ]);
      return {
        request: yield* db.decodeOne(
          "access.issueSetupRequest",
          MonitoringAccessRequestRow,
          results[3],
        ),
        setup: yield* db.decodeOne(
          "access.issueSetupRequest",
          MonitoringPendingSetupRow,
          results[4],
        ),
      };
    });

  /**
   * The session checks of a subject request. A session of a site subject
   * routes to the site (a site session or an account session of the owner);
   * another session belongs to the subject. A selected site must be a site
   * of the account. `issue_account_reauthentication_request/6` stores the id
   * of the locked session, which must be live and belong to the account.
   */
  const requestSessionChecks = (
    input: RequestInput,
    now: number,
  ): ReadonlyArray<AccessStatement> => {
    const siteSubject = input.subject.kind === "site";
    const session =
      input.session === undefined
        ? []
        : assertLiveSession(input.session.id, now, {
            subject: siteSubject ? undefined : input.subject,
            routeSiteId: siteSubject ? input.subject.id : undefined,
            freshSince: input.session.freshSince,
            authority: input.session.authority,
          });
    const selected =
      input.selectedSiteId == null || input.subject.kind !== "account"
        ? []
        : assertMembership(input.selectedSiteId, input.subject.id);
    const source =
      input.sourceSessionId == null
        ? []
        : assertLiveSession(input.sourceSessionId, now, { subject: input.subject });
    return [...session, ...selected, ...source];
  };

  /**
   * Revokes the open requests of a site or an account subject and issues a
   * new one. With a source session, the session must be live. Port of
   * `issue_subject_request`, `issue_account_reauthentication_request` and
   * `issue_sensitive_request`.
   */
  const issueSubjectRequest = (
    input: RequestInput,
  ): Effect.Effect<MonitoringAccessRequestRow, BatchError | InvalidEmailAddress> =>
    Effect.gen(function* () {
      const address = yield* parseAddress(input.email);
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const results = yield* db.checkedBatch("access.issueSubjectRequest", [
        // A source session must be live and belong to the subject. A selected
        // site must be a site of the account.
        ...(input.authorization ?? []),
        ...requestSessionChecks(input, now),
        revokeOpenRequests(input.subject, input.purpose, now, input.sourceSessionId),
        ...insertRequest(id, input, address, now),
        sql`SELECT * FROM monitoring_access_requests WHERE id = ${id}`,
      ]);
      return yield* db.decodeOne(
        "access.issueSubjectRequest",
        MonitoringAccessRequestRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /**
   * Touches a live session. `None` means it was revoked or idle, and the
   * request fails. Port of `touch_session` and `authorize_session/2`.
   */
  const touchSession = (
    sessionId: string,
    idleExpiresAt: number,
  ): Effect.Effect<Option.Option<MonitoringBrowserSessionRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "access.touchSession",
        MonitoringBrowserSessionRow,
        sql`UPDATE monitoring_browser_sessions SET last_used_at = ${now},
              idle_expires_at = min(${idleExpiresAt}, expires_at), updated_at = ${now}
            WHERE id = ${sessionId} AND revoked_at IS NULL AND idle_expires_at > ${now} AND expires_at > ${now}
            RETURNING *`,
      );
    });

  /**
   * Revokes a session and ends the open changes of the access e-mail of its
   * sites. Port of `revoke_session/1`.
   */
  const revokeSession = (sessionId: string): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("access.revokeSession", [
        endSessionEmailChanges(sql, sessionId, now),
        sql`${revokeSessionStatement(sessionId, now)} RETURNING id`,
      ]);
      return changed(results[1]) === 1;
    });

  /** Marks a request as activated once. Port of `activate_request`. */
  const activateRequest = (requestId: string): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "access.activateRequest",
        sql`UPDATE monitoring_access_requests SET activated_at = ${now}, updated_at = ${now}
            WHERE id = ${requestId} AND activated_at IS NULL AND consumed_at IS NULL AND revoked_at IS NULL
              AND expires_at > ${now}
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /**
   * Chooses the proof method of a pending setup with a live session: a
   * compare-and-set on `proof_version`, then the next version. A second
   * selection with the same version fails. Port of `select_proof_method/3`.
   */
  const selectProofMethod = (input: {
    readonly sessionId: string;
    readonly setupId: string;
    readonly expectedProofVersion: number;
    readonly method: NonNullable<MonitoringPendingSetupRow["proof_method"]>;
    readonly challengeExpiresAt: number;
  }): Effect.Effect<MonitoringPendingSetupRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.checkedBatch("access.selectProofMethod", [
        ...assertLiveSession(input.sessionId, now, {
          subject: { kind: "pending_setup", id: input.setupId },
        }),
        sql`UPDATE monitoring_pending_setups SET proof_method = ${input.method},
              proof_version = proof_version + 1, state = 'proof_pending',
              challenge_expires_at = min(${input.challengeExpiresAt}, expires_at), updated_at = ${now}
            WHERE id = ${input.setupId} AND proof_version = ${input.expectedProofVersion}
              AND purpose IN ('setup', 'recovery')
              AND state IN ('email_confirmed', 'proof_pending') AND expires_at > ${now}
              AND cancelled_at IS NULL AND consumed_at IS NULL`,
        db.assertChanged,
        sql`SELECT * FROM monitoring_pending_setups WHERE id = ${input.setupId}`,
      ]);
      return yield* db.decodeOne(
        "access.selectProofMethod",
        MonitoringPendingSetupRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /**
   * Deletes up to 500 expired requests and 500 expired setups.
   * Port of `Jobs.AccessRetentionJob`.
   */
  const applyRetention: Effect.Effect<
    { readonly requests: number; readonly setups: number },
    QueryError
  > = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const results = yield* db.batch("access.applyRetention", [
      sql`DELETE FROM monitoring_access_requests WHERE id IN (SELECT id FROM monitoring_access_requests
              WHERE expires_at <= ${now} ORDER BY expires_at, id LIMIT 500) RETURNING id`,
      sql`DELETE FROM monitoring_pending_setups WHERE id IN (SELECT id FROM monitoring_pending_setups
              WHERE expires_at <= ${now} ORDER BY expires_at, id LIMIT 500) RETURNING id`,
    ]);
    return { requests: changed(results[0]), setups: changed(results[1]) };
  });

  return {
    requestByToken,
    sessionByToken,
    session,
    pendingSetup,
    accountByDigest,
    sitesOfAccount,
    membershipOfSite,
    statements: {
      assertLiveSession,
      authorizeOwnedSite,
      assertPendingSetup,
      assertSite,
      assertMembership,
      consumeRequest,
      insertSession,
      revokeSession: revokeSessionStatement,
      revokeOpenRequests,
      insertRequest,
      upsertAccount,
      linkSite,
      cancelSetup: cancelSetupStatement,
      setupState: setupStateStatement,
    },
    transact,
    newId: random.uuidV4(),
    issueSetupRequest,
    issueSubjectRequest,
    touchSession,
    revokeSession,
    activateRequest,
    selectProofMethod,
    applyRetention,
  } as const;
});

/**
 * Passwordless browser access to monitoring: pending setups, access
 * requests, sessions, accounts and memberships. Port of the data functions
 * of `Monitoring.Access` and `Monitoring.Accounts`. The flows decide in
 * application code; each flow runs one batch from these statements, with a
 * compare-and-set on every row that the decision read.
 */
export class MonitoringAccess extends Context.Service<
  MonitoringAccess,
  Effect.Success<typeof make>
>()("@isagentready/db/MonitoringAccess") {
  static readonly layer: Layer.Layer<MonitoringAccess, never, DatabaseServices> = Layer.effect(
    MonitoringAccess,
    make,
  );
}
