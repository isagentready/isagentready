/**
 * The channels and the access e-mail after a browser recovery, and a setup
 * for a site that has no current proof.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  consumeRequest,
  deliverAccessEmail,
  requestRecoveryLink,
  requestSetup,
  selectProofMethod,
  sessionActor,
} from "../src/Access.ts";
import {
  confirmRecovery,
  createChannel,
  deliverChannelEmail,
  requestRecovery,
  verifyEmailChannel,
} from "../src/Channels.ts";
import { loadDashboard } from "../src/Dashboard.ts";
import { deliverEmail, deliverWebhook } from "../src/Deliveries.ts";
import { evaluateRun } from "../src/Evaluation.ts";
import { verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { lastLink, sessionId } from "./access-helpers.ts";
import { completedScan, DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const earlierChannel = (
  siteId: string,
  kind: "email" | "webhook",
  target: string,
  accessManaged = false,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = accessManaged ? 2 : 1;
    yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, verified_at, inserted_at, updated_at)
      VALUES (${uuidV4Unsafe()}, ${siteId}, ${uuidV4Unsafe()}, ${kind}, ${target}, ${target}, 'verified', 1,
        ${accessManaged ? 1 : 0}, ${at}, ${at}, ${at})`;
  });

/** Completes a browser link and a file proof for the domain with the given address. */
const proveWithFile = (issuance: Parameters<typeof deliverAccessEmail>[0]) =>
  Effect.gen(function* () {
    const harness = yield* Harness;
    yield* deliverAccessEmail(issuance);
    const consumed = yield* consumeRequest({ token: yield* lastLink, locale: "en" });
    const session = yield* sessionId(consumed.sessionToken);
    const selected = yield* selectProofMethod({ sessionId: session, method: "file" });
    yield* Ref.set(
      harness.replies,
      new Map([
        [
          selected.instructions.proofUrl ?? "",
          [{ status: 200, body: selected.instructions.challenge }],
        ],
      ]),
    );
    return yield* verifyPendingSetup(session);
  });

/** Recovers the site of the domain for the address. */
const recoverSite = (domain: string, email: string) =>
  Effect.gen(function* () {
    const link = yield* requestRecoveryLink({
      url: `https://${domain}`,
      email,
      locale: "en",
      ip: "192.0.2.1",
    });
    if (link.issuance === null) {
      return yield* Effect.die("no recovery link");
    }
    return yield* proveWithFile(link.issuance);
  });

/** Recovers the site, and returns the actor of the new session. */
const recover = (domain: string, email: string) =>
  Effect.gen(function* () {
    const result = yield* recoverSite(domain, email);
    return yield* sessionActor({
      sessionId: yield* sessionId(result.sessionToken),
      siteId: result.siteId,
    });
  });

const addEmail = (owner: Effect.Success<ReturnType<typeof recover>>, target: string) =>
  createChannel({
    actor: owner.actor,
    siteId: owner.site.id,
    body: { kind: "email", request_id: uuidV4Unsafe(), target },
  });

