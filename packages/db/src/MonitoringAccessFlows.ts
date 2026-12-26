import { type AccessDigest, digestMatch } from "./AccessDigests.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { carryChannelEmails } from "./ChannelEmails.ts";
import { endSessionEmailChanges, endSiteEmailChanges } from "./EmailChanges.ts";
import type { BatchError } from "./Errors.ts";
import type { EventInput } from "./Monitoring.ts";
import {
  type AccessStatement,
  MonitoringAccess,
  type SessionAuthority,
} from "./MonitoringAccess.ts";
import type { MonitoredSiteRow, MonitoringPendingSetupRow } from "./Rows.ts";
import { makeDatabase, UUID_V4_SQL, type DatabaseServices } from "./Sql.ts";
import { type EmailAddress, type InvalidEmailAddress, parseAddress } from "./Addresses.ts";

const DAY_MS = 86_400_000;

/** A new browser session. The caller makes the token and hashes it. */
export interface NewSession {
  readonly id: string;
  readonly tokenDigest: Uint8Array;
  readonly idleExpiresAt: number;
  readonly expiresAt: number;
}

/** The ids of an access-managed e-mail channel that a flow creates when none exists. */
export interface NewChannel {
  readonly id: string;
  readonly requestId: string;
}

/** A site event without its time. The flow records it at the batch time. */
export type SiteEvent = Omit<EventInput, "occurredAt">;

/**
 * The clause of `consume_destination` that the caller chose from the request
 * and its subject. Each clause names the rows that the decision read.
 */
export type ConsumeClause =
  | {
      readonly kind: "pending_setup";
      readonly setup: Pick<
        MonitoringPendingSetupRow,
        "id" | "purpose" | "state" | "proof_version" | "updated_at"
      >;
    }
  | { readonly kind: "workspace"; readonly accountId: string }
  | {
      readonly kind: "account_reauth";
      readonly accountId: string;
      readonly siteId: string;
      readonly sourceSessionId: string;
    }
  | { readonly kind: "site_reauth"; readonly siteId: string }
  | {
      readonly kind: "change_email";
      readonly site: Pick<MonitoredSiteRow, "id" | "updated_at">;
      readonly accountId: string;
      readonly membershipId: string;
      readonly channel: NewChannel;
      /** The `access_email_changed` event, when the address changes. */
      readonly event: SiteEvent | null;
      /**
       * The proof of the present token version. The change raises the version,
       * and a site without a stored proof derives its challenge from it.
       */
      readonly proof: SiteProof;
      /**
       * The digest of the next management token, or `null` when the site gets
       * its first access e-mail and keeps its token.
       */
      readonly managementDigest: Uint8Array | null;
    }
  | {
      readonly kind: "site_access";
      readonly siteId: string;
      /**
       * A site without an access e-mail and a verified e-mail channel of the
       * request address (`legacy_channel_matches?/4`). The batch finds the
       * channel by the address.
       */
      readonly legacy: { readonly event: SiteEvent } | null;
      /** The account that matched the e-mail and the digests, if one exists. */
      readonly account: { readonly id: string; readonly membershipId: string } | null;
    };

/** The proof method of a site and the challenge that it publishes. */
export interface SiteProof {
  readonly method: NonNullable<MonitoredSiteRow["ownership_method"]>;
  readonly challenge: string;
}

/** The input of `consume`. */
export interface ConsumeInput {
  readonly requestId: string;
  /** The normalized e-mail address of the request. */
  readonly email: string;
  /** The digest of the address under the write key. */
  readonly emailDigest: AccessDigest;
  /** The digests of the address under every read key. */
  readonly digests: ReadonlyArray<AccessDigest>;
  readonly session: NewSession;
  readonly clause: ConsumeClause;
}

/** A consume input with its parsed address. `email` holds the key. */
type ParsedInput = ConsumeInput & { readonly address: EmailAddress };

