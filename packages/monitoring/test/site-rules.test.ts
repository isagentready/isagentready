/**
 * The rules of the actions on a monitored site: the claim, the token, the
 * owner updates, the first schedule, the policy request and the history.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { opaqueKey } from "../src/EventData.ts";
import { recheckOwnership } from "../src/OwnershipChecks.ts";
import {
  activateSite,
  authorizeManagementToken,
  createClaim,
  createPolicy,
  deleteSite,
  getRun,
  isUuid,
  listRuns,
  runStatusCode,
  updateSite,
} from "../src/Sites.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

/** The time of each action. The fixture creates its site earlier on this day. */
const NOW = 10_000;
const UNKNOWN = "00000000-0000-4000-8000-000000000000";
const transition = { reason: "invalid_state_transition" };
const notFound = { _tag: "@isagentready/monitoring/NotFound" };

/** A verified site and the actor of its management token. */
const owned = (domain: string, options: Parameters<typeof verifiedSite>[1] = {}) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain, options);
    const { actor } = yield* authorizeManagementToken({
      siteId: setup.site.id,
      token: setup.token,
      requirement: "current",
    });
    yield* TestClock.setTime(NOW);
    return { ...setup, actor, siteId: setup.site.id };
  });

const events = (siteId: string) =>
  Effect.gen(function* () {
    return Arr.map(yield* (yield* Monitoring).events(siteId), (event) => ({
      kind: event.kind,
      data: event.data,
      at: event.occurred_at,
    }));
  });

