import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { DELIVERY_CLAIM_TIMEOUT_MS, Monitoring, OUTBOX_MAX_ATTEMPTS } from "../src/Monitoring.ts";
import type { MonitoredSiteRow } from "../src/Rows.ts";
import { Scanning } from "../src/Scanning.ts";
import { completedScan, monitoredSite, pendingScan, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";
import { type RecordedStatement, recordingSqliteTestLayer } from "./support/sqlite-client.ts";

const layer = withDatabase(Layer.merge(Monitoring.layer, Scanning.layer));
const DAY = 86_400_000;

/** A verified, scheduled site with a baseline scan and policy version 1. */
const activeSite = Effect.gen(function* () {
  const monitoring = yield* Monitoring;
  const site = yield* website("a.example");
  const baseline = yield* completedScan(site.id, { score: 60, at: 1_000 });
  const siteId = yield* monitoredSite(site.id, { schedule: "daily", nextRunAt: 2 * DAY });
  const policy = yield* monitoring.createPolicy({
    siteId,
    expectedPolicyVersion: 0,
    requestId: "policy-1",
    methodologyVersion: "2026-10-30",
    profile: "ai_search_visibility",
    baselineScanId: baseline.id,
    requiredChecks: ["discovery.1"],
    exceptions: [],
    event: { kind: "baseline_updated", eventKey: "baseline:1", data: {}, occurredAt: 1_000 },
  });
  return { websiteId: site.id, siteId, baseline, policy };
});

describe("Monitoring policies", () => {
  it.effect("creates the next version once per request and records the event once", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId, baseline, policy } = yield* activeSite;
      expect(policy.version).toBe(1);
      const input = {
        siteId,
        expectedPolicyVersion: 1,
        requestId: "policy-2",
        methodologyVersion: "2026-10-30",
        profile: "ai_search_visibility",
        baselineScanId: baseline.id,
        requiredChecks: [],
        exceptions: [],
        event: {
          kind: "baseline_updated" as const,
          eventKey: "baseline:2",
          data: {},
          occurredAt: 2_000,
        },
      };
      const second = yield* monitoring.createPolicy(input);
      expect(second.version).toBe(2);
      // The same request again, with the version that it read: a replay, nothing changes.
      const replay = yield* monitoring.createPolicy(input);
      expect([replay.id, replay.version]).toEqual([second.id, 2]);
      // Another request with a stale version fails.
      const stale = yield* Effect.flip(
        monitoring.createPolicy({ ...input, requestId: "policy-3" }),
      );
      expect(stale._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* monitoring.currentPolicy(siteId)).id).toBe(second.id);
      expect(Option.getOrThrow(yield* monitoring.policyByRequest(siteId, "policy-2")).version).toBe(
        2,
      );
      expect(Arr.map(yield* monitoring.events(siteId), (event) => event.event_key)).toEqual([
        "baseline:2",
        "baseline:1",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a baseline scan of another website", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId, policy } = yield* activeSite;
      const other = yield* website("other.example");
      const foreign = yield* completedScan(other.id, { score: 90, at: 1_000 });
      const error = yield* Effect.flip(
        monitoring.createPolicy({
          siteId,
          expectedPolicyVersion: 1,
          requestId: "foreign",
          methodologyVersion: "x",
          profile: "x",
          baselineScanId: foreign.id,
          requiredChecks: [],
          exceptions: [],
          event: null,
        }),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* monitoring.currentPolicy(siteId)).id).toBe(policy.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a policy for a site whose ownership expired", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const web = yield* website("b.example");
      const baseline = yield* completedScan(web.id, { score: 60, at: 1_000 });
      const siteId = yield* monitoredSite(web.id, { ownershipExpiresAt: 1 });
      const error = yield* Effect.flip(
        monitoring.createPolicy({
          siteId,
          expectedPolicyVersion: 0,
          requestId: "p",
          methodologyVersion: "x",
          profile: "x",
          baselineScanId: baseline.id,
          requiredChecks: [],
          exceptions: [],
          event: null,
        }),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring schedule", () => {
  it.effect("schedules a due slot once, with a new scan, and advances the slot", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId, baseline, policy } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      expect(Arr.map(yield* monitoring.dueSites(), (row) => row.id)).toEqual([siteId]);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const first = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "2026-10-30",
        nextRunAt: 4 * DAY,
      });
      expect(first.scanCreated).toBe(true);
      expect([first.run.scheduled_for, first.run.policy_id, first.run.baseline_scan_id]).toEqual([
        2 * DAY,
        policy.id,
        baseline.id,
      ]);
      // A second scheduler with the same stale read loses.
      const second = yield* Effect.flip(
        monitoring.scheduleSite({
          site: due,
          methodologyVersion: "2026-10-30",
          nextRunAt: 4 * DAY,
        }),
      );
      expect(second._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* monitoring.dueSites()).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reuses an active user scan for the run and creates no scan", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { websiteId, siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const userScan = yield* pendingScan(websiteId);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const scheduled = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "x",
        nextRunAt: 4 * DAY,
      });
      expect(scheduled.scanCreated).toBe(false);
      expect(scheduled.run.scan_id).toBe(userScan.id);
      // A reused scan needs no start, so the batch writes no outbox row.
      expect(scheduled.outboxId).toBeNull();
      expect(yield* monitoring.unsentOutbox(3 * DAY)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("attaches a run to the active scan only, and creates no scan", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const { websiteId, siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const input = {
        site: due,
        methodologyVersion: "x",
        nextRunAt: 4 * DAY,
        attachActiveScan: true,
      };
      const none = yield* Effect.flip(monitoring.scheduleSite(input));
      expect(none._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* sql`SELECT count(*) AS n FROM scans WHERE website_id = ${websiteId}`).toEqual([
        { n: 1 },
      ]);
      const active = yield* pendingScan(websiteId);
      const attached = yield* monitoring.scheduleSite(input);
      expect([attached.scanCreated, attached.run.scan_id]).toEqual([false, active.id]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("writes an outbox row for a new scan, and claims it once", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const created = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "x",
        nextRunAt: 4 * DAY,
      });
      const outboxId = created.outboxId ?? "";
      expect(created.scanCreated).toBe(true);
      yield* TestClock.setTime(4 * DAY);
      const unsent = yield* monitoring.unsentOutbox(4 * DAY);
      expect(Arr.map(unsent, (row) => [row.id, row.kind, row.payload])).toEqual([
        [outboxId, "scan_start", { scan_id: created.run.scan_id, run_id: created.run.id }],
      ]);
      // One sender holds the row; a failed send frees it; a sent row stays sent.
      expect(Option.isSome(yield* monitoring.claimOutbox(outboxId))).toBe(true);
      expect(Option.isNone(yield* monitoring.claimOutbox(outboxId))).toBe(true);
      expect(yield* monitoring.unsentOutbox(4 * DAY)).toEqual([]);
      yield* monitoring.finishOutbox(outboxId, "failed");
      expect(yield* monitoring.unsentOutbox(4 * DAY)).toHaveLength(1);
      expect(Option.isSome(yield* monitoring.claimOutbox(outboxId))).toBe(true);
      yield* monitoring.finishOutbox(outboxId, "sent");
      expect(Option.isNone(yield* monitoring.claimOutbox(outboxId))).toBe(true);
      expect(yield* monitoring.unsentOutbox(4 * DAY)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stops the outbox sweep at 5 attempts of one row", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const { outboxId } = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "x",
        nextRunAt: 4 * DAY,
      });
      for (const _attempt of Arr.range(1, OUTBOX_MAX_ATTEMPTS - 1)) {
        yield* monitoring.claimOutbox(outboxId ?? "");
        yield* monitoring.finishOutbox(outboxId ?? "", "failed");
      }
      expect(yield* monitoring.unsentOutbox(3 * DAY)).toHaveLength(1);
      yield* monitoring.claimOutbox(outboxId ?? "");
      yield* monitoring.finishOutbox(outboxId ?? "", "failed");
      expect(yield* monitoring.unsentOutbox(3 * DAY)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("defers a due slot and keeps the logical slot", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      expect(yield* monitoring.deferDueSite(siteId, 2 * DAY, 3 * DAY + 600_000)).toBe(true);
      expect(yield* monitoring.deferDueSite(siteId, 2 * DAY, 3 * DAY + 600_000)).toBe(false);
      const deferred = Option.getOrThrow(yield* monitoring.getSite(siteId));
      expect([deferred.next_run_at, deferred.deferred_scheduled_for]).toEqual([
        3 * DAY + 600_000,
        2 * DAY,
      ]);
      yield* TestClock.setTime(3 * DAY + 600_000);
      const scheduled = yield* monitoring.scheduleSite({
        site: deferred,
        methodologyVersion: "x",
        nextRunAt: 3 * DAY,
      });
      expect(scheduled.run.scheduled_for).toBe(2 * DAY);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring schedule additions", () => {
  it.effect("reuses a scan from the cooldown and creates no scan", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { websiteId, siteId } = yield* activeSite;
      const recent = yield* completedScan(websiteId, { score: 70, at: 3 * DAY - 60_000 });
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const scheduled = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "2026-10-30",
        nextRunAt: 4 * DAY,
        reuseScanId: recent.id,
      });
      expect(scheduled.scanCreated).toBe(false);
      expect(scheduled.run.scan_id).toBe(recent.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses to reuse a scan that is not a completed scan of the website", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      const other = yield* website("other.example");
      const foreign = yield* completedScan(other.id, { score: 70, at: 3 * DAY - 60_000 });
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const failed = yield* Effect.flip(
        monitoring.scheduleSite({
          site: due,
          methodologyVersion: "2026-10-30",
          nextRunAt: 4 * DAY,
          reuseScanId: foreign.id,
        }),
      );
      expect(failed._tag).toBe("@isagentready/db/BatchConflict");
      const unchanged = Option.getOrThrow(yield* monitoring.getSite(siteId));
      expect(unchanged.next_run_at).toBe(2 * DAY);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("activates a site once, only with a policy and a verified access channel", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* website("activate.example");
      const baseline = yield* completedScan(site.id, { score: 60, at: 1_000 });
      const siteId = yield* monitoredSite(site.id);
      yield* sql`UPDATE monitored_sites SET access_email = 'Owner@Example.com',
        access_email_key = 'owner@example.com', access_email_digest = ${new Uint8Array(32)},
        access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      const event = {
        kind: "schedule_updated" as const,
        eventKey: "activation:1",
        data: { schedule: "daily" },
        occurredAt: 1_000,
      };
      const activate = Effect.gen(function* () {
        const current = Option.getOrThrow(yield* monitoring.getSite(siteId));
        return yield* monitoring.activateSite({
          snapshot: current,
          schedule: "daily",
          nextRunAt: 2 * DAY,
          event,
        });
      });
      // Without a policy.
      expect((yield* Effect.flip(activate))._tag).toBe("@isagentready/db/BatchConflict");
      yield* monitoring.createPolicy({
        siteId,
        expectedPolicyVersion: 0,
        requestId: "policy-a",
        methodologyVersion: "2026-10-30",
        profile: "stable_core",
        baselineScanId: baseline.id,
        requiredChecks: [],
        exceptions: [],
        event: null,
      });
      // Without a verified access-managed channel.
      expect((yield* Effect.flip(activate))._tag).toBe("@isagentready/db/BatchConflict");
      const channel = yield* monitoring.createChannel({
        siteId,
        requestId: "access",
        kind: "email",
        target: "owner@example.com",
        accessManaged: true,
        event: null,
      });
      yield* monitoring.verifyChannel(channel.id, 1);
      const activated = yield* activate;
      expect([activated.schedule, activated.next_run_at]).toEqual(["daily", 2 * DAY]);
      // A second activation fails: the site has a schedule.
      expect((yield* Effect.flip(activate))._tag).toBe("@isagentready/db/BatchConflict");
      const events = yield* monitoring.events(siteId);
      expect(Arr.map(events, (row) => row.event_key)).toEqual(["activation:1"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads a policy only within its own site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId, policy } = yield* activeSite;
      const other = yield* monitoredSite((yield* website("policy-other.example")).id);
      expect(Option.isSome(yield* monitoring.getPolicy(siteId, policy.id))).toBe(true);
      expect(Option.isNone(yield* monitoring.getPolicy(other, policy.id))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a rotated webhook secret is pending until its own version is settled", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      const channel = yield* monitoring.createChannel({
        siteId,
        requestId: "hook",
        kind: "webhook",
        target: "https://hooks.example/a",
        accessManaged: false,
        event: null,
      });
      const verified = Option.getOrThrow(
        yield* monitoring.settleWebhookChannel(channel.id, 1, "verified"),
      );
      expect(verified.status).toBe("verified");
      const rotated = Option.getOrThrow(yield* monitoring.bumpSecretVersion(siteId, channel.id));
      expect([rotated.status, rotated.secret_version]).toEqual(["pending", 2]);
      // The answer to a request under the old secret does not count.
      expect(Option.isNone(yield* monitoring.settleWebhookChannel(channel.id, 1, "verified"))).toBe(
        true,
      );
      const disabled = Option.getOrThrow(
        yield* monitoring.settleWebhookChannel(channel.id, 2, "disabled"),
      );
      expect(disabled.status).toBe("disabled");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring authorization in the batch", () => {
  it.effect("refuses a channel for a site without a current verified ownership", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const pending = yield* monitoredSite((yield* website("pending-channel.example")).id, {
        status: "pending",
      });
      const expired = yield* monitoredSite((yield* website("expired-channel.example")).id, {
        ownershipExpiresAt: 1,
      });
      const create = (siteId: string) =>
        monitoring.createChannel({
          siteId,
          requestId: "c1",
          kind: "webhook",
          target: "https://hooks.example/a",
          accessManaged: false,
          event: null,
        });
      yield* TestClock.setTime(10);
      expect((yield* Effect.flip(create(pending)))._tag).toBe("@isagentready/db/BatchConflict");
      expect((yield* Effect.flip(create(expired)))._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* monitoring.channels(pending)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("checks the management token inside the batch of the action", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* activeSite;
      const token = new Uint8Array(32).fill(9);
      yield* sql`UPDATE monitored_sites SET management_token_digest = ${token} WHERE id = ${siteId}`;
      const channel = yield* monitoring.createChannel({
        siteId,
        requestId: "hook",
        kind: "webhook",
        target: "https://hooks.example/a",
        accessManaged: false,
        event: null,
        authorization: monitoring.statements.authorizeManagementToken(siteId, token, "current", 0),
      });
      const replaced = new Uint8Array(32).fill(8);
      const stale = monitoring.statements.authorizeManagementToken(siteId, replaced, "current", 0);
      expect(
        (yield* Effect.flip(monitoring.bumpSecretVersion(siteId, channel.id, stale)))._tag,
      ).toBe("@isagentready/db/BatchConflict");
      expect(
        (yield* Effect.flip(monitoring.deleteChannel(siteId, channel.id, null, stale)))._tag,
      ).toBe("@isagentready/db/BatchConflict");
      const current = monitoring.statements.authorizeManagementToken(siteId, token, "current", 0);
      const bumped = Option.getOrThrow(
        yield* monitoring.bumpSecretVersion(siteId, channel.id, current),
      );
      expect(bumped.secret_version).toBe(2);
      // An unknown channel gives none, not an error.
      expect(Option.isNone(yield* monitoring.bumpSecretVersion(siteId, "missing", current))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring evaluation", () => {
  /** A scheduled run whose scan completed. */
  const evaluatedSetup = Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const scanning = yield* Scanning;
    const setup = yield* activeSite;
    yield* TestClock.setTime(3 * DAY);
    const due = Option.getOrThrow(yield* monitoring.getSite(setup.siteId));
    const { run } = yield* monitoring.scheduleSite({
      site: due,
      methodologyVersion: "x",
      nextRunAt: 3 * DAY,
    });
    yield* scanning.failScan(run.scan_id, "boom");
    const channel = yield* monitoring.createChannel({
      siteId: setup.siteId,
      requestId: "c1",
      kind: "webhook",
      target: "https://hooks.example/",
      accessManaged: false,
      event: null,
    });
    yield* (yield* SqlClient.SqlClient)`UPDATE monitoring_channels SET status = 'verified' WHERE id = ${channel.id}`;
    return { ...setup, run, channel };
  });

  const evaluation = (run: { readonly id: string }) => ({
    status: "scan_failed" as const,
    conclusion: "failure" as const,
    severity: "critical" as const,
    methodologyChanged: false,
    result: { conclusion: "failure" },
    alert: {
      kind: "regression" as const,
      eventKey: `run:${run.id}:regression`,
      payload: {},
      mcpEventName: "monitoring.regression" as const,
    },
  });

  it.effect(
    "evaluates a run once and creates one alert with one delivery per verified channel",
    () =>
      Effect.gen(function* () {
        const monitoring = yield* Monitoring;
        const { run } = yield* evaluatedSetup;
        expect(yield* monitoring.awaitingRuns()).toEqual([
          { id: run.id, siteId: run.monitored_site_id },
        ]);
        expect(Arr.map(yield* monitoring.listRuns(run.monitored_site_id), (row) => row.id)).toEqual(
          [run.id],
        );
        expect(yield* monitoring.listRuns(run.monitored_site_id, { before: run })).toEqual([]);
        const stored = yield* monitoring.persistEvaluation({ run, ...evaluation(run) });
        expect([stored.run.status, stored.run.result]).toEqual([
          "scan_failed",
          { conclusion: "failure" },
        ]);
        expect(Arr.map(stored.deliveries, (delivery) => delivery.kind)).toEqual(["webhook"]);
        expect(stored.deliveries[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
        const again = yield* Effect.flip(monitoring.persistEvaluation({ run, ...evaluation(run) }));
        expect(again._tag).toBe("@isagentready/db/BatchConflict");
        expect(yield* monitoring.alertsForRuns(run.monitored_site_id, [run.id])).toHaveLength(1);
        // Another site cannot read the alert or its deliveries by their ids.
        const [alert] = yield* monitoring.alertsForRuns(run.monitored_site_id, [run.id]);
        expect(
          yield* monitoring.deliveriesForAlerts(run.monitored_site_id, [alert?.id ?? ""]),
        ).toHaveLength(1);
        const other = yield* monitoredSite((yield* website("other.example")).id);
        expect(yield* monitoring.alertsForRuns(other, [run.id])).toEqual([]);
        expect(yield* monitoring.deliveriesForAlerts(other, [alert?.id ?? ""])).toEqual([]);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id, verified_at,
            inserted_at, updated_at)
          VALUES ('00000000-0000-4000-8000-0000000000a1', 'owner@example.com', 'owner@example.com',
            ${new Uint8Array(32)}, 'k1', 0, 0, 0)`;
        yield* sql`INSERT INTO monitoring_memberships (id, account_id, monitored_site_id, role, inserted_at, updated_at)
          VALUES ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000a1',
            ${run.monitored_site_id}, 'owner', 0, 0)`;
        const latest = yield* monitoring.latestRunsForAccount(
          "00000000-0000-4000-8000-0000000000a1",
        );
        expect(latest.get(run.monitored_site_id)?.id).toBe(run.id);
        expect(
          (yield* monitoring.latestRunsForAccount("00000000-0000-4000-8000-0000000000a2")).size,
        ).toBe(0);
        expect(yield* monitoring.awaitingRuns()).toEqual([]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([true, false])("stores the methodology change flag as %s", (methodologyChanged) =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { run } = yield* evaluatedSetup;
      const stored = yield* monitoring.persistEvaluation({
        run,
        ...evaluation(run),
        methodologyChanged,
      });
      expect(stored.run.methodology_changed).toBe(methodologyChanged);
    }).pipe(Effect.provide(layer)),
  );

  // The access-managed e-mail channel does not count against the limit of ten,
  // so a site can have eleven verified channels. Each gets its delivery.
  it.effect("creates one delivery for each verified channel, also above ten", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const { run, siteId } = yield* evaluatedSetup;
      for (const index of Arr.range(2, 10)) {
        const channel = yield* monitoring.createChannel({
          siteId,
          requestId: `c${index}`,
          kind: "email",
          target: `u${index}@example.com`,
          accessManaged: false,
          event: null,
        });
        yield* sql`UPDATE monitoring_channels SET status = 'verified' WHERE id = ${channel.id}`;
      }
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
          secret_version, access_managed, inserted_at, updated_at)
        VALUES ('00000000-0000-4000-8000-0000000000c1', ${siteId}, 'managed', 'email', 'owner@example.com', 'owner@example.com',
          'verified', 1, 1, 0, 0)`;
      const stored = yield* monitoring.persistEvaluation({ run, ...evaluation(run) });
      expect(stored.deliveries).toHaveLength(11);
      for (const delivery of stored.deliveries) {
        expect(delivery.id).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
      }
      expect(new Set(Arr.map(stored.deliveries, (delivery) => delivery.id)).size).toBe(11);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("waits while an earlier run of the site is still pending", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const { siteId, run, policy, baseline } = yield* evaluatedSetup;
      yield* sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
        scheduled_for, status, methodology_changed, inserted_at, updated_at)
        VALUES ('00000000-0000-4000-8000-0000000000e1', ${siteId}, ${baseline.id}, ${policy.id}, ${baseline.id},
          ${DAY}, 'awaiting_scan', 0, 0, 0)`;
      expect(yield* monitoring.earlierRunPending(run)).toBe(true);
      const blocked = yield* Effect.flip(monitoring.persistEvaluation({ run, ...evaluation(run) }));
      expect(blocked._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "claims a delivery once, frees a stale claim, and ignores a lost claim; lists unsent deliveries",
    () =>
      Effect.gen(function* () {
        const monitoring = yield* Monitoring;
        const { run } = yield* evaluatedSetup;
        const { deliveries } = yield* monitoring.persistEvaluation({ run, ...evaluation(run) });
        const id = deliveries[0]?.id ?? "";
        expect((yield* monitoring.unsentDeliveriesOfRun(run.id)).deliveries).toEqual(
          Arr.map(deliveries, (delivery) => ({ id: delivery.id, kind: delivery.kind })),
        );
        const claim = Option.getOrThrow(yield* monitoring.claimDelivery(id, "webhook"));
        expect(claim.delivery.attempts).toBe(1);
        // A claimed delivery is no longer unsent.
        expect(
          Arr.map((yield* monitoring.unsentDeliveriesOfRun(run.id)).deliveries, (row) => row.id),
        ).not.toContain(id);
        expect(Option.isNone(yield* monitoring.claimDelivery(id, "webhook"))).toBe(true);
        yield* TestClock.adjust(DELIVERY_CLAIM_TIMEOUT_MS + 1);
        const second = Option.getOrThrow(yield* monitoring.claimDelivery(id, "webhook"));
        expect(second.delivery.attempts).toBe(2);
        expect(yield* monitoring.finishDelivery(claim, { status: "delivered" })).toBe(false);
        expect(
          yield* monitoring.finishDelivery(second, {
            status: "failed",
            error: "receiver_gone",
            disableChannel: true,
          }),
        ).toBe(true);
        const [channel] = yield* monitoring.channels(second.channel.monitored_site_id);
        expect(channel?.status).toBe("disabled");
        expect(Option.isNone(yield* monitoring.claimDelivery(id, "webhook"))).toBe(true);
      }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring sites and channels", () => {
  it.effect("changes a site only from an unchanged snapshot", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      const read = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const snapshot = { id: read.id, updated_at: read.updated_at, status: read.status };
      const paused = yield* monitoring.changeSite(
        snapshot,
        { status: "paused", schedule: null, next_run_at: null },
        [{ kind: "monitoring_paused", eventKey: "paused:1", data: {}, occurredAt: 5 }],
      );
      expect([paused.status, paused.schedule]).toEqual(["paused", null]);
      const stale = yield* Effect.flip(monitoring.changeSite(snapshot, { status: "verified" }));
      expect(stale._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* monitoring.getSite(siteId)).status).toBe("paused");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("evaluates authorization statements before applying site changes", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      const read = Option.getOrThrow(yield* monitoring.getSite(siteId));
      // Rotating management_token_digest must authorize against the pre-change token digest.
      const nextDigest = new Uint8Array(32).fill(9);
      const updated = yield* monitoring.changeSite(
        { id: read.id, updated_at: read.updated_at },
        { management_token_digest: nextDigest },
        [],
        monitoring.statements.authorizeManagementToken(
          siteId,
          read.management_token_digest,
          "current",
          0,
        ),
      );
      expect(updated.management_token_digest).toEqual(nextDigest);
    }).pipe(Effect.provide(layer)),
  );

  // A full row is assignable to the changes type. Only the allowed columns may change.
  it.effect("changes only the allowed columns of a site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId, websiteId } = yield* activeSite;
      const read = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const other = yield* website("other.example");
      const fullRow: MonitoredSiteRow = {
        ...read,
        website_id: other.id,
        current_policy_version: 99,
        inserted_at: 123,
        status: "paused",
      };
      const changed = yield* monitoring.changeSite(
        { id: read.id, updated_at: read.updated_at },
        fullRow,
      );
      expect([
        changed.status,
        changed.website_id,
        changed.current_policy_version,
        changed.inserted_at,
      ]).toEqual(["paused", websiteId, read.current_policy_version, read.inserted_at]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("replaces only an expired pending claim", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const web = yield* website("claim.example");
      const claim = (byte: number, expiresAt: number) =>
        monitoring.claimSite({
          websiteId: web.id,
          locale: "en",
          tokenDigest: new Uint8Array(32).fill(byte),
          challengeExpiresAt: expiresAt,
        });
      const first = Option.getOrThrow(yield* claim(1, 1_000));
      expect(first.ownership_token_version).toBe(1);
      expect(Option.isNone(yield* claim(2, 5_000))).toBe(true);
      yield* TestClock.setTime(1_000);
      const replaced = Option.getOrThrow(yield* claim(3, 9_000));
      expect([replaced.id, replaced.ownership_token_version]).toEqual([first.id, 2]);
      const verifiedSite = yield* monitoredSite((yield* website("taken.example")).id);
      expect(Option.isSome(yield* monitoring.getSite(verifiedSite))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("limits a site to ten channels and keeps a repeated request idempotent", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const { siteId } = yield* activeSite;
      const create = (index: number) =>
        monitoring.createChannel({
          siteId,
          requestId: `c${index}`,
          kind: "webhook",
          target: `https://hooks.example/${index}`,
          accessManaged: false,
          event: null,
        });
      for (const index of Arr.range(1, 10)) {
        expect((yield* create(index)).created).toBe(true);
      }
      const replay = yield* create(1);
      expect([replay.target, replay.created]).toEqual(["https://hooks.example/1", false]);
      expect((yield* Effect.flip(create(11)))._tag).toBe("@isagentready/db/BatchConflict");
      const channelId = Option.getOrThrow(Arr.head(yield* monitoring.channels(siteId))).id;
      const bumped = Option.getOrThrow(yield* monitoring.bumpSecretVersion(siteId, channelId));
      expect(bumped.secret_version).toBe(2);
      expect(Option.isNone(yield* monitoring.verifyChannel(channelId, 1))).toBe(true);
      // A webhook channel is never verified through the e-mail path.
      expect(Option.isNone(yield* monitoring.verifyChannel(channelId, 2))).toBe(true);
      yield* monitoring.deleteChannel(siteId, channelId, null);
      expect(yield* monitoring.channels(siteId)).toHaveLength(9);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("deletes a site with its events through the cascade", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* activeSite;
      const direct = yield* Effect.flip(
        sql`DELETE FROM monitoring_events WHERE monitored_site_id = ${siteId}`,
      );
      expect(direct.message).toMatch(/immutable|cannot|events/i);
      expect(yield* monitoring.deleteSite(siteId)).toBe(true);
      expect(Option.isNone(yield* monitoring.getSite(siteId))).toBe(true);
      expect(yield* monitoring.deleteSite(siteId)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring ownership", () => {
  // Port of `record_exact_proof_failure/3`: the third failure loses the
  // ownership and alerts every verified channel about the latest run.
  it.effect("records a lost ownership with an alert on the latest run", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const setup = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const due = Option.getOrThrow(yield* monitoring.getSite(setup.siteId));
      const { run } = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "x",
        nextRunAt: 4 * DAY,
      });
      for (const target of ["a@example.com", "b@example.com"]) {
        const channel = yield* monitoring.createChannel({
          siteId: setup.siteId,
          requestId: target,
          kind: "email",
          target,
          accessManaged: false,
          event: null,
        });
        yield* sql`UPDATE monitoring_channels SET status = 'verified' WHERE id = ${channel.id}`;
      }
      const site = Option.getOrThrow(yield* monitoring.getSite(setup.siteId));
      const lose = (snapshot: MonitoredSiteRow) =>
        monitoring.markOwnershipLost({
          snapshot: { id: snapshot.id, updated_at: snapshot.updated_at, status: snapshot.status },
          changes: { status: "ownership_lost", ownership_failure_count: 3, schedule: null },
          event: {
            kind: "ownership_lost",
            eventKey: "ownership-lost:1",
            data: {},
            occurredAt: 3 * DAY,
          },
          alert: { eventKey: "ownership-lost:1", payload: { event: "ownership_lost" } },
        });
      const lost = yield* lose(site);
      expect(lost.site.status).toBe("ownership_lost");
      expect(lost.deliveries).toHaveLength(2);
      const alerts = yield* sql`SELECT run_id, json_extract(payload, '$.run_id') AS payload_run
        FROM monitoring_alerts WHERE event_key = 'ownership-lost:1'`;
      expect(alerts).toEqual([{ run_id: run.id, payload_run: run.id }]);
      // The snapshot is stale now.
      expect((yield* Effect.flip(lose(site)))._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("records a lost ownership without an alert when the site has no runs", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const site = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const lost = yield* monitoring.markOwnershipLost({
        snapshot: { id: site.id, updated_at: site.updated_at },
        changes: { status: "ownership_lost" },
        event: { kind: "ownership_lost", eventKey: "lost:1", data: {}, occurredAt: 0 },
        alert: { eventKey: "lost:1", payload: {} },
      });
      expect(lost.site.status).toBe("ownership_lost");
      expect(lost.deliveries).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  // Port of `confirm_recovery_transaction/2`: a verified e-mail channel is required.
  it.effect("replaces the credential of a recovered site only with a verified e-mail channel", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const confirm = Effect.flatMap(monitoring.getSite(siteId), (found) => {
        const site = Option.getOrThrow(found);
        return monitoring.confirmRecovery({ id: site.id, updated_at: site.updated_at }, 1, {
          ownership_token_version: 2,
          management_token_digest: new Uint8Array(32).fill(7),
        });
      });
      expect((yield* Effect.flip(confirm))._tag).toBe("@isagentready/db/BatchConflict");
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-1', ${siteId}, 'r-1', 'email', 'owner@example.com', 'owner@example.com', 'verified', 1, 0, 0, 0)`;
      expect((yield* confirm).ownership_token_version).toBe(2);
    }).pipe(Effect.provide(layer)),
  );

  // Elixir records the event and the alert only when the status moves to
  // `ownership_lost`.
  it.effect("refuses a second ownership loss for a site that lost it before", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id, { status: "ownership_lost" });
      const site = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const refused = yield* Effect.flip(
        monitoring.markOwnershipLost({
          snapshot: { id: site.id, updated_at: site.updated_at, status: site.status },
          changes: { status: "ownership_lost", ownership_failure_count: 4 },
          event: { kind: "ownership_lost", eventKey: "lost:again", data: {}, occurredAt: 0 },
          alert: { eventKey: "lost:again", payload: {} },
        }),
      );
      expect(refused._tag).toBe("@isagentready/db/BatchConflict");
      const events =
        yield* sql`SELECT count(*) AS n FROM monitoring_events WHERE monitored_site_id = ${siteId}`;
      expect(events).toEqual([{ n: 0 }]);
    }).pipe(Effect.provide(layer)),
  );

  // `confirm_recovery_transaction/2` always compares the token version.
  it.effect("refuses a recovery link of another token version", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-1', ${siteId}, 'r-1', 'email', 'owner@example.com', 'owner@example.com', 'verified', 1, 0, 0, 0)`;
      const site = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const refused = yield* Effect.flip(
        monitoring.confirmRecovery({ id: site.id, updated_at: site.updated_at }, 7, {
          ownership_token_version: 8,
          management_token_digest: new Uint8Array(32).fill(7),
        }),
      );
      expect(refused._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring reads for the delivery workers", () => {
  it.effect("reads a website and a delivery by id", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const scanning = yield* Scanning;
      const site = yield* website("reads.example");
      expect(Option.getOrThrow(yield* scanning.getWebsite(site.id)).domain).toBe("reads.example");
      expect(Option.isNone(yield* scanning.getWebsite("missing"))).toBe(true);
      expect(Option.isNone(yield* monitoring.getDelivery("missing"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring evaluation sweeper", () => {
  it.effect("lists waiting runs of ended scans with their site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const scanning = yield* Scanning;
      const { siteId } = yield* activeSite;
      yield* TestClock.setTime(3 * DAY);
      const due = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const { run } = yield* monitoring.scheduleSite({
        site: due,
        methodologyVersion: "2026-10-30",
        nextRunAt: 4 * DAY,
      });
      expect(yield* monitoring.awaitingRuns()).toEqual([]);
      yield* scanning.failScan(run.scan_id, "boom");
      expect(yield* monitoring.awaitingRuns()).toEqual([{ id: run.id, siteId }]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Monitoring.latestScheduleEvent", () => {
  const log: Array<RecordedStatement> = [];
  const recordingLayer = Layer.merge(Monitoring.layer, Scanning.layer).pipe(
    Layer.provideMerge(Layer.merge(recordingSqliteTestLayer(log), SecureRandom.layerWebCrypto)),
  );

  it.effect("reads the newest schedule event of the site from the timeline index", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* monitoredSite((yield* website("a.example")).id);
      const other = yield* monitoredSite((yield* website("b.example")).id);
      expect(Option.isNone(yield* monitoring.latestScheduleEvent(siteId))).toBe(true);
      for (const [id, site, kind, at] of [
        ["old", siteId, "schedule_updated", 1],
        ["new", siteId, "schedule_updated", 2],
        ["pause", siteId, "monitoring_paused", 3],
        ["other", other, "schedule_updated", 4],
      ] as const) {
        yield* sql`INSERT INTO monitoring_events
            (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
          VALUES (${id}, ${site}, ${kind}, ${id}, '{"schedule":"weekly"}', ${at}, 1)`;
      }
      const latest = Option.getOrThrow(yield* monitoring.latestScheduleEvent(siteId));
      expect(latest).toMatchObject({ id: "new", data: { schedule: "weekly" } });

      const read = Option.getOrThrow(
        Arr.findLast(log, (entry) => Str.startsWith("SELECT * FROM monitoring_events")(entry.sql)),
      );
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${read.sql}`,
        read.params,
      );
      // One step: the index gives the order, without a scan of the table or a sort.
      expect(Arr.map(plan, (step) => step.detail)).toEqual([
        expect.stringContaining("monitoring_events_timeline_index (monitored_site_id=?)"),
      ]);
    }).pipe(Effect.provide(recordingLayer)),
  );
});