type Destination =
  | { readonly kind: "pending_setup"; readonly id: string }
  | { readonly kind: "site"; readonly id: string }
  | { readonly kind: "account"; readonly id: string }
  | { readonly kind: "account_by_email"; readonly email: string };

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const access = yield* MonitoringAccess;
  const { sql } = db;
  const uuid = sql.literal(UUID_V4_SQL);
  const statements = access.statements;

  const digestIn = (column: string, digests: ReadonlyArray<AccessDigest>) =>
    digestMatch(sql, `${column}_key_id`, column, digests);

  /** Inserts the new session of a destination, then its assertion. */
  const insertSession = (
    session: NewSession,
    emailDigest: AccessDigest,
    destination: Destination,
    now: number,
  ): ReadonlyArray<AccessStatement> => {
    const subject = (() => {
      switch (destination.kind) {
        case "pending_setup":
          return sql`${destination.id}, NULL, NULL FROM (SELECT 1)`;
        case "site":
          return sql`NULL, ${destination.id}, NULL FROM (SELECT 1)`;
        case "account":
          return sql`NULL, NULL, a.id FROM monitoring_accounts AS a WHERE a.id = ${destination.id}`;
        case "account_by_email":
          return sql`NULL, NULL, a.id FROM monitoring_accounts AS a WHERE a.email_key = ${destination.email}`;
      }
    })();
    return [
      sql`INSERT INTO monitoring_browser_sessions (id, email_digest, email_digest_key_id, token_digest,
            authenticated_at,
            last_used_at, idle_expires_at, expires_at, inserted_at, updated_at, pending_setup_id,
            monitored_site_id, account_id)
          SELECT ${session.id}, ${emailDigest.digest}, ${emailDigest.keyId}, ${session.tokenDigest}, ${now},
            ${now},
            ${session.idleExpiresAt}, ${session.expiresAt}, ${now}, ${now}, ${subject}`,
      db.assertChanged,
    ];
  };

  /**
   * Revokes every open session of a site, and ends its open changes of the
   * access e-mail. Port of `revoke_site_sessions/2`.
   */
  const revokeSiteSessions = (siteId: string, now: number): ReadonlyArray<AccessStatement> => [
    endSiteEmailChanges(sql, siteId, now),
    sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}, updated_at = ${now}
        WHERE monitored_site_id = ${siteId} AND revoked_at IS NULL`,
  ];

  /**
   * The compare-and-set on an account: the e-mail and one of the digests
   * still match. The digest moves to the write key. Port of
   * `rebind_account_email/2` with the checks of its callers.
   */
  const rebindAccount = (
    accountId: string,
    email: string,
    emailDigest: AccessDigest,
    digests: ReadonlyArray<AccessDigest>,
    now: number,
  ): ReadonlyArray<AccessStatement> => [
    sql`UPDATE monitoring_accounts SET email_digest = ${emailDigest.digest},
          email_digest_key_id = ${emailDigest.keyId},
          updated_at = CASE WHEN email_digest = ${emailDigest.digest}
            AND email_digest_key_id = ${emailDigest.keyId} THEN updated_at ELSE ${now} END
        WHERE id = ${accountId} AND email_key = ${email} AND ${digestIn("email_digest", digests)}`,
    db.assertChanged,
  ];

  /**
   * The compare-and-set on a site: its access e-mail digest is one of the
   * digests. With `rebind`, the digest moves to the write key. Port of
   * `access_email_matches?/2` and `rebind_access_email/2`.
   */
  const matchSite = (
    siteId: string,
    digests: ReadonlyArray<AccessDigest>,
    rebind: AccessDigest | null,
    now: number,
  ): ReadonlyArray<AccessStatement> => [
    rebind === null
      ? sql`UPDATE monitored_sites SET updated_at = updated_at
          WHERE id = ${siteId} AND ${digestIn("access_email_digest", digests)}`
      : sql`UPDATE monitored_sites SET access_email_digest = ${rebind.digest},
            access_email_digest_key_id = ${rebind.keyId},
            updated_at = CASE WHEN access_email_digest = ${rebind.digest}
              AND access_email_digest_key_id = ${rebind.keyId} THEN updated_at
              ELSE max(${now}, updated_at + 1) END
          WHERE id = ${siteId} AND ${digestIn("access_email_digest", digests)}`,
    db.assertChanged,
  ];

  const insertEvents = (
    siteId: string,
    events: ReadonlyArray<SiteEvent>,
    now: number,
  ): Effect.Effect<ReadonlyArray<AccessStatement>, BatchError> =>
    Effect.forEach(events, (event) =>
      Effect.map(
        db.json(event.data),
        (data) =>
          sql`INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at,
                inserted_at)
              VALUES (${uuid}, ${siteId}, ${event.kind}, ${event.eventKey}, ${data}, ${now}, ${now})
              ON CONFLICT (monitored_site_id, event_key) DO NOTHING`,
      ),
    );

  /**
   * Makes the e-mail channel of an address the one access-managed channel of
   * a site. Port of `merge_access_managed_channel/3`:
   *
   * - A channel whose target is the address matches. The package stores
   *   normalized targets (`Email.ts`), so the comparison is exact.
   * - With a match, every other access-managed channel is disabled, and the
   *   match becomes the verified access-managed channel.
   * - Without a match, the access-managed channel gets the address.
   * - Without either, a new verified access-managed channel is inserted. It
   *   does not count against the channel limit, as in Elixir.
   */
  const mergeAccessManagedChannel = (
    siteId: string,
    address: EmailAddress,
    channel: NewChannel,
    now: number,
  ): ReadonlyArray<AccessStatement> => {
    const matching = sql`(SELECT m.id FROM monitoring_channels AS m
        WHERE m.monitored_site_id = ${siteId} AND m.kind = 'email' AND m.target_key = ${address.key}
        LIMIT 1)`;
    return [
      sql`UPDATE monitoring_channels SET access_managed = 0, status = 'disabled', updated_at = ${now}
          WHERE monitored_site_id = ${siteId} AND access_managed = 1 AND id <> coalesce(${matching}, id)`,
      sql`UPDATE monitoring_channels SET target = ${address.entered}, target_key = ${address.key}, status = 'verified', verified_at = ${now},
            access_managed = 1, updated_at = ${now}
          WHERE id = ${matching}`,
      sql`UPDATE monitoring_channels SET target = ${address.entered}, target_key = ${address.key}, status = 'verified', verified_at = ${now},
            updated_at = ${now}
          WHERE monitored_site_id = ${siteId} AND access_managed = 1 AND ${matching} IS NULL`,
      sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
            secret_version, access_managed, verified_at, inserted_at, updated_at)
          SELECT ${channel.id}, ${siteId}, ${channel.requestId}, 'email', ${address.entered}, ${address.key}, 'verified', 1, 1,
            ${now}, ${now}, ${now}
          WHERE NOT EXISTS (SELECT 1 FROM monitoring_channels
            WHERE monitored_site_id = ${siteId} AND access_managed = 1)`,
    ];
  };

  /**
   * Removes the access of every account other than the account of the new
   * access e-mail: its membership of the site, and the open requests for the
   * site that went to another address. Its account sessions keep their other
   * sites, and lose this one with the membership. A deliberate difference
   * from Elixir (d1-data-model.md, 2026-12-02): Elixir keeps the membership
   * of the old account after a recovery.
   */
  const removeFormerAccess = (
    siteId: string,
    emailKey: string,
    now: number,
  ): ReadonlyArray<AccessStatement> => [
    sql`DELETE FROM monitoring_memberships WHERE monitored_site_id = ${siteId}
        AND account_id NOT IN (SELECT id FROM monitoring_accounts WHERE email_key = ${emailKey})`,
    sql`UPDATE monitoring_access_requests SET revoked_at = ${now}, updated_at = ${now}
        WHERE consumed_at IS NULL AND revoked_at IS NULL AND email_key <> ${emailKey}
          AND (monitored_site_id = ${siteId} OR selected_site_id = ${siteId})`,
  ];

  /**
   * Deletes each channel that the access e-mail does not manage, when a
   * recovery gives the site another access e-mail. The new owner adds the
   * channels again, and the deleted rows free the channel limit and the
   * targets. A recovery with the same access e-mail keeps the channels and
   * their unsent confirmation e-mails.
   */
  const settleFormerChannels = (
    siteId: string,
    formerEmailKey: string | null,
    emailKey: string,
    now: number,
  ): ReadonlyArray<AccessStatement> =>
    formerEmailKey === emailKey
      ? [carryChannelEmails(sql, siteId, now)]
      : [
          sql`DELETE FROM monitoring_channels
              WHERE monitored_site_id = ${siteId} AND access_managed = 0`,
        ];

  /**
   * Consumes the request once, then its assertion. The request must still
   * belong to the subject and purpose of the clause.
   */
  const consumeRequest = (input: ParsedInput, now: number): ReadonlyArray<AccessStatement> => {
    const { clause } = input;
    const subject = (() => {
      switch (clause.kind) {
        case "pending_setup":
          // `valid_pending_setup?(setup, request.purpose, now)`: the request has
          // the purpose of the setup, and the setup compare-and-set checks the
          // stored purpose.
          return sql`pending_setup_id = ${clause.setup.id} AND purpose = ${clause.setup.purpose}`;
        case "workspace":
          return sql`account_id = ${clause.accountId} AND purpose = 'workspace'`;
        case "account_reauth":
          return sql`account_id = ${clause.accountId} AND purpose = 'reauth'
            AND source_session_id = ${clause.sourceSessionId} AND selected_site_id = ${clause.siteId}`;
        case "site_reauth":
          return sql`monitored_site_id = ${clause.siteId} AND purpose = 'reauth'`;
        case "change_email":
          return sql`monitored_site_id = ${clause.site.id} AND purpose = 'change_email'`;
        case "site_access":
          return sql`monitored_site_id = ${clause.siteId} AND purpose NOT IN ('reauth', 'change_email')`;
      }
    })();
    return [
      // Port of `Request.valid?/2`.
      sql`UPDATE monitoring_access_requests SET consumed_at = ${now}, updated_at = ${now}
          WHERE id = ${input.requestId} AND ${subject} AND email_key = ${input.email}
            AND activated_at IS NOT NULL AND consumed_at IS NULL AND revoked_at IS NULL
            AND expires_at > ${now}`,
      db.assertChanged,
    ];
  };

  /** The statements of a clause, and the destination of the new session. */
  type ClauseResult = {
    readonly statements: ReadonlyArray<AccessStatement>;
    readonly destination: Destination;
  };
  type Clause<K extends ConsumeClause["kind"]> = Extract<ConsumeClause, { readonly kind: K }>;

  const pendingSetupClause = (clause: Clause<"pending_setup">, now: number): ClauseResult => ({
    statements: [
      ...statements.assertPendingSetup(clause.setup, now),
      statements.setupState(
        clause.setup.id,
        clause.setup.state === "awaiting_email" ? "email_confirmed" : clause.setup.state,
        now,
      ),
    ],
    destination: { kind: "pending_setup", id: clause.setup.id },
  });

  const workspaceClause = (
    clause: Clause<"workspace">,
    input: ParsedInput,
    now: number,
  ): ClauseResult => ({
    statements: rebindAccount(clause.accountId, input.email, input.emailDigest, input.digests, now),
    destination: { kind: "account", id: clause.accountId },
  });

  const accountReauthClause = (
    clause: Clause<"account_reauth">,
    input: ParsedInput,
    now: number,
  ): ClauseResult => ({
    statements: [
      ...matchSite(clause.siteId, input.digests, null, now),
      ...statements.assertMembership(clause.siteId, clause.accountId),
      endSessionEmailChanges(sql, clause.sourceSessionId, now),
      // The source session is live, belongs to the account and to the
      // address, and is revoked in the same statement.
      sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}, updated_at = ${now}
          WHERE id = ${clause.sourceSessionId} AND account_id = ${clause.accountId}
            AND revoked_at IS NULL AND idle_expires_at > ${now} AND expires_at > ${now}
            AND ${digestIn("email_digest", input.digests)}`,
      db.assertChanged,
      ...rebindAccount(clause.accountId, input.email, input.emailDigest, input.digests, now),
    ],
    destination: { kind: "account", id: clause.accountId },
  });

  const siteReauthClause = (
    clause: Clause<"site_reauth">,
    input: ParsedInput,
    now: number,
  ): ClauseResult => ({
    statements: [
      ...matchSite(clause.siteId, input.digests, null, now),
      ...revokeSiteSessions(clause.siteId, now),
    ],
    destination: { kind: "site", id: clause.siteId },
  });

  const changeEmailClause = (
    clause: Clause<"change_email">,
    input: ParsedInput,
    now: number,
  ): Effect.Effect<ClauseResult, BatchError> =>
    Effect.map(
      insertEvents(clause.site.id, clause.event === null ? [] : [clause.event], now),
      (events) => ({
        statements: [
          ...statements.assertSite(clause.site),
          ...removeFormerAccess(clause.site.id, input.address.key, now),
          statements.upsertAccount(clause.accountId, input.address, input.emailDigest, now),
          ...statements.linkSite(clause.membershipId, clause.site.id, input.emailDigest, true, now),
          sql`UPDATE monitored_sites SET access_email = ${input.address.entered},
                access_email_key = ${input.address.key}, access_email_digest = ${input.emailDigest.digest},
                access_email_digest_key_id = ${input.emailDigest.keyId}, updated_at = max(${now}, updated_at + 1),
                ownership_token_version = ownership_token_version + 1,
                ownership_method = ${clause.proof.method}, ownership_challenge = ${clause.proof.challenge},
                management_token_digest = coalesce(${clause.managementDigest}, management_token_digest)
              WHERE id = ${clause.site.id}`,
          carryChannelEmails(sql, clause.site.id, now),
          ...mergeAccessManagedChannel(clause.site.id, input.address, clause.channel, now),
          ...events,
          ...revokeSiteSessions(clause.site.id, now),
        ],
        destination: { kind: "account_by_email", email: input.email },
      }),
    );

  /** The site statements of `site_access`: a digest match, or the legacy channel match. */
  const siteAccessSite = (
    clause: Clause<"site_access">,
    input: ParsedInput,
    now: number,
  ): Effect.Effect<ReadonlyArray<AccessStatement>, BatchError> => {
    const legacy = clause.legacy;
    if (legacy === null) {
      return Effect.succeed(matchSite(clause.siteId, input.digests, input.emailDigest, now));
    }
    return Effect.map(insertEvents(clause.siteId, [legacy.event], now), (events) => [
      sql`UPDATE monitored_sites SET access_email = ${input.address.entered},
            access_email_key = ${input.address.key}, access_email_digest = ${input.emailDigest.digest},
                access_email_digest_key_id = ${input.emailDigest.keyId}, updated_at = max(${now}, updated_at + 1)
          WHERE id = ${clause.siteId} AND access_email_digest IS NULL AND EXISTS (
            SELECT 1 FROM monitoring_channels WHERE monitored_site_id = ${clause.siteId}
              AND kind = 'email' AND status = 'verified' AND target_key = ${input.email})`,
      db.assertChanged,
      ...events,
    ]);
  };

  const siteAccessClause = (
    clause: Clause<"site_access">,
    input: ParsedInput,
    now: number,
  ): Effect.Effect<ClauseResult, BatchError> =>
    Effect.map(siteAccessSite(clause, input, now), (siteStatements) => {
      const account = clause.account;
      if (account === null) {
        return {
          statements: [
            ...siteStatements,
            // `Accounts.lock_matching_account/2` found none at the read. An
            // account of the address that appeared since then fails the batch,
            // so the caller reads again and attaches it.
            sql`UPDATE batch_assertions SET ok = NOT EXISTS (SELECT 1 FROM monitoring_accounts
                  WHERE email_key = ${input.email} AND ${digestIn("email_digest", input.digests)})
                WHERE id = 1`,
          ],
          destination: { kind: "site", id: clause.siteId },
        };
      }
      return {
        statements: [
          ...siteStatements,
          // Port of `attach_existing_account/5`. When another account owns
          // the site, the batch fails (`:membership_conflict`).
          ...rebindAccount(account.id, input.email, input.emailDigest, input.digests, now),
          ...statements.linkSite(
            account.membershipId,
            clause.siteId,
            input.emailDigest,
            false,
            now,
          ),
        ],
        destination: { kind: "account", id: account.id },
      };
    });

  /** The statements of a clause, and the destination of the new session. */
  const clauseStatements = (
    input: ParsedInput,
    now: number,
  ): Effect.Effect<ClauseResult, BatchError> => {
    const { clause } = input;
    switch (clause.kind) {
      case "pending_setup":
        return Effect.succeed(pendingSetupClause(clause, now));
      case "workspace":
        return Effect.succeed(workspaceClause(clause, input, now));
      case "account_reauth":
        return Effect.succeed(accountReauthClause(clause, input, now));
      case "site_reauth":
        return Effect.succeed(siteReauthClause(clause, input, now));
      case "change_email":
        return changeEmailClause(clause, input, now);
      case "site_access":
        return siteAccessClause(clause, input, now);
    }
  };

  /**
   * Consumes an access request and creates the session of its destination,
   * in one batch. Port of `consume_locked_request/5` with every clause of
   * `consume_destination/6`. The caller reads the request and its subject,
   * checks the token and chooses the clause. `BatchConflict` means a row that
   * the decision read changed, the request is no longer valid, or (for
   * `site_access` with an account) another account owns the site: read
   * again to tell these apart.
   */
  const consume = (raw: ConsumeInput): Effect.Effect<void, BatchError | InvalidEmailAddress> =>
    Effect.gen(function* () {
      const address = yield* parseAddress(raw.email);
      const input: ParsedInput = { ...raw, email: address.key, address };
      const now = yield* Clock.currentTimeMillis;
      const clause = yield* clauseStatements(input, now);
      yield* db.checkedBatch("accessFlows.consume", [
        ...consumeRequest(input, now),
        ...clause.statements,
        ...insertSession(input.session, input.emailDigest, clause.destination, now),
      ]);
    });

  /**
   * Moves a site session to an account session, in one batch. The account of
   * the access e-mail gets the site when no other account owns it. Port of
   * `save_locked_site_to_workspace/2`. `BatchConflict` means the session, its
   * authority or the ownership changed, or another account owns the site.
   */
  const saveSiteToWorkspace = (input: {
    readonly sessionId: string;
    /** The time after which the sign-in counts as fresh (`fresh?/2`). */
    readonly freshSince: number;
    readonly authority: SessionAuthority;
    /** The normalized access e-mail and its digest under the write key. */
    readonly email: string;
    readonly emailDigest: AccessDigest;
    readonly accountId: string;
    readonly membershipId: string;
    readonly session: NewSession;
  }): Effect.Effect<void, BatchError | InvalidEmailAddress> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const siteId = input.authority.siteId;
      const address = yield* parseAddress(input.email);
      yield* db.checkedBatch("accessFlows.saveSiteToWorkspace", [
        ...statements.assertLiveSession(input.sessionId, now, {
          subject: { kind: "site", id: siteId },
          freshSince: input.freshSince,
          authority: input.authority,
        }),
        // Port of `Auth.current_ownership?/2` and `matching_site_session_digests?/3`.
        // The account is the account of the stored access e-mail.
        sql`UPDATE monitored_sites SET updated_at = updated_at
            WHERE id = ${siteId} AND status IN ('verified', 'paused') AND ownership_expires_at > ${now}
              AND access_email_key = ${address.key} AND access_email_digest IS NOT NULL
              AND ${digestIn("access_email_digest", input.authority.digests)}`,
        db.assertChanged,
        statements.upsertAccount(input.accountId, address, input.emailDigest, now),
        ...statements.linkSite(input.membershipId, siteId, input.emailDigest, false, now),
        ...revokeSiteSessions(siteId, now),
        ...insertSession(
          input.session,
          input.emailDigest,
          { kind: "account_by_email", email: address.key },
          now,
        ),
      ]);
    });

  /**
   * Activates the site of a pending setup after a passed proof, in one
   * batch. Port of `finalize_locked_pending_verification/2` and
   * `activate_pending_verification/5`. The caller reads the snapshot with
   * `load_pending_verification/2`, fetches the proof and calls this function.
   * Each row of the snapshot has a compare-and-set, so a change after the
   * read fails the batch with `BatchConflict`.
   */
  const finalizePendingVerification = (input: {
    readonly sessionId: string;
    readonly setup: Pick<
      MonitoringPendingSetupRow,
      | "id"
      | "website_id"
      | "email"
      | "email_digest"
      | "email_digest_key_id"
      | "locale"
      | "purpose"
      | "state"
      | "proof_method"
      | "proof_version"
      | "updated_at"
    >;
    readonly website: { readonly id: string; readonly url: string; readonly domain: string };
    /** The site of the website at the read, or `null` with the id for a new site. */
    readonly site:
      | {
          readonly kind: "existing";
          readonly row: Pick<
            MonitoredSiteRow,
            | "id"
            | "status"
            | "management_token_digest"
            | "ownership_token_version"
            | "access_email"
            | "access_email_key"
            | "access_email_digest"
            | "access_email_digest_key_id"
          >;
        }
      | { readonly kind: "new"; readonly id: string };
    readonly challenge: string;
    readonly managementDigest: Uint8Array;
    /** The digest of the setup e-mail under the write key. */
    readonly emailDigest: AccessDigest;
    readonly channel: NewChannel;
    /** The `access_email_changed` event of an existing site, when the address changes. */
    readonly accessEmailEvent: SiteEvent | null;
    readonly session: NewSession;
  }): Effect.Effect<void, BatchError | InvalidEmailAddress> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { setup, website, site } = input;
      const address = yield* parseAddress(setup.email);
      const expiry = now + 30 * DAY_MS;
      const siteId = site.kind === "existing" ? site.row.id : site.id;
      const version = site.kind === "existing" ? site.row.ownership_token_version + 1 : 1;
      const events = yield* insertEvents(
        siteId,
        [
          {
            kind: "ownership_verified",
            eventKey: `ownership:${version}:verified`,
            data: { method: setup.proof_method },
          },
          ...(input.accessEmailEvent === null ? [] : [input.accessEmailEvent]),
        ],
        now,
      );
      const activation =
        site.kind === "new"
          ? [
              // `exact_site_purpose?/2`: a setup or a recovery without a site.
              sql`UPDATE batch_assertions SET ok = NOT EXISTS (
                    SELECT 1 FROM monitored_sites WHERE website_id = ${website.id})
                  WHERE id = 1`,
              sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
                    ownership_token_version, ownership_method, ownership_challenge,
                    challenge_expires_at, ownership_verified_at, ownership_checked_at,
                    ownership_expires_at, ownership_failure_count, current_policy_version, locale,
                    access_email, access_email_key, access_email_digest, access_email_digest_key_id, inserted_at,
                    updated_at)
                  VALUES (${site.id}, ${website.id}, 'verified', ${input.managementDigest}, 1,
                    ${setup.proof_method}, ${input.challenge}, ${expiry}, ${now}, ${now}, ${expiry}, 0,
                    0, ${setup.locale}, ${address.entered}, ${address.key}, ${input.emailDigest.digest},
                    ${input.emailDigest.keyId}, ${now},
                    ${now})`,
            ]
          : [
              // A setup can replace a claim only until the first proof, even after failed checks.
              sql`UPDATE monitored_sites SET
                    status = CASE WHEN status = 'paused' THEN 'paused' ELSE 'verified' END,
                    locale = CASE WHEN ${setup.purpose} = 'setup' THEN ${setup.locale} ELSE locale END,
                    management_token_digest = ${input.managementDigest},
                    ownership_token_version = ownership_token_version + 1,
                    ownership_method = ${setup.proof_method}, ownership_challenge = ${input.challenge},
                    challenge_expires_at = ${expiry}, ownership_verified_at = ${now},
                    ownership_checked_at = ${now}, ownership_expires_at = ${expiry},
                    ownership_failure_count = 0, ownership_failed_at = NULL,
                    access_email = ${address.entered},
                    access_email_key = ${address.key},
                    access_email_digest = ${input.emailDigest.digest},
                    access_email_digest_key_id = ${input.emailDigest.keyId}, updated_at = max(${now}, updated_at + 1)
                  WHERE id = ${site.row.id} AND website_id = ${website.id}
                    AND (${setup.purpose} = 'recovery' OR
                      (status IN ('pending', 'ownership_lost') AND ownership_verified_at IS NULL))
                    -- The alarm can end an expired ownership during the proof request. The new proof wins.
                    AND status IN (${site.row.status}, 'ownership_lost')
                    AND management_token_digest IS ${site.row.management_token_digest}
                    AND ownership_token_version = ${site.row.ownership_token_version}
                    AND access_email IS ${site.row.access_email}
                    AND access_email_digest IS ${site.row.access_email_digest}
                    AND access_email_digest_key_id IS ${site.row.access_email_digest_key_id}`,
              db.assertChanged,
            ];
      yield* db.checkedBatch("accessFlows.finalizePendingVerification", [
        // Port of `authorize_pending_verification/4`.
        sql`UPDATE monitoring_browser_sessions SET updated_at = updated_at
            WHERE id = ${input.sessionId} AND pending_setup_id = ${setup.id} AND revoked_at IS NULL
              AND idle_expires_at > ${now} AND expires_at > ${now} AND email_digest = ${setup.email_digest}
              AND email_digest_key_id IS ${setup.email_digest_key_id}`,
        db.assertChanged,
        // `pending_setup_snapshot/1`, then the state checks.
        sql`UPDATE monitoring_pending_setups SET updated_at = updated_at
            WHERE id = ${setup.id} AND updated_at = ${setup.updated_at}
              AND proof_version = ${setup.proof_version} AND website_id = ${website.id}
              AND email = ${setup.email} AND email_digest = ${setup.email_digest}
              AND email_digest_key_id IS ${setup.email_digest_key_id}
              AND locale = ${setup.locale} AND purpose = ${setup.purpose}
              AND state = 'proof_pending' AND purpose IN ('setup', 'recovery')
              AND proof_method IN ('file', 'dns') AND proof_method = ${setup.proof_method}
              AND cancelled_at IS NULL AND consumed_at IS NULL
              AND challenge_expires_at > ${now} AND expires_at > ${now}`,
        db.assertChanged,
        // `website_snapshot/1`.
        sql`UPDATE websites SET updated_at = updated_at
            WHERE id = ${website.id} AND url = ${website.url} AND domain = ${website.domain}`,
        db.assertChanged,
        ...activation,
        ...mergeAccessManagedChannel(siteId, address, input.channel, now),
        ...(site.kind === "existing"
          ? [
              ...revokeSiteSessions(siteId, now),
              ...removeFormerAccess(siteId, address.key, now),
              ...settleFormerChannels(siteId, site.row.access_email_key, address.key, now),
            ]
          : []),
        // Port of `revoke_pending_sessions/2` and `consume_pending_setup/2`.
        sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}, updated_at = ${now}
            WHERE pending_setup_id = ${setup.id} AND revoked_at IS NULL`,
        statements.setupState(setup.id, "consumed", now),
        ...events,
        ...insertSession(input.session, input.emailDigest, { kind: "site", id: siteId }, now),
      ]);
    });

  /**
   * Cancels an open pending setup for its own live session, in one batch:
   * the session belongs to the setup and carries the setup e-mail digest,
   * the setup is unchanged since the read and still open, then the cancel,
   * the revocation of its open requests and of every session of the setup.
   * Port of `cancel_locked_pending_setup/1`.
   */
  const cancelPendingSetup = (input: {
    readonly sessionId: string;
    readonly setup: Pick<
      MonitoringPendingSetupRow,
      "id" | "purpose" | "state" | "proof_version" | "updated_at"
    >;
  }): Effect.Effect<void, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const setupId = input.setup.id;
      yield* db.checkedBatch("accessFlows.cancelPendingSetup", [
        sql`UPDATE monitoring_browser_sessions SET updated_at = updated_at
            WHERE id = ${input.sessionId} AND pending_setup_id = ${setupId} AND revoked_at IS NULL
              AND idle_expires_at > ${now} AND expires_at > ${now}
              AND EXISTS (SELECT 1 FROM monitoring_pending_setups AS p WHERE p.id = ${setupId}
                AND p.email_digest = monitoring_browser_sessions.email_digest
                AND p.email_digest_key_id IS monitoring_browser_sessions.email_digest_key_id)`,
        db.assertChanged,
        ...statements.assertPendingSetup(input.setup, now),
        statements.cancelSetup(setupId, now),
        sql`UPDATE monitoring_access_requests SET revoked_at = ${now}, updated_at = ${now}
            WHERE pending_setup_id = ${setupId} AND consumed_at IS NULL AND revoked_at IS NULL`,
        sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}, updated_at = ${now}
            WHERE pending_setup_id = ${setupId} AND revoked_at IS NULL`,
      ]);
    });

  return {
    consume,
    saveSiteToWorkspace,
    finalizePendingVerification,
    cancelPendingSetup,
    statements: { mergeAccessManagedChannel, revokeSiteSessions },
  } as const;
});

/**
 * The access flows that write several tables: the consumption of an access
 * request, the move of a site session to a workspace, and the activation
 * after a pending proof. Each flow is one batch with a compare-and-set on
 * every row that the caller read, so a caller does not build the batch.
 */
export class MonitoringAccessFlows extends Context.Service<
  MonitoringAccessFlows,
  Effect.Success<typeof make>
>()("@isagentready/db/MonitoringAccessFlows") {
  static readonly layer: Layer.Layer<
    MonitoringAccessFlows,
    never,
    MonitoringAccess | DatabaseServices
  > = Layer.effect(MonitoringAccessFlows, make);
}
