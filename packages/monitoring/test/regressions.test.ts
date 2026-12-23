/**
 * Cases that an independent review of the port found. Each case failed on
 * the code before its fix. The letter and number name the finding in the
 * pull request.
 */
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Base64 from "effect/encoding/Base64";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { Scanning } from "@isagentready/db/Scanning";
import {
  deliverAccessEmail,
  requestLegacyMigration,
  requestSensitiveLink,
  requestSetup,
  saveSiteToWorkspace,
  sessionActor,
} from "../src/Access.ts";
import { createChannel } from "../src/Channels.ts";
import { deliverMcpEvent } from "../src/Deliveries.ts";
import { evaluateRun } from "../src/Evaluation.ts";
import { opaqueKey } from "../src/EventData.ts";
import { lateSiteAlarms, runSiteAlarm } from "../src/Jobs.ts";
import { nextAlarmAt } from "../src/Schedule.ts";
import { subscribe } from "../src/McpSubscriptions.ts";
import { ownershipEpisodeKey } from "../src/Ownership.ts";
import { authorizeManagementToken, deleteSite } from "../src/Sites.ts";
import { issueToken } from "../src/Tokens.ts";
import { sessionId, verifiedBrowserSite } from "./access-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { CALLBACK, queuedRegression, subscribeParams } from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const echoCallback = Effect.gen(function* () {
  yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ echo: true }]]]));
});

// A1. Elixir `issue_legacy_migration/6` checks the management token
// again under a row lock in the transaction of the issuance. The port takes a
// site row that the caller read before and writes without a token check.
it.effect("A1: legacy migration refuses a token that a recovery replaced", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site, token } = yield* verifiedSite("legacy.example.com");
    yield* TestClock.setTime(10 * DAY);
    const authorized = yield* authorizeManagementToken({
      siteId: site.id,
      token,
      requirement: "current",
    });
    // A recovery replaces the management token after the read.
    const replacement = yield* issueToken("management");
    yield* sql`UPDATE monitored_sites SET management_token_digest = ${replacement.digest}
      WHERE id = ${site.id}`;
    const result = yield* requestLegacyMigration({
      authorized,
      email: "attacker@example.net",
      locale: "en",
      ip: "203.0.113.9",
    });
    expect(result.issuance).toBeNull();
  }).pipe(Effect.provide(flowLayer)),
);

// A2. Elixir `issue_sensitive_request/6` routes an account session
// to the site through the owner membership (`MembershipService.route_site_id`).
// The port puts `monitored_site_id = <site>` in the session check, and an
// account session has no `monitored_site_id`.
it.effect("A2: a fresh account session can ask to change the access e-mail", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000_000);
    const { verified } = yield* verifiedBrowserSite("account-change.example.com");
    const saved = yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
    const accountSession = yield* sessionId(saved.sessionToken);
    const result = yield* Effect.result(
      requestSensitiveLink({
        sessionId: accountSession,
        siteId: verified.siteId,
        purpose: "change_email",
        email: "new-owner@example.com",
        locale: "en",
        ip: "203.0.113.1",
      }),
    );
    expect(result._tag === "Failure" ? result.failure._tag : "Success").toBe("Success");
  }).pipe(Effect.provide(flowLayer)),
);

// A8. Elixir computes `fresh?` when the action runs. The port fixes
// `freshSince` when it builds the actor, so a kept actor stays fresh.
it.effect("A8: a site actor built at sign-in is not fresh 20 minutes later", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000_000);
    const { verified } = yield* verifiedBrowserSite("fresh.example.com");
    const id = yield* sessionId(verified.sessionToken);
    const { actor } = yield* sessionActor({ sessionId: id, siteId: verified.siteId });
    yield* TestClock.setTime(1_000_000 + 20 * 60_000);
    const result = yield* Effect.result(deleteSite({ actor, siteId: verified.siteId }));
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(flowLayer)),
);

