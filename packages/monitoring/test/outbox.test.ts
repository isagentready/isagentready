/**
 * The outbox: a send that follows a committed batch is sent again after a
 * failure, and two sweeps that list the same row send it once.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { createChannel, deliverChannelEmail } from "../src/Channels.ts";
import { lateSiteAlarms, outboxMessages, runSiteAlarm, startScan } from "../src/Jobs.ts";
import { OUTBOX_RESEND_AFTER_MS } from "../src/Outbox.ts";
import { authorizeManagementToken } from "../src/Sites.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;

describe("Outbox of the confirmation e-mail", () => {
  it.effect("sends the e-mail again after a failed send, once for two sweeps", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, token } = yield* verifiedSite("outbox-mail.example.com");
      yield* TestClock.setTime(10 * DAY);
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
      const message = created.email;
      if (message === null) {
        return yield* Effect.die("no confirmation message");
      }
      // The provider fails: the row stays unsent, and the sweep waits 10 minutes.
      yield* Ref.set(harness.mailFailures, 1);
      expect((yield* Effect.flip(deliverChannelEmail(message)))._tag).toBe(
        "@isagentready/monitoring/MailFailed",
      );
      expect(yield* outboxMessages()).toEqual([]);
      yield* TestClock.adjust(OUTBOX_RESEND_AFTER_MS);
      const first = yield* outboxMessages();
      const second = yield* outboxMessages();
      expect(first).toEqual([{ kind: "channel_email", message }]);
      expect(second).toEqual(first);
      const outcomes = [];
      for (const item of [...first, ...second]) {
        outcomes.push(
          item.kind === "channel_email" ? yield* deliverChannelEmail(item.message) : "x",
        );
      }
      expect(outcomes).toEqual(["sent", "skipped"]);
      const mail = yield* Ref.get(harness.mail);
      expect(Arr.map(mail, (email) => [email.to, email.idempotencyKey])).toEqual([
        ["alerts@example.com", message.outboxId],
      ]);
      expect(yield* outboxMessages()).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("writes no row for a replay or a webhook channel", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("outbox-replay.example.com");
      yield* TestClock.setTime(10 * DAY);
      const { actor } = yield* authorizeManagementToken({
        siteId: site.id,
        token,
        requirement: "current",
      });
      const body = {
        request_id: "8a1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
        kind: "email",
        target: "alerts@example.com",
      };
      yield* createChannel({ actor, siteId: site.id, body });
      const replay = yield* createChannel({ actor, siteId: site.id, body });
      expect(replay.email).toBeNull();
      yield* TestClock.adjust(OUTBOX_RESEND_AFTER_MS);
      expect(yield* outboxMessages()).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Outbox of the scan start", () => {
  it.effect("starts the scan again after a failed start, once for two sweeps", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("outbox-scan.example.com");
      yield* TestClock.setTime(2 * DAY);
      const outcome = yield* runSiteAlarm(site.id);
      if (outcome.slot.kind !== "scheduled" || outcome.slot.outboxId === null) {
        return yield* Effect.die("no new scan");
      }
      const { outboxId, run } = outcome.slot;
      const starts = yield* Ref.make<ReadonlyArray<string>>([]);
      const start = (scanId: string) => Ref.update(starts, (list) => [...list, scanId]);
      // The workflow service is down: the row stays unsent.
      expect(yield* Effect.flip(startScan(outboxId, Effect.fail("unavailable" as const)))).toBe(
        "unavailable",
      );
      yield* TestClock.adjust(OUTBOX_RESEND_AFTER_MS);
      const first = yield* outboxMessages();
      const second = yield* outboxMessages();
      expect(first).toEqual([
        { kind: "scan_start", outboxId, siteId: site.id, scanId: run.scan_id },
      ]);
      const outcomes = [];
      for (const item of [...first, ...second]) {
        outcomes.push(
          item.kind === "scan_start" ? yield* startScan(item.outboxId, start(item.scanId)) : "x",
        );
      }
      expect(outcomes).toEqual(["sent", "skipped"]);
      expect(yield* Ref.get(starts)).toEqual([run.scan_id]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Late site alarms", () => {
  it.effect("lists a site whose slot is 10 minutes late", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("late-alarm.example.com");
      // The slot is at 2 days, and the alarm comes under 5 minutes later. Nine minutes after
      // the slot, no alarm is 10 minutes late; at 16 minutes, every alarm is.
      yield* TestClock.setTime(2 * DAY + 9 * MINUTE);
      expect(yield* lateSiteAlarms()).toEqual([]);
      yield* TestClock.setTime(2 * DAY + 16 * MINUTE);
      expect(yield* lateSiteAlarms()).toEqual([site.id]);
      // The alarm runs the slot, and the site is no longer late.
      yield* runSiteAlarm(site.id);
      expect(yield* lateSiteAlarms()).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