/** Replaces the management token, as a recovery does. */
const replaceToken = (siteId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitored_sites SET management_token_digest = ${new Uint8Array(32).fill(1)}
      WHERE id = ${siteId}`;
  });

describe("Claim", () => {
  it.effect("names the field of a bad claim", () =>
    Effect.gen(function* () {
      const long = Str.padEnd(2049, "a")("https://claim-input.example.com/");
      const refused = (url: unknown, locale: unknown) => Effect.flip(createClaim({ url, locale }));
      expect(yield* refused("https://claim-input.example.com", "de")).toMatchObject({
        field: "locale",
        code: "invalid_locale",
      });
      for (const url of [7, undefined, long]) {
        expect(yield* refused(url, "en")).toMatchObject({ field: "url", code: "invalid_url" });
      }
      const accepted = yield* createClaim({ url: Str.slice(long, 0, 2048), locale: "nl" });
      expect([accepted.site.locale, accepted.domain]).toEqual(["nl", "claim-input.example.com"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives a challenge that proves the ownership of the claimed site", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const claim = yield* createClaim({ url: "https://claim-proof.example.com", locale: "en" });
      expect(claim.site.challenge_expires_at).toBe(NOW + DAY);
      yield* Ref.set(
        (yield* Harness).replies,
        new Map([[claim.proofUrl, [{ status: 200, body: claim.challenge }]]]),
      );
      expect(yield* recheckOwnership(claim.site.id)).toMatchObject({
        outcome: { kind: "verified" },
        site: { status: "verified" },
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tells a pending claim apart from a site that is already monitored", () =>
    Effect.gen(function* () {
      yield* owned("claim-taken.example.com");
      expect(
        yield* Effect.flip(createClaim({ url: "https://claim-taken.example.com", locale: "en" })),
      ).toMatchObject({ reason: "domain_already_monitored" });
      const url = "https://claim-pending.example.com";
      yield* createClaim({ url, locale: "en" });
      yield* TestClock.adjust(DAY - 1);
      expect(yield* Effect.flip(createClaim({ url, locale: "en" }))).toMatchObject({
        reason: "claim_pending",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Management token", () => {
  it.effect("refuses a malformed token also when the compared digests are equal", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* owned("token-zero.example.com");
      const refused = (id: string) =>
        Effect.flip(authorizeManagementToken({ siteId: id, token: "x", requirement: "any" }));
      // An unknown site and a malformed token both compare the fixed digest.
      expect(yield* refused(UNKNOWN)).toMatchObject(notFound);
      yield* sql`UPDATE monitored_sites SET management_token_digest = ${new Uint8Array(32)}
        WHERE id = ${siteId}`;
      expect(yield* refused(siteId)).toMatchObject(notFound);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Owner update", () => {
  it.effect("changes the locale alone and ignores a locale that is not supported", () =>
    Effect.gen(function* () {
      const { actor, siteId, site } = yield* owned("update-locale.example.com");
      const update = (params: unknown) => updateSite({ actor, siteId, params });
      const dutch = yield* update({ locale: "nl" });
      expect(dutch).toMatchObject({
        locale: "nl",
        status: "verified",
        schedule: "daily",
        next_run_at: site.next_run_at,
      });
      expect((yield* update({ locale: "de" })).locale).toBe("nl");
      expect(yield* events(siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("records a schedule event only for another schedule, and keeps the next slot", () =>
    Effect.gen(function* () {
      const { actor, siteId, site } = yield* owned("update-schedule.example.com");
      const update = (params: unknown) => updateSite({ actor, siteId, params });
      yield* update({ schedule: "daily", status: "verified" });
      expect(yield* events(siteId)).toEqual([]);
      const weekly = yield* update({ schedule: "weekly" });
      expect([weekly.schedule, weekly.next_run_at]).toEqual(["weekly", site.next_run_at]);
      expect(yield* events(siteId)).toEqual([
        { kind: "schedule_updated", data: { schedule: "weekly" }, at: NOW },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("orders the resume before the schedule and records one event for each pause", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* owned("update-pause.example.com");
      const update = (params: unknown) => updateSite({ actor, siteId, params });
      yield* update({ status: "paused" });
      yield* update({ status: "paused" });
      yield* TestClock.setTime(2 * NOW);
      yield* update({ status: "verified", schedule: "daily" });
      expect(yield* events(siteId)).toEqual([
        { kind: "schedule_updated", data: { schedule: "daily" }, at: 2 * NOW + 1 },
        { kind: "monitoring_resumed", data: {}, at: 2 * NOW },
        { kind: "monitoring_paused", data: {}, at: NOW },
      ]);
      // The keys hold the time in microseconds, as the events of the Elixir app do.
      const stored = yield* (yield* Monitoring).events(siteId);
      expect(Arr.map(stored, (event) => event.event_key)).toEqual([
        yield* opaqueKey("schedule", 2 * NOW * 1000),
        yield* opaqueKey("status-resumed", 2 * NOW * 1000),
        yield* opaqueKey("status-paused", NOW * 1000),
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a wrong shape, a status of the app and a pause with a schedule", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* owned("update-refused.example.com");
      const refused = (params: unknown) => Effect.flip(updateSite({ actor, siteId, params }));
      for (const params of ["text", { schedule: 7 }, { status: 7 }]) {
        expect(yield* refused(params)).toMatchObject({ field: "params", code: "invalid_params" });
      }
      for (const params of [
        { status: "pending" },
        { status: "ownership_lost" },
        { status: "paused", schedule: "daily" },
      ]) {
        expect(yield* refused(params)).toMatchObject(transition);
      }
      expect(yield* events(siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("needs a current ownership, and a policy for a schedule", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { actor, siteId } = yield* owned("update-state.example.com", { schedule: null });
      const refused = (params: unknown) => Effect.flip(updateSite({ actor, siteId, params }));
      yield* sql`UPDATE monitored_sites SET current_policy_version = 0 WHERE id = ${siteId}`;
      expect(yield* refused({ schedule: "daily" })).toMatchObject({
        field: "schedule",
        code: "invalid_schedule",
      });
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${NOW} WHERE id = ${siteId}`;
      expect(yield* refused({ locale: "nl" })).toMatchObject(transition);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("changes nothing for a token that a recovery replaced", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* owned("update-replaced.example.com");
      yield* replaceToken(siteId);
      expect(
        yield* Effect.flip(updateSite({ actor, siteId, params: { status: "paused" } })),
      ).toMatchObject({ reason: "changed" });
      expect(yield* events(siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Site ids", () => {
  it("accepts the text of one UUID only", () => {
    expect([isUuid(UNKNOWN), isUuid(Str.toUpperCase(uuidV4Unsafe()))]).toEqual([true, true]);
    for (const value of [`x${UNKNOWN}`, `${UNKNOWN}x`, "", null, 7, [UNKNOWN]]) {
      expect([value, isUuid(value)]).toEqual([value, false]);
    }
  });
});

describe("First schedule", () => {
  /** A site without a schedule whose access e-mail has a verified managed channel. */
  const ready = (domain: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* owned(domain, { schedule: null });
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com',
          access_email_key = 'owner@example.com', access_email_digest = ${new Uint8Array(32)},
          access_email_digest_key_id = 'a1' WHERE id = ${site.siteId}`;
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${site.siteId}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
          'owner@example.com', 'verified', 1, 1, 1, 1, 1)`;
      return site;
    });

  it.effect("starts the schedule one interval from now and records it once", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* ready("activate.example.com");
      expect(yield* Effect.flip(activateSite({ actor, siteId, schedule: "hourly" }))).toMatchObject(
        { field: "schedule", code: "invalid_schedule" },
      );
      const active = yield* activateSite({ actor, siteId, schedule: "weekly" });
      expect([active.schedule, active.next_run_at]).toEqual(["weekly", NOW + 7 * DAY]);
      expect(yield* events(siteId)).toEqual([
        { kind: "schedule_updated", data: { schedule: "weekly" }, at: NOW },
      ]);
      expect(yield* Effect.flip(activateSite({ actor, siteId, schedule: "daily" }))).toMatchObject({
        reason: "already_active",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names the rule that a site does not meet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { actor, siteId } = yield* ready("activate-refused.example.com");
      const refused = Effect.map(
        Effect.flip(activateSite({ actor, siteId, schedule: "daily" })),
        (error) => ("reason" in error ? error.reason : error._tag),
      );
      for (const change of [
        sql`UPDATE monitoring_channels SET status = 'pending', verified_at = NULL`,
        sql`UPDATE monitoring_channels SET status = 'disabled', verified_at = 1`,
        sql`UPDATE monitoring_channels SET status = 'verified', verified_at = NULL`,
        sql`UPDATE monitoring_channels SET status = 'verified', verified_at = 1, access_managed = 0`,
        sql`UPDATE monitoring_channels SET access_managed = 1, target = 'x@example.com', target_key = 'x@example.com'`,
      ]) {
        yield* change;
        expect(yield* refused).toBe("missing_verified_email");
      }
      yield* sql`UPDATE monitored_sites SET current_policy_version = 0 WHERE id = ${siteId}`;
      expect(yield* refused).toBe("missing_policy");
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${siteId}`;
      expect(yield* refused).toBe("ownership_required");
      yield* sql`UPDATE monitored_sites SET status = 'verified', ownership_expires_at = ${NOW}
        WHERE id = ${siteId}`;
      expect(yield* refused).toBe("ownership_required");
      expect(yield* events(siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("starts nothing for a token that a recovery replaced", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* ready("activate-replaced.example.com");
      yield* replaceToken(siteId);
      expect(yield* Effect.flip(activateSite({ actor, siteId, schedule: "daily" }))).toMatchObject({
        reason: "changed",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Deletion", () => {
  it.effect("deletes the site of the token and no other site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const other = yield* owned("delete-other.example.com");
      const { actor, siteId } = yield* owned("delete-own.example.com");
      yield* deleteSite({ actor, siteId });
      expect(Option.isNone(yield* monitoring.getSite(siteId))).toBe(true);
      expect(Option.isSome(yield* monitoring.getSite(other.siteId))).toBe(true);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Policy request", () => {
  const bodyOf = (baselineId: string) => ({
    request_id: uuidV4Unsafe(),
    schema_version: "1",
    profile: "stable_core",
    baseline_scan_id: baselineId,
    required_checks: [{ id: "1.1", minimum_status: "pass" }],
    exceptions: [],
  });

  it.effect("records the version with the date of its baseline", () =>
    Effect.gen(function* () {
      const { actor, siteId, baseline } = yield* owned("policy-event.example.com");
      yield* TestClock.setTime(3 * DAY);
      const { policy } = yield* createPolicy({ actor, siteId, body: bodyOf(baseline.id) });
      expect(yield* events(siteId)).toEqual([
        {
          kind: "baseline_updated",
          data: { baseline_date: "1970-01-01", policy_version: policy.version },
          at: 3 * DAY,
        },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names a wrong body, a wrong request id and an unknown baseline", () =>
    Effect.gen(function* () {
      const { actor, siteId, baseline } = yield* owned("policy-refused.example.com");
      const problems = (body: unknown) =>
        Effect.map(Effect.flip(createPolicy({ actor, siteId, body })), (error) =>
          "problems" in error ? error.problems : error._tag,
        );
      const valid = bodyOf(baseline.id);
      expect(yield* problems("text")).toEqual([{ field: "params", code: "invalid_params" }]);
      expect(yield* problems({ ...valid, request_id: "x" })).toEqual([
        { field: "request_id", code: "invalid" },
      ]);
      for (const id of ["not-a-uuid", UNKNOWN]) {
        expect(yield* problems({ ...valid, baseline_scan_id: id })).toEqual([
          { field: "baseline_scan_id", code: "does_not_exist" },
        ]);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("stores no version for a token that a recovery replaced", () =>
    Effect.gen(function* () {
      const { actor, siteId, site, baseline } = yield* owned("policy-replaced.example.com");
      yield* replaceToken(siteId);
      expect(
        yield* Effect.flip(createPolicy({ actor, siteId, body: bodyOf(baseline.id) })),
      ).toMatchObject({ reason: "changed" });
      const policy = yield* (yield* Monitoring).currentPolicy(siteId);
      expect(Option.map(policy, (row) => row.version)).toEqual(
        Option.some(site.current_policy_version),
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Run history", () => {
  /** Adds runs with the ids 1 to `count`, the newest last. Each run has its own policy row. */
  const addRuns = (siteId: string, count: number) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const numbers = sql`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})`;
      const id = sql.literal("printf('%08d-0000-4000-8000-000000000000', i)");
      yield* sql`${numbers} INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id,
          schema_version, methodology_version, profile, baseline_scan_id, required_checks, inserted_at, updated_at)
        SELECT ${id}, p.monitored_site_id, i + 100, ${id}, '1', p.methodology_version, p.profile,
          p.baseline_scan_id, p.required_checks, i, i
        FROM n JOIN monitoring_policies AS p ON p.monitored_site_id = ${siteId} AND p.version = 1`;
      yield* sql`${numbers} INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id,
          baseline_scan_id, scheduled_for, status, inserted_at, updated_at)
        SELECT ${id}, p.monitored_site_id, p.baseline_scan_id, ${id}, p.baseline_scan_id, i,
          'awaiting_scan', i, i
        FROM n JOIN monitoring_policies AS p ON p.monitored_site_id = ${siteId} AND p.version = 1`;
    });

  const runId = (index: number): string =>
    `${Str.padStart(8, "0")(index.toString())}-0000-4000-8000-000000000000`;

  it.effect("gives 1 to 100 runs, 25 by default, before the cursor", () =>
    Effect.gen(function* () {
      const { siteId } = yield* owned("runs-page.example.com");
      yield* addRuns(siteId, 101);
      const size = (limit?: number) =>
        Effect.map(listRuns({ siteId, limit }), (runs) => runs.length);
      expect([
        yield* size(),
        yield* size(0),
        yield* size(-3),
        yield* size(2.9),
        yield* size(100),
        yield* size(101),
      ]).toEqual([25, 1, 1, 2, 100, 100]);
      const page = yield* listRuns({ siteId, limit: 2, before: runId(50) });
      expect(Arr.map(page, (run) => run.id)).toEqual([runId(49), runId(48)]);
      const first = yield* listRuns({ siteId, limit: 1, before: null });
      expect(Arr.map(first, (run) => run.id)).toEqual([runId(101)]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reads a run of its own site only", () =>
    Effect.gen(function* () {
      const { siteId } = yield* owned("runs-own.example.com");
      const other = yield* owned("runs-other.example.com");
      yield* addRuns(siteId, 1);
      expect(Option.map(yield* getRun(siteId, runId(1)), (run) => run.id)).toEqual(
        Option.some(runId(1)),
      );
      for (const [site, id] of [
        [other.siteId, runId(1)],
        [siteId, UNKNOWN],
        [siteId, "x"],
        [siteId, 7],
      ] as const) {
        expect(yield* getRun(site, id)).toEqual(Option.none());
      }
      for (const before of ["x", runId(1)]) {
        expect(yield* Effect.flip(listRuns({ siteId: other.siteId, before }))).toMatchObject({
          field: "before",
          code: "invalid_cursor",
        });
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it("gives the CI status code of each run", () => {
    expect([
      runStatusCode({ status: "awaiting_scan", conclusion: null }),
      runStatusCode({ status: "evaluated", conclusion: "failure" }),
      runStatusCode({ status: "scan_failed", conclusion: "error" }),
      runStatusCode({ status: "evaluated", conclusion: "success" }),
      runStatusCode({ status: "evaluated", conclusion: "neutral" }),
    ]).toEqual([202, 412, 503, 200, 200]);
  });
});