// A6. Elixir `Request.expiry/3` caps a setup link at the expiry of
// its setup. The port always gives 30 minutes.
it.effect("A6: a setup link does not outlive its setup", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(1_000_000);
    const first = yield* requestSetup({
      url: "https://cap.example.com",
      email: "o@example.com",
      locale: "en",
      ip: "1",
    });
    if (first.issuance === null) {
      return yield* Effect.die("no issuance");
    }
    yield* deliverAccessEmail(first.issuance);
    const rows = yield* sql<{
      expires_at: number;
    }>`SELECT expires_at FROM monitoring_pending_setups`;
    const setupExpiry = rows[0]?.expires_at ?? 0;
    // Ten minutes before the setup expires, the same address asks again.
    yield* TestClock.setTime(setupExpiry - 10 * 60_000);
    const second = yield* requestSetup({
      url: "https://cap.example.com",
      email: "o@example.com",
      locale: "en",
      ip: "1",
    });
    expect(second.issuance?.request.expires_at).toBeLessThanOrEqual(setupExpiry);
  }).pipe(Effect.provide(flowLayer)),
);

// B4. Elixir `create_policy/3` locks the site, then returns the
// policy of the same request id. In the port, two identical requests read
// the same version; the batch compares the version before it looks for the
// same request id, so the second request gets a conflict, not a replay.
it.effect("B4: a policy request that races its own retry gets a replay, not a conflict", () =>
  Effect.gen(function* () {
    const { site, baseline } = yield* verifiedSite("policy-race.example.com");
    yield* TestClock.setTime(10 * DAY);
    const monitoring = yield* Monitoring;
    const requestId = uuidV4Unsafe();
    const write = monitoring.createPolicy({
      siteId: site.id,
      // Both requests read the site at version 1.
      expectedPolicyVersion: site.current_policy_version,
      requestId,
      methodologyVersion: "2026-10-30",
      profile: "stable_core",
      baselineScanId: baseline.id,
      requiredChecks: [{ id: "1.1", minimum_status: "pass" }],
      exceptions: [],
      event: null,
    });
    const first = yield* write;
    const second = yield* Effect.result(write);
    expect(second._tag === "Success" ? second.success.id : second.failure._tag).toBe(first.id);
  }).pipe(Effect.provide(flowLayer)),
);

