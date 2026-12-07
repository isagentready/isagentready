import { describe, expect, it } from "@effect/vitest";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  confirmRecovery,
  createChannel,
  deliverChannelEmail,
  deleteChannel,
  requestRecovery,
  rotateWebhookSecret,
  verifyEmailChannel,
} from "../src/Channels.ts";
import { MonitoringSecrets } from "../src/Secrets.ts";
import {
  authorizeManagementToken,
  createClaim,
  createPolicy,
  deleteSite,
  listRuns,
  updateSite,
} from "../src/Sites.ts";
import { DAY, completedScan, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const tag = (error: { readonly _tag: string }): string =>
  Str.replace("@isagentready/monitoring/", "")(error._tag);

const linkOf = (text: string): string => {
  const match = /[?#]token=([^\s]+)/.exec(text);
  return decodeURIComponent(Str.replaceAll("+", " ")(match?.[1] ?? ""));
};

describe("Claims and the management token", () => {
  // Port of ownership_test.exs "only an expired pending claim can be atomically replaced".
  it.effect("creates a claim once and replaces it only after its challenge expired", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1000);
      const claim = yield* createClaim({ url: "https://claim.example.com", locale: "en" });
      expect(claim.managementToken).toMatch(/^iar_mon_[A-Za-z0-9_-]{43}$/);
      expect(claim.proofUrl).toBe(
        "https://claim.example.com/.well-known/isagentready-verification.txt",
      );
      expect(claim.challenge).toMatch(/^isagentready-domain-verification=/);
      const again = yield* Effect.flip(
        createClaim({ url: "https://claim.example.com", locale: "en" }),
      );
      expect(again).toMatchObject({ reason: "claim_pending" });
      yield* TestClock.setTime(1000 + DAY);
      const replaced = yield* createClaim({ url: "https://claim.example.com", locale: "nl" });
      expect([replaced.site.id, replaced.site.ownership_token_version]).toEqual([claim.site.id, 2]);
      expect(replaced.challenge).not.toBe(claim.challenge);
      expect(
        tag(yield* Effect.flip(createClaim({ url: "https://claim.example.com", locale: "de" }))),
      ).toBe("InvalidInput");
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "wrong site ids and tokens return the same error".
  it.effect("answers every wrong token or site the same way", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1000);
      const claim = yield* createClaim({ url: "https://token.example.com", locale: "en" });
      const ok = yield* authorizeManagementToken({
        siteId: claim.site.id,
        token: claim.managementToken,
        requirement: "any",
      });
      expect(ok.site.id).toBe(claim.site.id);
      for (const [siteId, token] of [
        [
          claim.site.id,
          `${Str.slice(claim.managementToken, 0, -1)}${Str.endsWith("A")(claim.managementToken) ? "B" : "A"}`,
        ],
        ["00000000-0000-4000-8000-000000000000", claim.managementToken],
        ["not-a-uuid", claim.managementToken],
        [claim.site.id, ""],
      ] as const) {
        expect(
          tag(yield* Effect.flip(authorizeManagementToken({ siteId, token, requirement: "any" }))),
        ).toBe("NotFound");
      }
      // A pending claim has no current ownership.
      const current = yield* Effect.flip(
        authorizeManagementToken({
          siteId: claim.site.id,
          token: claim.managementToken,
          requirement: "current",
        }),
      );
      expect(tag(current)).toBe("NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Policies", () => {
  // Port of policy_evaluator_test.exs "policy versions are immutable, sequential, and request-id idempotent".
  it.effect("creates sequential versions and replays a request id", () =>
    Effect.gen(function* () {
      const { site, baseline, token } = yield* verifiedSite("policy.example.com", {
        schedule: null,
      });
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      yield* TestClock.setTime(5000);
      const body = {
        request_id: "5c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
        schema_version: "1",
        profile: "stable_core",
        baseline_scan_id: baseline.id,
        required_checks: [{ id: "1.1", minimum_status: "pass", extra: "dropped" }],
        exceptions: [],
      };
      const created = yield* createPolicy({ actor, siteId: site.id, body });
      expect([created.policy.version, created.replay]).toEqual([2, false]);
      expect(created.policy.required_checks).toEqual([{ id: "1.1", minimum_status: "pass" }]);
      const replay = yield* createPolicy({
        actor,
        siteId: site.id,
        body: { ...body, profile: "x" },
      });
      expect([replay.policy.id, replay.replay]).toEqual([created.policy.id, true]);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "policy creation rejects unknown, experimental, wrong-profile, and duplicate checks"
  // and "policy creation validates baseline ownership, applicability, and exception bounds".
  it.effect("rejects bad checks, a foreign baseline and long exceptions with every problem", () =>
    Effect.gen(function* () {
      const { site, baseline, token } = yield* verifiedSite("rejects.example.com", {
        schedule: null,
      });
      const other = yield* verifiedSite("other-baseline.example.com", { schedule: null });
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      yield* TestClock.setTime(5000);
      const rejected = yield* Effect.flip(
        createPolicy({
          actor,
          siteId: site.id,
          body: {
            request_id: "6c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
            schema_version: "1",
            profile: "stable_core",
            baseline_scan_id: baseline.id,
            required_checks: [
              { id: "1.1", minimum_status: "pass" },
              { id: "1.1", minimum_status: "pass" },
              { id: "9.99", minimum_status: "pass" },
            ],
            exceptions: [{ checkpoint_id: "1.1", reason: " ", expires_at: "2026-01-01T00:00:00Z" }],
          },
        }),
      );
      expect(rejected).toMatchObject({
        problems: expect.arrayContaining([
          { field: "required_checks", code: "duplicate_ids" },
          { field: "required_checks", code: "not_stable" },
          { field: "exceptions", code: "reason_required" },
        ]),
      });
      const foreign = yield* Effect.flip(
        createPolicy({
          actor,
          siteId: site.id,
          body: {
            request_id: "7c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
            schema_version: "1",
            profile: "stable_core",
            baseline_scan_id: other.baseline.id,
            required_checks: [{ id: "1.1", minimum_status: "pass" }],
            exceptions: [
              { checkpoint_id: "1.1", reason: "Approved", expires_at: "2030-01-01T00:00:00Z" },
            ],
          },
        }),
      );
      expect(foreign).toMatchObject({
        problems: expect.arrayContaining([
          { field: "baseline_scan_id", code: "wrong_website" },
          { field: "exceptions", code: "invalid_expiry" },
        ]),
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Owner updates", () => {
  // Port of event_test.exs "schedule, pause, and resume changes produce ordered events without replay noise".
  it.effect("pauses and resumes with one event each and refuses a schedule on a paused site", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("update.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      yield* TestClock.setTime(10_000);
      const paused = yield* updateSite({ actor, siteId: site.id, params: { status: "paused" } });
      expect([paused.status, paused.schedule, paused.next_run_at]).toEqual(["paused", null, null]);
      expect(
        yield* Effect.flip(updateSite({ actor, siteId: site.id, params: { schedule: "weekly" } })),
      ).toMatchObject({
        reason: "invalid_state_transition",
      });
      yield* TestClock.setTime(20_000);
      const resumed = yield* updateSite({
        actor,
        siteId: site.id,
        params: { status: "verified", schedule: "weekly" },
      });
      expect([resumed.status, resumed.schedule, resumed.next_run_at]).toEqual([
        "verified",
        "weekly",
        20_000,
      ]);
      const events = yield* (yield* Monitoring).events(site.id);
      expect(Arr.map(events, (event) => event.kind)).toEqual([
        "schedule_updated",
        "monitoring_resumed",
        "monitoring_paused",
      ]);
      expect(
        yield* Effect.flip(updateSite({ actor, siteId: site.id, params: { schedule: "hourly" } })),
      ).toMatchObject({
        code: "invalid_schedule",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("deletes a site only with the current token", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("delete.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      const sql = yield* SqlClient.SqlClient;
      // A recovery replaced the token after the read.
      yield* sql`UPDATE monitored_sites SET management_token_digest = ${new Uint8Array(32)} WHERE id = ${site.id}`;
      expect(tag(yield* Effect.flip(deleteSite({ actor, siteId: site.id })))).toBe("NotFound");
      expect(Option.isSome(yield* (yield* Monitoring).getSite(site.id))).toBe(true);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("pages runs and refuses a cursor of another site", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("history.example.com");
      expect(yield* listRuns({ siteId: site.id })).toEqual([]);
      expect(
        tag(
          yield* Effect.flip(
            listRuns({ siteId: site.id, before: "00000000-0000-4000-8000-000000000000" }),
          ),
        ),
      ).toBe("InvalidInput");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Channels", () => {
  // Port of notifications_test.exs "webhook creation sends a signed verification event and verifies only on success"
  // and "concurrent channel creation is atomic and only the winner gets a secret and handshake".
  it.effect("gives a webhook secret once and verifies the channel on a 2xx answer", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, token } = yield* verifiedSite("hooks.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      yield* Ref.set(
        harness.replies,
        new Map([["https://receiver.example/hook", [{ status: 204 }]]]),
      );
      const body = {
        request_id: "8c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
        kind: "webhook",
        target: " https://receiver.example/hook ",
      };
      const created = yield* createChannel({ actor, siteId: site.id, body });
      expect(created.webhookSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect([created.channel.status, created.channel.target]).toEqual([
        "verified",
        "https://receiver.example/hook",
      ]);
      const sent = yield* Ref.get(harness.requests);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.options?.maxRedirects).toBe(0);
      const replay = yield* createChannel({ actor, siteId: site.id, body });
      expect([replay.channel.id, replay.webhookSecret]).toEqual([created.channel.id, null]);
      expect(yield* Ref.get(harness.requests)).toHaveLength(1);
      // A rotation moves the secret and verifies again.
      yield* Ref.set(
        harness.replies,
        new Map([["https://receiver.example/hook", [{ status: 410 }]]]),
      );
      const rotated = yield* rotateWebhookSecret({
        actor,
        siteId: site.id,
        channelId: created.channel.id,
      });
      expect(rotated.webhookSecret).not.toBe(created.webhookSecret);
      expect([rotated.channel.secret_version, rotated.channel.status]).toEqual([2, "disabled"]);
      yield* deleteChannel({ actor, siteId: site.id, channelId: created.channel.id });
      expect(yield* (yield* Monitoring).channels(site.id)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a webhook to a private address or over plain HTTP", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("private.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      const create = (target: string) =>
        Effect.flip(
          createChannel({
            actor,
            siteId: site.id,
            body: { request_id: uuidV4Unsafe(), kind: "webhook", target },
          }),
        );
      expect(yield* create("https://private.internal/hook")).toMatchObject({ code: "not_allowed" });
      expect(yield* create("http://receiver.example/hook")).toMatchObject({ code: "not_https" });
      expect(yield* create("not a url")).toMatchObject({ code: "invalid_url" });
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "concurrent idempotent email channel creation sends one confirmation" and channel_email_job_test.exs.
  it.effect("confirms an e-mail channel through its signed link, once", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, token } = yield* verifiedSite("mail.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      const body = {
        request_id: "9c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
        kind: "email",
        target: "Owner@Example.com",
      };
      const created = yield* createChannel({ actor, siteId: site.id, body });
      expect(created.channel.target).toBe("Owner@Example.com");
      expect((yield* createChannel({ actor, siteId: site.id, body })).email).toBeNull();
      const message = created.email;
      expect(message).not.toBeNull();
      if (message === null) {
        return;
      }
      expect(yield* deliverChannelEmail(message)).toBe("sent");
      const [mail] = yield* Ref.get(harness.mail);
      expect(mail?.to).toBe("Owner@Example.com");
      const link = linkOf(mail?.text ?? "");
      const verified = yield* verifyEmailChannel(link);
      expect(verified.status).toBe("verified");
      // A second use keeps the channel verified. A repeated message finds its outbox row
      // sent, and a message of a changed channel sends nothing.
      expect((yield* verifyEmailChannel(link)).status).toBe("verified");
      expect(yield* deliverChannelEmail(message)).toBe("skipped");
      expect(yield* deliverChannelEmail({ ...message, outboxId: null })).toBe("stale");
      expect(mail?.idempotencyKey).toBe(message.outboxId);
      expect(tag(yield* Effect.flip(verifyEmailChannel(`${link}x`)))).toBe("AccessDenied");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("limits a site to ten channels", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("limit.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      for (const index of Arr.range(1, 10)) {
        yield* createChannel({
          actor,
          siteId: site.id,
          body: { request_id: uuidV4Unsafe(), kind: "email", target: `o${index}@example.com` },
        });
      }
      const over = yield* Effect.flip(
        createChannel({
          actor,
          siteId: site.id,
          body: { request_id: uuidV4Unsafe(), kind: "email", target: "o11@example.com" },
        }),
      );
      expect(over).toMatchObject({ reason: "channel_limit_exceeded" });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Recovery of the management token", () => {
  // Port of channel_email_job_test.exs recovery cases and `confirm_recovery/1`.
  it.effect("sends one recovery link per window and accepts it once", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* verifiedSite("recover.example.com");
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
          secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${site.id}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
          'owner@example.com', 'verified', 1, 0, 1, 1, 1)`;
      yield* TestClock.setTime(10_000);
      const message = yield* requestRecovery(site.id);
      expect(message).not.toBeNull();
      expect(yield* requestRecovery(site.id)).toBeNull();
      expect(yield* requestRecovery("00000000-0000-4000-8000-000000000000")).toBeNull();
      if (message === null) {
        return;
      }
      yield* deliverChannelEmail(message);
      const link = linkOf((yield* Ref.get(harness.mail))[0]?.text ?? "");
      const recovered = yield* confirmRecovery(link);
      expect(recovered.managementToken).not.toBe(token);
      expect(recovered.site.ownership_token_version).toBe(2);
      expect(tag(yield* Effect.flip(confirmRecovery(link)))).toBe("AccessDenied");
      expect(
        tag(
          yield* Effect.flip(
            authorizeManagementToken({ siteId: site.id, token, requirement: "any" }),
          ),
        ),
      ).toBe("NotFound");
      void (yield* MonitoringSecrets);
    }).pipe(Effect.provide(flowLayer)),
  );
});

void completedScan;

describe("Actor of another site", () => {
  // Regression: the actor of one site must not change another site.
  it.effect("refuses every action on a site that is not the site of the actor", () =>
    Effect.gen(function* () {
      const own = yield* verifiedSite("own.example.com");
      const other = yield* verifiedSite("victim.example.com");
      const { actor } = yield* authorizeManagementToken({
        siteId: own.site.id,
        token: own.token,
        requirement: "current",
      });
      const siteId = other.site.id;
      expect(
        tag(yield* Effect.flip(updateSite({ actor, siteId, params: { status: "paused" } }))),
      ).toBe("NotFound");
      expect(tag(yield* Effect.flip(deleteSite({ actor, siteId })))).toBe("NotFound");
      expect(
        tag(
          yield* Effect.flip(
            createChannel({
              actor,
              siteId,
              body: { request_id: uuidV4Unsafe(), kind: "email", target: "x@example.com" },
            }),
          ),
        ),
      ).toBe("NotFound");
      const victim = Option.getOrThrow(yield* (yield* Monitoring).getSite(siteId));
      expect([victim.status, victim.schedule]).toEqual(["verified", "daily"]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
