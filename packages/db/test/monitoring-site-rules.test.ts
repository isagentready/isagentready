import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring, type SiteChanges } from "../src/Monitoring.ts";
import { MonitoringAccess } from "../src/MonitoringAccess.ts";
import { Scanning } from "../src/Scanning.ts";
import { authorizationStatements, type Requirement } from "../src/SiteActor.ts";
import { monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(
  Layer.mergeAll(Monitoring.layer, MonitoringAccess.layer, Scanning.layer),
);
const CONFLICT = "@isagentready/db/BatchConflict";
const NOW = 1_000;
const digest = (byte: number) => new Uint8Array(32).fill(byte);

/** The result tag of an effect: `Success`, or the tag of its error. */
const outcome = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<string, never, R> =>
  Effect.match(effect, { onFailure: (error) => error._tag, onSuccess: () => "Success" });

describe("the authorization of a management token", () => {
  const authorize = (
    requirement: Requirement,
    fields: NonNullable<Parameters<typeof monitoredSite>[1]>,
  ) =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* monitoredSite((yield* website("a.example")).id, fields);
      yield* sql`UPDATE monitored_sites SET management_token_digest = ${digest(9)}
        WHERE id = ${siteId}`;
      const statements = yield* authorizationStatements(
        { kind: "management_token", siteId, tokenDigest: digest(9) },
        requirement,
        NOW,
      );
      return yield* outcome(access.transact("test.authorize", statements));
    }).pipe(Effect.provide(layer));

  it.effect.each([
    ["owner", { status: "ownership_lost" }, "Success"],
    ["owner", { ownershipExpiresAt: NOW }, "Success"],
    ["manage", { ownershipExpiresAt: NOW + 1 }, "Success"],
    ["manage", { status: "paused" }, "Success"],
    ["manage", { status: "ownership_lost" }, CONFLICT],
    ["manage", { ownershipExpiresAt: NOW }, CONFLICT],
    ["fresh_manage", { ownershipExpiresAt: NOW }, CONFLICT],
  ] as const)("%s on a site with %o", ([requirement, fields, expected]) =>
    Effect.gen(function* () {
      expect(yield* authorize(requirement, fields)).toBe(expected);
    }),
  );
});

describe("a change of a site", () => {
  /** A new value for each column that a flow can change. */
  const changes: Required<SiteChanges> = {
    status: "paused",
    management_token_digest: digest(1),
    ownership_token_version: 7,
    ownership_method: "dns",
    ownership_challenge: "challenge",
    challenge_expires_at: 11,
    ownership_verified_at: 12,
    ownership_checked_at: 13,
    ownership_expires_at: 14,
    ownership_failure_count: 2,
    schedule: "weekly",
    next_run_at: 15,
    deferred_scheduled_for: 16,
    locale: "nl",
    access_email: "Owner@example.com",
    access_email_digest: digest(2),
    access_email_key: "owner@example.com",
  };

  const siteWithEmail = Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const sql = yield* SqlClient.SqlClient;
    const siteId = yield* monitoredSite((yield* website("a.example")).id);
    yield* sql`UPDATE monitored_sites SET access_email = 'first@example.com',
      access_email_key = 'first@example.com', access_email_digest = ${digest(3)},
      access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
    return Option.getOrThrow(yield* monitoring.getSite(siteId));
  });

  it.effect("writes each column that a flow can change", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const site = yield* siteWithEmail;
      const changed = yield* monitoring.changeSite(
        { id: site.id, updated_at: site.updated_at },
        changes,
      );
      expect(changed).toMatchObject(changes);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a snapshot that differs in one column", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const site = yield* siteWithEmail;
      const accepted = yield* Effect.filter(Record.keys(changes), (column) =>
        monitoring
          .changeSite(
            { id: site.id, updated_at: site.updated_at, [column]: changes[column] },
            { ownership_failure_count: 1 },
          )
          .pipe(
            outcome,
            Effect.map((result) => result !== CONFLICT),
          ),
      );
      expect(accepted).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  // Two changes in one millisecond must differ, or a stale snapshot passes the check.
  it.effect("moves `updated_at` forward within one millisecond", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const site = yield* siteWithEmail;
      const paused = yield* monitoring.changeSite(
        { id: site.id, updated_at: site.updated_at },
        { status: "paused" },
      );
      expect(paused.updated_at).toBe(site.updated_at + 1);
      const lost = yield* monitoring.markOwnershipLost({
        snapshot: { id: site.id, updated_at: paused.updated_at },
        changes: { status: "ownership_lost" },
        event: { kind: "ownership_lost", eventKey: "lost:1", data: {}, occurredAt: 0 },
        alert: { eventKey: "lost:1", payload: {} },
      });
      expect(lost.site.updated_at).toBe(paused.updated_at + 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes a site once", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const site = yield* siteWithEmail;
      expect(yield* monitoring.deleteSite(site.id)).toBe(true);
      expect(yield* monitoring.deleteSite(site.id)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );
});

describe("the confirmation e-mail of a new channel", () => {
  it.effect("has an outbox row only for a new e-mail channel that the owner added", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(NOW);
      const siteId = yield* monitoredSite((yield* website("a.example")).id);
      const create = (kind: "email" | "webhook", requestId: string, accessManaged: boolean) =>
        Effect.map(
          monitoring.createChannel({
            siteId,
            requestId,
            kind,
            target: kind === "email" ? `${requestId}@example.com` : "https://hooks.example/a",
            accessManaged,
            event: null,
          }),
          (channel) => channel.outboxId,
        );
      const added = yield* create("email", "added", false);
      const replayed = yield* create("email", "added", false);
      const managed = yield* create("email", "managed", true);
      const webhook = yield* create("webhook", "hook", false);
      const rows = yield* sql`SELECT id FROM monitoring_outbox`;
      expect(Arr.map(rows, (row) => row["id"])).toEqual([added]);
      expect([replayed, managed, webhook]).toEqual([null, null, null]);
    }).pipe(Effect.provide(layer)),
  );
});