// B2. Elixir `create_channel/3` returns the channel of a known
// request id before any other check. The port checks the site status and the
// target first, so a replay on a paused site fails.
it.effect("B2: a channel replay on a paused site returns the stored channel", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site, token } = yield* verifiedSite("channel-replay.example.com");
    yield* TestClock.setTime(10 * DAY);
    const { actor } = yield* authorizeManagementToken({
      siteId: site.id,
      token,
      requirement: "current",
    });
    const body = { request_id: uuidV4Unsafe(), kind: "email", target: "alerts@example.com" };
    const created = yield* createChannel({ actor, siteId: site.id, body });
    yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.id}`;
    const replay = yield* Effect.result(createChannel({ actor, siteId: site.id, body }));
    expect(replay._tag === "Success" ? replay.success.channel.id : replay.failure).toBe(
      created.channel.id,
    );
  }).pipe(Effect.provide(flowLayer)),
);

// C2. `subscribe` accepts a signing key of 24 to 64 bytes, as
// Elixir does. The v2 ciphertext (2 + key id + 12 + key + 16 bytes) of a
// 62 to 64 byte key is over the CHECK limit of 93 bytes in 0001_initial.sql.
it.effect("C2: a 64-byte signing key subscribes", () =>
  Effect.gen(function* () {
    const { site, token } = yield* verifiedSite("mcp-long-key.example.com");
    yield* TestClock.setTime(10 * DAY);
    yield* echoCallback;
    const secret = `whsec_${Base64.encode(new Uint8Array(64).fill(7))}`;
    const params = {
      ...subscribeParams(site.id),
      delivery: { mode: "webhook", url: CALLBACK, secret },
    };
    const result = yield* Effect.result(subscribe({ params, token }));
    expect(result._tag === "Success" ? "Success" : result.failure._tag).toBe("Success");
  }).pipe(Effect.provide(flowLayer)),
);

// C3. Elixir `active_count/2` counts only the subscriptions of the
// current management token. The batch of `persistSubscription` counts every
// active subscription of the site, also those of a replaced token.
it.effect("C3: subscriptions of a replaced token do not count against the limit", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site, token } = yield* verifiedSite("mcp-limit.example.com");
    yield* TestClock.setTime(10 * DAY);
    const oldDigest = new Uint8Array(32).fill(9);
    const sealed = new Uint8Array(70).fill(2);
    for (let index = 0; index < 64; index++) {
      yield* sql`INSERT INTO mcp_event_subscriptions (id, monitored_site_id, event_name, callback_url,
          principal_digest, secret_ciphertext, expires_at, activated_at, verified_at, status, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${site.id}, 'monitoring.regression', ${`https://old.example/${index}`},
          ${oldDigest}, ${sealed}, ${12 * DAY}, 0, 0, 'active', 0, 0)`;
    }
    yield* echoCallback;
    const result = yield* Effect.result(subscribe({ params: subscribeParams(site.id), token }));
    expect(result._tag === "Success" ? "Success" : result.failure).toBe("Success");
  }).pipe(Effect.provide(flowLayer)),
);

// C1. Elixir inserts the delivery jobs in the transaction of the
// evaluation. The port returns the delivery ids once. When the queue
// message is lost after the batch, a retry of `evaluateRun` returns
// `already_evaluated`, and the pending delivery never gets a message.
it.effect("C1: a retried evaluation still yields its pending deliveries", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { setup, deliveryId } = yield* queuedRegression("lost-message.example.com");
    expect(deliveryId).not.toBe("");
    const runs = yield* sql<{ id: string }>`SELECT id FROM monitoring_runs
      WHERE monitored_site_id = ${setup.site.id}`;
    const runId = runs[0]?.id ?? "";
    // The worker died after the batch; the queue repeats the same message.
    const retried = yield* evaluateRun({ siteId: setup.site.id, runId });
    const ids =
      retried.kind === "already_evaluated" ? Arr.map(retried.mcpDeliveries, (row) => row.id) : [];
    expect([retried.kind, ids]).toEqual(["already_evaluated", [deliveryId]]);
    // After a claim, a repeated message sends nothing again.
    yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ status: 202 }]]]));
    yield* deliverMcpEvent({ deliveryId, attempt: 1 });
    const again = yield* evaluateRun({ siteId: setup.site.id, runId });
    expect(again.kind === "already_evaluated" ? again.mcpDeliveries : ["x"]).toEqual([]);
  }).pipe(Effect.provide(flowLayer)),
);

// C8. Elixir `schedule_site/3` returns `missing_policy`, and
// `schedule_due_sites/1` defers the site 5 minutes. The port maps the batch
// conflict to `not_due` with no deferral; the next alarm is in the past.
it.effect("C8: a due site without its policy row is deferred", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site } = yield* verifiedSite("missing-policy.example.com");
    yield* sql`DELETE FROM monitoring_policies WHERE monitored_site_id = ${site.id}`;
    yield* TestClock.setTime(3 * DAY);
    const outcome = yield* runSiteAlarm(site.id);
    expect(outcome.slot.kind).toBe("deferred");
    expect(outcome.nextAlarmAt ?? 0).toBeGreaterThan(3 * DAY);
  }).pipe(Effect.provide(flowLayer)),
);

// B1. Elixir dedupes ownership rechecks for 5 minutes per site
// (`unique: [period: 300]`). After `recheck: true`, the port gives a next
// alarm in the past until the queued recheck has written, so the alarm
// fires again at once and queues another recheck.
it.effect("B1: an alarm that queues a recheck does not fire again at once", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site } = yield* verifiedSite("recheck-loop.example.com", { schedule: null });
    yield* TestClock.setTime(10 * DAY);
    yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${13 * DAY},
      ownership_checked_at = NULL WHERE id = ${site.id}`;
    const first = yield* runSiteAlarm(site.id);
    expect(first.recheck).toBe(true);
    expect(first.nextAlarmAt ?? 0).toBeGreaterThan(10 * DAY);
  }).pipe(Effect.provide(flowLayer)),
);

