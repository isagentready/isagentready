/**
 * The confirmation e-mail on a retry: the same body as the first attempt,
 * or no e-mail when the app can no longer build that body.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  CHANNEL_LINK_LIFETIME_MS,
  type ChannelEmailMessage,
  createChannel,
  deliverChannelEmail,
} from "../src/Channels.ts";
import { preparedVerificationEmail } from "../src/Confirmation.ts";
import { MonitoringConfig } from "../src/Services.ts";
import { authorizeManagementToken } from "../src/Sites.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const START = 10 * DAY;

/** A pending e-mail channel at `start` and its queued confirmation e-mail. */
const queuedConfirmation = (domain: string, start = START) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { site, token } = yield* verifiedSite(domain);
    yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${start + 90 * DAY} WHERE id = ${site.id}`;
    yield* TestClock.setTime(start);
    const { actor } = yield* authorizeManagementToken({
      siteId: site.id,
      token,
      requirement: "current",
    });
    const body = {
      request_id: "7a1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
      kind: "email",
      target: "alerts@example.com",
    };
    const created = yield* createChannel({ actor, siteId: site.id, body });
    return created.email ?? (yield* Effect.die("no confirmation message"));
  });

/** The first attempt, which the provider refuses. */
const failFirst = (message: ChannelEmailMessage) =>
  Effect.gen(function* () {
    yield* Ref.set((yield* Harness).mailFailures, 1);
    expect((yield* Effect.flip(deliverChannelEmail(message)))._tag).toBe(
      "@isagentready/monitoring/MailFailed",
    );
  });

const sentMail = Effect.gen(function* () {
  return yield* Ref.get((yield* Harness).mail);
});

describe("Retry of a confirmation e-mail", () => {
  it.effect("sends the body of the first attempt, also after a new configuration", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // The first attempt is on 31 December 1970, the second attempt is in 1971.
      const message = yield* queuedConfirmation("confirm-same.example.com", 364 * DAY + 1);
      yield* failFirst(message);
      yield* TestClock.adjust(CHANNEL_LINK_LIFETIME_MS - 1);
      yield* sql`UPDATE monitored_sites SET locale = 'nl'`;
      const moved = { baseUrl: "https://moved.example", allowHttpWebhooks: false };
      expect(
        yield* deliverChannelEmail(message).pipe(Effect.provideService(MonitoringConfig, moved)),
      ).toBe("sent");
      const [mail] = yield* sentMail;
      expect(mail?.idempotencyKey).toBe(message.outboxId);
      expect(mail?.text).toContain("https://isagentready.test/en/");
      expect(mail?.html).toContain("1970");
      expect(mail?.html).not.toContain("1971");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the Dutch body again for a Dutch site", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const message = yield* queuedConfirmation("confirm-dutch.example.com");
      yield* sql`UPDATE monitored_sites SET locale = 'nl'`;
      yield* failFirst(message);
      expect(yield* deliverChannelEmail(message)).toBe("sent");
      const [mail] = yield* sentMail;
      expect(mail?.text).toContain("https://isagentready.test/nl/");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends nothing when the link of the first attempt expired", () =>
    Effect.gen(function* () {
      for (const [domain, late] of [
        ["confirm-end.example.com", 0],
        ["confirm-late.example.com", DAY],
      ] as const) {
        const message = yield* queuedConfirmation(domain);
        yield* failFirst(message);
        yield* TestClock.adjust(CHANNEL_LINK_LIFETIME_MS + late);
        expect([domain, yield* deliverChannelEmail(message)]).toEqual([domain, "stale"]);
      }
      expect(yield* sentMail).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends nothing when the stored settings do not give the same body", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const message = yield* queuedConfirmation("confirm-changed.example.com");
      yield* failFirst(message);
      const [stored] = yield* sql<{
        readonly payload: string;
      }>`SELECT payload FROM monitoring_outbox
        WHERE id = ${message.outboxId}`;
      for (const [path, value] of [
        ["$.confirmation.digest", "other"],
        ["$.confirmation.keyId", "retired"],
        ["$.confirmation", "not an object"],
      ]) {
        yield* sql`UPDATE monitoring_outbox SET sent_at = NULL, claimed_at = NULL, attempts = 1,
          payload = json_set(${stored?.payload ?? ""}, ${path}, ${value}) WHERE id = ${message.outboxId}`;
        expect([path, yield* deliverChannelEmail(message)]).toEqual([path, "stale"]);
      }
      expect(yield* sentMail).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends nothing after an attempt that stored no settings", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const message = yield* queuedConfirmation("confirm-unknown.example.com");
      yield* sql`UPDATE monitoring_outbox SET attempts = 1 WHERE id = ${message.outboxId}`;
      expect(yield* deliverChannelEmail(message)).toBe("stale");
      expect(yield* sentMail).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives no e-mail to a sender that lost its claim", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const monitoring = yield* Monitoring;
      const message = yield* queuedConfirmation("confirm-claim.example.com");
      const row = Option.getOrThrow(yield* monitoring.claimOutbox(message.outboxId ?? ""));
      const [channel] = Arr.filter(
        yield* monitoring.channels(message.siteId),
        (item) => item.id === message.channelId,
      );
      if (channel === undefined) {
        return yield* Effect.die("no channel");
      }
      // Another sender took the row over after the claim.
      yield* sql`UPDATE monitoring_outbox SET attempts = attempts + 1 WHERE id = ${row.id}`;
      expect(
        yield* preparedVerificationEmail({
          row,
          channel,
          locale: "en",
          subject: "subject",
          now: START,
          lifetime: CHANNEL_LINK_LIFETIME_MS,
        }),
      ).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );
});