describe("browser recovery", () => {
  it.effect("deletes the channels that a new access e-mail does not manage", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("recovered.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* earlierChannel(site.id, "email", "old@example.com");
      yield* earlierChannel(site.id, "webhook", "https://old.example/hook");
      yield* recover("recovered.example.com", "new@example.com");
      const rows = yield* sql<{
        readonly target: string;
        readonly status: string;
        readonly access_managed: number;
      }>`SELECT target, status, access_managed FROM monitoring_channels
          WHERE monitored_site_id = ${site.id} ORDER BY target`;
      expect(rows).toEqual([{ target: "new@example.com", status: "verified", access_managed: 1 }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("warns the previous address and records only a change of the address", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const domain = "notice.example.com";
      const { site } = yield* verifiedSite(domain);
      yield* sql`UPDATE monitored_sites SET locale = 'nl' WHERE id = ${site.id}`;
      const step = (email: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(DAY);
          const { securityNotice } = yield* recoverSite(domain, email);
          const events = yield* sql<{ readonly data: string }>`SELECT data FROM monitoring_events
            WHERE monitored_site_id = ${site.id} AND kind = 'access_email_changed' ORDER BY inserted_at`;
          return [securityNotice, Arr.map(events, (event) => event.data)];
        });
      const first = '{"masked_recipient":"f***@example.com"}';
      const second = '{"masked_recipient":"s***@example.com"}';
      // The site had no address before the first recovery.
      expect(yield* step("first@example.com")).toEqual([null, [first]]);
      const notice = { to: "first@example.com", locale: "nl" };
      expect(yield* step("first@example.com")).toEqual([notice, [first]]);
      expect(yield* step("second@example.com")).toEqual([notice, [first, second]]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the channels when the same access e-mail recovers again", () =>
    Effect.gen(function* () {
      yield* verifiedSite("repeat.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("repeat.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      yield* deliverChannelEmail(created.email);
      yield* verifyEmailChannel(yield* lastLink);
      yield* TestClock.adjust(60_000);
      yield* recover("repeat.example.com", "new@example.com");
      const channels = yield* (yield* Monitoring).channels(owner.site.id);
      const kept = Arr.findFirst(channels, (channel) => channel.id === created.channel.id);
      expect(Option.map(kept, (channel) => channel.status)).toEqual(Option.some("verified"));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the queued confirmation after a recovery with the same access e-mail", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      yield* verifiedSite("kept.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("kept.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      yield* TestClock.adjust(60_000);
      yield* recover("kept.example.com", "new@example.com");
      yield* Ref.set(harness.mail, []);
      expect(yield* deliverChannelEmail(created.email)).toBe("sent");
      expect(yield* deliverChannelEmail(created.email)).toBe("skipped");
      const mail = yield* Ref.get(harness.mail);
      expect(Arr.map(mail, (sent) => sent.to)).toEqual(["alerts@example.com"]);
      expect((yield* verifyEmailChannel(yield* lastLink)).status).toBe("verified");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the confirmation when the recovery runs after the claim of the message", () =>
    Effect.gen(function* () {
      yield* verifiedSite("race.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("race.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      yield* TestClock.adjust(60_000);
      const context = yield* Effect.context<Layer.Success<typeof flowLayer>>();
      const monitoring = yield* Monitoring;
      const sent = yield* deliverChannelEmail(created.email).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          claimOutbox: (id) =>
            Effect.tap(monitoring.claimOutbox(id), () =>
              recover("race.example.com", "new@example.com").pipe(
                Effect.provideContext(context),
                Effect.orDie,
              ),
            ),
        }),
      );
      expect(sent).toBe("sent");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the confirmation when the recovery runs before the message is retired", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* verifiedSite("retired.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("retired.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      // The ownership ends, so the sender finds the message stale.
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${10 * DAY}
        WHERE id = ${owner.site.id}`;
      yield* TestClock.adjust(60_000);
      const context = yield* Effect.context<Layer.Success<typeof flowLayer>>();
      const monitoring = yield* Monitoring;
      const retired = yield* Ref.make(0);
      const recovery = recover("retired.example.com", "new@example.com").pipe(
        Effect.provideContext(context),
        Effect.orDie,
      );
      const sent = yield* deliverChannelEmail(created.email).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          retireOutbox: (row, version) =>
            Effect.flatMap(
              Ref.getAndUpdate(retired, (count) => count + 1),
              (count) =>
                Effect.andThen(
                  count === 0 ? recovery : Effect.void,
                  monitoring.retireOutbox(row, version),
                ),
            ),
        }),
      );
      expect(sent).toBe("sent");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends a message whose stored token version does not increase", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* verifiedSite("double.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("double.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      // SQLite reads the first field of the two, and the sender reads the last one.
      yield* sql`UPDATE monitoring_outbox
        SET payload = substr(payload, 1, length(payload) - 1) || ',"ownership_token_version":1}'
        WHERE id = ${created.email.outboxId}`;
      const monitoring = yield* Monitoring;
      const retired = yield* Ref.make(0);
      const sent = yield* deliverChannelEmail(created.email).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          retireOutbox: (row, version) =>
            Effect.flatMap(
              Ref.updateAndGet(retired, (count) => count + 1),
              (count) =>
                count > 1
                  ? Effect.die("the sender read the same version again")
                  : monitoring.retireOutbox(row, version),
            ),
        }),
      );
      expect(sent).toBe("stale");
      expect(yield* deliverChannelEmail(created.email)).toBe("skipped");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("leaves a message stale when it was behind the site before the recovery", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const harness = yield* Harness;
      yield* verifiedSite("behind.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("behind.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      yield* sql`UPDATE monitored_sites SET ownership_token_version = ownership_token_version + 1
        WHERE id = ${owner.site.id}`;
      yield* TestClock.adjust(60_000);
      yield* recover("behind.example.com", "new@example.com");
      const [row] = yield* sql<{ readonly version: number }>`
        SELECT json_extract(payload, '$.ownership_token_version') AS version
        FROM monitoring_outbox WHERE id = ${created.email.outboxId}`;
      expect(row?.version).toBe(created.email.ownershipTokenVersion);
      yield* Ref.set(harness.mail, []);
      expect(yield* deliverChannelEmail(created.email)).toBe("stale");
      expect(yield* deliverChannelEmail(created.email)).toBe("skipped");
      expect(yield* Ref.get(harness.mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the queued confirmation after a token recovery", () =>
    Effect.gen(function* () {
      yield* verifiedSite("token.example.com");
      yield* TestClock.setTime(10 * DAY);
      const owner = yield* recover("token.example.com", "new@example.com");
      const created = yield* addEmail(owner, "alerts@example.com");
      const recovery = yield* requestRecovery(owner.site.id);
      if (created.email === null || recovery === null) {
        return yield* Effect.die("no message");
      }
      yield* deliverChannelEmail(recovery);
      const link = yield* lastLink;
      yield* confirmRecovery(link);
      expect(yield* deliverChannelEmail(created.email)).toBe("sent");
      // The recovery link of the earlier version stays invalid.
      expect(yield* deliverChannelEmail(recovery)).toBe("stale");
      expect((yield* Effect.flip(confirmRecovery(link)))._tag).toBe(
        "@isagentready/monitoring/AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lets the new access e-mail add a former target at the channel limit", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("capacity.example.com");
      yield* TestClock.setTime(10 * DAY);
      for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
        yield* earlierChannel(site.id, "email", `old${index}@example.com`);
      }
      const owner = yield* recover("capacity.example.com", "new@example.com");
      const created = yield* addEmail(owner, "old0@example.com");
      expect(created.channel.status).toBe("pending");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends the queued sends to a deleted channel and keeps the alert", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const harness = yield* Harness;
      const monitoring = yield* Monitoring;
      const setup = yield* verifiedSite("queued.example.com");
      yield* TestClock.setTime(DAY);
      const former = yield* recover("queued.example.com", "old@example.com");
      const pending = yield* addEmail(former, "pending@example.com");
      yield* earlierChannel(setup.site.id, "email", "alerts@example.com");
      yield* earlierChannel(setup.site.id, "webhook", "https://old.example/hook");
      yield* sql`UPDATE monitored_sites SET next_run_at = ${2 * DAY}, schedule = 'daily'
          WHERE id = ${setup.site.id}`;
      const scan = yield* completedScan(setup.website, {
        at: 2 * DAY,
        score: 80,
        checkpoints: [["1.1", "fail"]],
      });
      const { run } = yield* monitoring.scheduleSite({
        site: Option.getOrThrow(yield* monitoring.getSite(setup.site.id)),
        methodologyVersion: "2026-10-30",
        nextRunAt: 3 * DAY,
        reuseScanId: scan.id,
      });
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      const deliveries = evaluated.kind === "evaluated" ? evaluated.deliveries : [];
      expect(
        Arr.sort(
          Arr.map(deliveries, (row) => row.kind),
          Str.Order,
        ),
      ).toEqual(["email", "email", "webhook"]);
      yield* TestClock.setTime(10 * DAY);
      yield* recover("queued.example.com", "new@example.com");
      yield* Ref.set(harness.mail, []);
      yield* Ref.set(harness.requests, []);
      const emailSteps = yield* Effect.forEach(
        Arr.filter(deliveries, (row) => row.kind === "email"),
        (row) => deliverEmail(row.id),
      );
      const webhookSteps = yield* Effect.forEach(
        Arr.filter(deliveries, (row) => row.kind === "webhook"),
        (row) => deliverWebhook(row.id),
      );
      // The access-managed channel now has the new access e-mail. The other two are deleted.
      const statuses = Arr.map([...emailSteps, ...webhookSteps], (step) =>
        step.kind === "done" ? step.status : "retry",
      );
      expect(Arr.sort(statuses, Str.Order)).toEqual(["delivered", "final", "final"]);
      if (pending.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      expect(yield* deliverChannelEmail(pending.email)).toBe("stale");
      const mail = yield* Ref.get(harness.mail);
      expect([Arr.map(mail, (sent) => sent.to), yield* Ref.get(harness.requests)]).toEqual([
        ["new@example.com"],
        [],
      ]);
      const dashboard = yield* loadDashboard({ siteId: setup.site.id });
      expect(Arr.map(dashboard.alerts, (alert) => alert.run_id)).toEqual([run.id]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the token recovery to the access e-mail, not to an older channel", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("rerecovered.example.com");
      yield* earlierChannel(site.id, "email", "old@example.com");
      yield* earlierChannel(site.id, "email", "owner@example.com", true);
      const message = yield* requestRecovery(site.id);
      if (message === null) {
        return yield* Effect.die("no recovery message");
      }
      yield* deliverChannelEmail(message);
      const mail = (yield* Ref.get(harness.mail)).at(-1);
      expect(mail?.to).toBe("owner@example.com");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the token recovery only to the channel of the access e-mail", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("legacy.example.com");
      yield* earlierChannel(site.id, "email", "old@example.com");
      yield* TestClock.setTime(DAY);
      yield* earlierChannel(site.id, "email", "owner@example.com");
      yield* sql`UPDATE monitoring_channels SET inserted_at = 2 WHERE target = 'owner@example.com'`;
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com',
          access_email_key = 'owner@example.com', access_email_digest = ${new Uint8Array(32)},
          access_email_digest_key_id = 'k1' WHERE id = ${site.id}`;
      const message = yield* requestRecovery(site.id);
      if (message === null) {
        return yield* Effect.die("no recovery message");
      }
      yield* deliverChannelEmail(message);
      const mail = (yield* Ref.get(harness.mail)).at(-1);
      expect(mail?.to).toBe("owner@example.com");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("restores a site that lost ownership through a recovery proof", () =>
    Effect.gen(function* () {
      const domain = "recover-lost.example.com";
      const { site } = yield* verifiedSite(domain, { schedule: null });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${site.id}`;
      const owner = yield* recover(domain, "new@example.com");
      expect(owner.site).toMatchObject({
        id: site.id,
        status: "verified",
        access_email_key: "new@example.com",
        ownership_token_version: site.ownership_token_version + 1,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("accepts a setup proof for an expired pending claim", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("pending.example.com");
      yield* sql`UPDATE monitored_sites SET status = 'pending', ownership_verified_at = NULL,
          ownership_expires_at = NULL, schedule = NULL, next_run_at = NULL, challenge_expires_at = ${DAY}
        WHERE id = ${site.id}`;
      yield* TestClock.setTime(10 * DAY);
      const setup = yield* requestSetup({
        url: "https://pending.example.com",
        email: "real@example.com",
        locale: "en",
        ip: "192.0.2.1",
      });
      if (setup.issuance === null) {
        return yield* Effect.die("no setup link");
      }
      yield* proveWithFile(setup.issuance);
      const [row] = yield* sql<{ readonly status: string; readonly access_email: string | null }>`
        SELECT status, access_email FROM monitored_sites WHERE id = ${site.id}`;
      expect(row).toEqual({ status: "verified", access_email: "real@example.com" });
    }).pipe(Effect.provide(flowLayer)),
  );
});