// A run needs a current ownership. The slot of a site with an expired
// ownership stays in the past, so its alarm would fire again at once.
it.effect("a late slot of an expired ownership waits for a new proof", () =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const { site } = yield* verifiedSite("expired-slot.example.com");
    const expiry = site.ownership_expires_at ?? 0;
    // A new proof can arrive before a future slot, so its alarm stays.
    expect(nextAlarmAt({ ...site, next_run_at: expiry + DAY }, expiry)).toBeGreaterThan(expiry);
    yield* TestClock.setTime(expiry);
    const expired = yield* runSiteAlarm(site.id);
    expect(expired.slot.kind).toBe("not_due");
    // Not the late slot: the end of the ownership, 5 minutes after the expiry.
    expect(expired.nextAlarmAt).toBe(expiry + 300_000);
    // A new proof makes the late slot due, and the five-minute sweep finds the site.
    const row = Option.getOrThrow(yield* monitoring.getSite(site.id));
    yield* monitoring.changeSite(row, { ownership_expires_at: expiry + 30 * DAY }, []);
    expect(yield* lateSiteAlarms()).toContain(site.id);
    expect((yield* runSiteAlarm(site.id)).slot.kind).toBe("scheduled");
  }).pipe(Effect.provide(flowLayer)),
);

// C5. A plan `reuse` of an active scan takes no quota unit. When
// the scan ends before the batch, the batch inserts a new scan anyway:
// `scanCreated` is true, and no quota unit was reserved or confirmed.
// Elixir attaches the run to the planned scan and creates none.
it.effect("C5: a scan created by the batch always has a quota unit", () =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const harness = yield* Harness;
    const { site, baseline } = yield* verifiedSite("reuse-race.example.com");
    yield* TestClock.setTime(3 * DAY);
    // The plan reads a running scan; it completes before the batch runs.
    const stale = { ...baseline, status: "running" as const };
    const outcome = yield* runSiteAlarm(site.id).pipe(
      Effect.provideService(Scanning, {
        ...scanning,
        activeOrRecentScan: () => Effect.succeedSome(stale),
      }),
    );
    const quota = yield* Ref.get(harness.quota);
    const created = outcome.slot.kind === "scheduled" && outcome.slot.scanCreated;
    expect({ created, confirmed: quota.confirmed }).toEqual(
      created ? { created: true, confirmed: 1 } : { created: false, confirmed: 0 },
    );
  }).pipe(Effect.provide(flowLayer)),
);

// B5. Elixir interpolates the DateTime marker with `to_string`,
// which writes a space between date and time. The port writes `T`, so the
// opaque key of the same episode differs.
it.effect("B5: the ownership episode key matches the Elixir marker", () =>
  Effect.gen(function* () {
    const site = {
      id: "00000000-0000-4000-8000-000000000001",
      status: "verified" as const,
      ownership_token_version: 1,
      ownership_method: "file" as const,
      ownership_checked_at: Date.UTC(2026, 11, 2, 10, 0, 0),
      ownership_verified_at: null,
      challenge_expires_at: null,
      ownership_failure_count: 0,
      ownership_failed_at: null,
    };
    const expected = yield* opaqueKey(
      "ownership-lost",
      `${site.id}:1:verified:2026-12-02 10:00:00.000000Z`,
    );
    expect(yield* ownershipEpisodeKey(site, "lost")).toBe(expected);
  }),
);
