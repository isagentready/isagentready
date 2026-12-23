/**
 * The end of an ownership that expires without a new proof: one event and
 * one alert for each expiry, and a renewed proof that wins.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { Scanning } from "@isagentready/db/Scanning";
import { OutboundTransport } from "@isagentready/outbound-transport";
import {
  consumeRequest,
  deliverAccessEmail,
  requestRecoveryLink,
  selectProofMethod,
} from "../src/Access.ts";
import { deliverEmail } from "../src/Deliveries.ts";
import { lateSiteAlarms, runSiteAlarm } from "../src/Jobs.ts";
import { proofUrl } from "../src/Ownership.ts";
import { recheckOwnership, verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { alarmJitterMs, nextAlarmAt } from "../src/Schedule.ts";
import { lastLink, sessionId, verifiedBrowserSite } from "./access-helpers.ts";
import { channels, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;
const EXPIRY = 30 * DAY;
/** The alarm ends the ownership 5 minutes after its expiry. */
const END = EXPIRY + 5 * MINUTE;
const PROOF = "isagentready-domain-verification=fixed";

const storedSite = (siteId: string) =>
  Effect.flatMap(Monitoring, (monitoring) =>
    Effect.map(monitoring.getSite(siteId), Option.getOrThrow),
  );

/** A site with one run, an e-mail and a webhook channel, whose ownership ends at `EXPIRY`. */
const expiringSite = (domain: string, method: "file" | "dns" = "file") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const setup = yield* verifiedSite(domain);
    yield* channels(setup.site.id);
    yield* runWithScan(setup, 2 * DAY, [["1.1", "pass"]]);
    yield* sql`UPDATE monitored_sites SET ownership_method = ${method},
      ownership_expires_at = ${EXPIRY}, challenge_expires_at = ${EXPIRY}, next_run_at = ${40 * DAY}
      WHERE id = ${setup.site.id}`;
    return setup.site.id;
  });

/** The number of `ownership_lost` events, alerts and alert deliveries. */
const losses = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT
      (SELECT count(*) FROM monitoring_events WHERE kind = 'ownership_lost') AS events,
      (SELECT count(*) FROM monitoring_alerts WHERE kind = 'ownership_lost') AS alerts,
      (SELECT count(*) FROM monitoring_deliveries AS d JOIN monitoring_alerts AS a
        ON a.id = d.alert_id WHERE a.kind = 'ownership_lost') AS deliveries`;
  return rows[0];
});

const NONE = { events: 0, alerts: 0, deliveries: 0 };
/** One alert with one delivery for each of the two channels. */
const ONE = { events: 1, alerts: 1, deliveries: 2 };

const serve = (
  domain: string,
  reply: {
    readonly status: number;
    readonly body?: string;
    readonly headers?: Readonly<Record<string, string>>;
  },
) =>
  Effect.flatMap(Harness, (harness) =>
    Ref.set(harness.replies, new Map([[proofUrl(domain), [reply]]])),
  );

describe("An ownership that expires", () => {
  // No DNS record in the test layer gives the answer of a name that does not exist.
  it.effect.each([
    ["a DNS name that does not exist", "dns", { status: 200 }],
    [
      "an HTML page in place of the proof file",
      "file",
      { status: 200, body: "<html>", headers: { "content-type": "text/html" } },
    ],
    ["a proof file behind a firewall", "file", { status: 403 }],
  ] as const)("alerts the owner one time after %s", ([, method, reply]) =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("silent.example.com", method);
      yield* serve("silent.example.com", reply);
      for (let at = 23 * DAY; at < EXPIRY; at += DAY / 4) {
        yield* TestClock.setTime(at);
        expect((yield* runSiteAlarm(siteId)).recheck).toBe(true);
        yield* recheckOwnership(siteId, { ifDue: true });
      }
      const before = yield* storedSite(siteId);
      expect(before).toMatchObject({ status: "verified", ownership_failure_count: 0 });
      expect(nextAlarmAt({ ...before, ownership_checked_at: EXPIRY }, EXPIRY)).toBe(END);

      yield* TestClock.setTime(END - 1);
      expect(yield* runSiteAlarm(siteId)).toMatchObject({ deliveries: [], nextAlarmAt: END });
      expect(yield* losses).toEqual(NONE);

      yield* TestClock.setTime(END);
      const ended = yield* runSiteAlarm(siteId);
      expect(ended).toMatchObject({
        slot: { kind: "not_due" },
        recheck: false,
        nextAlarmAt: null,
      });
      const kinds = Arr.map(ended.deliveries, (delivery) => delivery.kind);
      expect(Arr.sort(kinds, Order.String)).toEqual(["email", "webhook"]);
      expect(yield* storedSite(siteId)).toMatchObject({
        status: "ownership_lost",
        schedule: null,
        next_run_at: null,
        ownership_checked_at: before.ownership_checked_at,
        ownership_failure_count: 0,
      });
      expect(yield* losses).toEqual(ONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives no second alert for a repeated alarm, only the unsent deliveries", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("repeated.example.com");
      yield* TestClock.setTime(40 * DAY);
      // Two alarms at the same time, then one after a lost queue message.
      const [first, second] = yield* Effect.all([runSiteAlarm(siteId), runSiteAlarm(siteId)], {
        concurrency: "unbounded",
      });
      const again = yield* runSiteAlarm(siteId);
      expect(first.deliveries).toHaveLength(2);
      expect(second.deliveries).toEqual(first.deliveries);
      expect(again.deliveries).toEqual(first.deliveries);
      const email = Arr.findFirst(again.deliveries, (delivery) => delivery.kind === "email");
      yield* deliverEmail(Option.getOrThrow(email).id);
      const later = yield* runSiteAlarm(siteId);
      expect(Arr.map(later.deliveries, (delivery) => delivery.kind)).toEqual(["webhook"]);
      expect(yield* losses).toEqual(ONE);
      const mail = yield* Ref.get((yield* Harness).mail);
      expect(mail).toHaveLength(1);
      expect(mail[0]?.text).toContain("has expired, so scheduled checks cannot run");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("alerts again for the next expiry, also when all writes have one time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* expiringSite("twice.example.com");
      yield* TestClock.setTime(END);
      // The last check, the end of the ownership and the new proof are in one millisecond.
      yield* sql`UPDATE monitored_sites SET challenge_expires_at = ${END + DAY},
        ownership_checked_at = ${END} WHERE id = ${siteId}`;
      yield* runSiteAlarm(siteId);
      yield* serve("twice.example.com", { status: 200, body: PROOF });
      expect(yield* recheckOwnership(siteId)).toMatchObject({ site: { status: "verified" } });
      yield* TestClock.adjust(30 * DAY + 5 * MINUTE);
      yield* runSiteAlarm(siteId);
      expect(yield* losses).toEqual({ events: 2, alerts: 2, deliveries: 4 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends the ownership of a paused site with the same alert", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* expiringSite("paused.example.com");
      yield* sql`UPDATE monitored_sites SET status = 'paused', schedule = NULL, next_run_at = NULL
        WHERE id = ${siteId}`;
      yield* TestClock.setTime(29 * DAY);
      expect(yield* runSiteAlarm(siteId)).toMatchObject({ recheck: false, nextAlarmAt: END });
      yield* TestClock.setTime(END);
      expect((yield* runSiteAlarm(siteId)).deliveries).toHaveLength(2);
      expect((yield* storedSite(siteId)).status).toBe("ownership_lost");
      expect(yield* losses).toEqual(ONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("records the event of a site without a run, which has no alert", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("no-run.example.com", { schedule: null });
      yield* channels(site.id);
      yield* TestClock.setTime(100 * DAY + 5 * MINUTE);
      expect((yield* runSiteAlarm(site.id)).deliveries).toEqual([]);
      expect(yield* losses).toEqual({ events: 1, alerts: 0, deliveries: 0 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("is found by the late alarm job, also long after the expiry", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const verified = yield* expiringSite("late.example.com");
      const paused = yield* expiringSite("late-paused.example.com");
      const pending = yield* expiringSite("late-pending.example.com");
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${paused}`;
      yield* sql`UPDATE monitored_sites SET status = 'pending' WHERE id = ${pending}`;
      yield* TestClock.setTime(END + 10 * MINUTE - 1);
      expect(yield* lateSiteAlarms()).toEqual([]);
      yield* TestClock.setTime(END + 10 * MINUTE);
      const both = Arr.sort([verified, paused], Order.String);
      expect(yield* lateSiteAlarms()).toEqual(both);
      yield* TestClock.setTime(200 * DAY);
      expect(yield* lateSiteAlarms()).toEqual(both);
      yield* Effect.forEach(both, runSiteAlarm);
      expect(yield* lateSiteAlarms()).toEqual([]);
      expect(yield* losses).toEqual({ events: 2, alerts: 2, deliveries: 4 });
    }).pipe(Effect.provide(flowLayer)),
  );
});

/** Runs the alarm of a site with `before` in front of each write of a lost ownership. */
const alarmWith = <E>(
  siteId: string,
  before: (write: number) => Effect.Effect<unknown, E, Monitoring>,
) =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const writes = yield* Ref.make(0);
    const outcome = yield* runSiteAlarm(siteId).pipe(
      Effect.provideService(Monitoring, {
        ...monitoring,
        markOwnershipLost: (input) =>
          Effect.gen(function* () {
            const write = yield* Ref.updateAndGet(writes, (count) => count + 1);
            yield* before(write).pipe(Effect.provideService(Monitoring, monitoring), Effect.orDie);
            return yield* monitoring.markOwnershipLost(input);
          }),
      }),
    );
    return { outcome, writes: yield* Ref.get(writes) };
  });

/** A write of another worker. */
const otherWrite = (
  siteId: string,
  changes: Parameters<(typeof Monitoring)["Service"]["changeSite"]>[1],
) =>
  Effect.gen(function* () {
    return yield* (yield* Monitoring).changeSite(yield* storedSite(siteId), changes);
  });

describe("The limit of the late alarm job", () => {
  it.effect("lists the site that waits longest first, for each kind of late site", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = END + DAY;
      const slot = yield* expiringSite("slot.example.com");
      const recheck = yield* expiringSite("recheck.example.com");
      const expired = yield* expiringSite("expired.example.com");
      yield* TestClock.setTime(now);
      /** Makes each site late by the given number of minutes. */
      const wait = (minutes: { slot: number; recheck: number; expired: number }) =>
        Effect.all([
          sql`UPDATE monitored_sites SET ownership_expires_at = ${now + 20 * DAY},
            next_run_at = ${now - minutes.slot * MINUTE} WHERE id = ${slot}`,
          sql`UPDATE monitored_sites SET ownership_expires_at = ${now + DAY},
            ownership_checked_at = ${now - (minutes.recheck + 5) * MINUTE} WHERE id = ${recheck}`,
          sql`UPDATE monitored_sites
            SET ownership_expires_at = ${now - (minutes.expired + 5) * MINUTE} WHERE id = ${expired}`,
        ]);
      yield* wait({ slot: 60, recheck: 40, expired: 20 });
      expect(yield* lateSiteAlarms()).toEqual([slot, recheck, expired]);
      expect(yield* lateSiteAlarms(1)).toEqual([slot]);
      yield* wait({ slot: 20, recheck: 60, expired: 40 });
      expect(yield* lateSiteAlarms()).toEqual([recheck, expired, slot]);
      yield* wait({ slot: 40, recheck: 20, expired: 60 });
      expect(yield* lateSiteAlarms()).toEqual([expired, slot, recheck]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("does not count a recheck that is not late yet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const monitoring = yield* Monitoring;
      const now = END + DAY;
      const siteId = yield* expiringSite("recent-check.example.com");
      yield* TestClock.setTime(now);
      const rows = (checkedAt: number) =>
        Effect.andThen(
          sql`UPDATE monitored_sites SET ownership_expires_at = ${now + DAY},
            ownership_checked_at = ${checkedAt} WHERE id = ${siteId}`,
          Effect.map(
            monitoring.lateSites(now - 10 * MINUTE, {
              recheckWindowMs: 7 * DAY,
              recheckIntervalMs: 5 * MINUTE,
              expiryGraceMs: 5 * MINUTE,
              slotJitterMs: 5 * MINUTE,
            }),
            Arr.map((site) => site.id),
          ),
        );
      expect(yield* rows(now - 15 * MINUTE + 1)).toEqual([]);
      expect(yield* rows(now - 15 * MINUTE)).toEqual([siteId]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("does not hide an expired site behind a site that is not late yet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sites = [
        yield* expiringSite("one.example.com"),
        yield* expiringSite("two.example.com"),
      ];
      const [first = "", second = ""] = Arr.sort(sites, Order.String);
      const now = END + DAY;
      yield* TestClock.setTime(now);
      // The alarm of this site is late 15 minutes after its check.
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${now + DAY},
        ownership_checked_at = ${now - 11 * MINUTE} WHERE id = ${first}`;
      expect(yield* lateSiteAlarms(1)).toEqual([second]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("The slots of the late alarm job", () => {
  it.effect("do not hide an expired site behind slots that the jitter still delays", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = END + DAY;
      const ids = [
        yield* expiringSite("jitter-one.example.com"),
        yield* expiringSite("jitter-two.example.com"),
        yield* expiringSite("jitter-three.example.com"),
      ];
      // The two sites with the most jitter have a slot that passed 10 minutes and 1 ms ago.
      const [expired = "", ...slots] = Arr.sort(ids, Order.mapInput(Order.Number, alarmJitterMs));
      yield* TestClock.setTime(now);
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${now + 20 * DAY},
        next_run_at = ${now - 10 * MINUTE - 1} WHERE id <> ${expired}`;
      yield* sql`UPDATE monitored_sites SET status = 'paused', schedule = NULL, next_run_at = NULL,
        ownership_expires_at = ${now - 15 * MINUTE} WHERE id = ${expired}`;
      expect(yield* lateSiteAlarms(2)).toEqual([expired]);
      // The longest jitter has also passed, so each slot is late.
      yield* TestClock.setTime(now + 5 * MINUTE);
      expect(Arr.sort(yield* lateSiteAlarms(3), Order.String)).toEqual(
        Arr.sort([expired, ...slots], Order.String),
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("A renewed proof at the expiry", () => {
  it.effect("stops the e-mail when it is stored while the consumer builds the e-mail", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("renewed-build.example.com");
      yield* TestClock.setTime(END);
      const { deliveries } = yield* runSiteAlarm(siteId);
      const email = Option.getOrThrow(Arr.findFirst(deliveries, ({ kind }) => kind === "email"));
      const scanning = yield* Scanning;
      const monitoring = yield* Monitoring;
      const renew = otherWrite(siteId, {
        status: "verified",
        ownership_expires_at: END + 30 * DAY,
      }).pipe(Effect.provideService(Monitoring, monitoring), Effect.orDie);
      const step = yield* deliverEmail(email.id).pipe(
        Effect.provideService(Scanning, {
          ...scanning,
          getWebsite: (id) => Effect.andThen(renew, scanning.getWebsite(id)),
        }),
      );
      expect(step).toEqual({ kind: "done", status: "skipped" });
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("wins when it is stored after the alarm read the site", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("renewed-first.example.com");
      yield* TestClock.setTime(END);
      const { outcome, writes } = yield* alarmWith(siteId, (write) =>
        write === 1 ? otherWrite(siteId, { ownership_expires_at: END + 30 * DAY }) : Effect.void,
      );
      expect(writes).toBe(1);
      expect(outcome.deliveries).toEqual([]);
      expect(outcome.nextAlarmAt).toBeGreaterThan(END);
      expect(yield* storedSite(siteId)).toMatchObject({ status: "verified", schedule: "daily" });
      expect(yield* losses).toEqual(NONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tries again when a check without a decision changed the site", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("other-write.example.com");
      yield* TestClock.setTime(END);
      const { writes } = yield* alarmWith(siteId, (write) =>
        write === 1 ? otherWrite(siteId, { ownership_checked_at: END }) : Effect.void,
      );
      expect(writes).toBe(2);
      expect(yield* losses).toEqual(ONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("waits 5 minutes when other writes stopped each try", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("busy.example.com");
      yield* TestClock.setTime(END);
      const { outcome } = yield* alarmWith(siteId, () =>
        otherWrite(siteId, { ownership_checked_at: END }),
      );
      expect(outcome).toMatchObject({ deliveries: [], nextAlarmAt: END + 5 * MINUTE });
      expect(yield* losses).toEqual(NONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  /** Runs `check` with a transport that runs the site alarm at `END` before it answers. */
  const duringAlarm = <A, E, R>(siteId: string, body: string, check: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      const alarm = yield* Effect.context<Effect.Services<ReturnType<typeof runSiteAlarm>>>();
      return yield* check.pipe(
        Effect.provideService(OutboundTransport, {
          ...transport,
          request: (url) =>
            Effect.gen(function* () {
              yield* TestClock.setTime(END);
              yield* Effect.orDie(runSiteAlarm(siteId));
              return {
                status: 200,
                headers: { "content-type": "text/plain" },
                body: new TextEncoder().encode(body),
                finalUrl: url,
              };
            }).pipe(Effect.provideContext(alarm)),
        }),
      );
    });

  it.effect("wins when the alarm ended the ownership during the check", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* expiringSite("renewed-last.example.com");
      // The owner started a new proof after the expiry.
      yield* sql`UPDATE monitored_sites SET challenge_expires_at = ${END + DAY} WHERE id = ${siteId}`;
      yield* TestClock.setTime(END - 1);
      const result = yield* duringAlarm(siteId, PROOF, recheckOwnership(siteId));
      expect(result).toMatchObject({
        kind: "checked",
        site: { status: "verified", ownership_expires_at: END + 30 * DAY },
      });
      expect(yield* losses).toEqual(ONE);
      expect((yield* runSiteAlarm(siteId)).nextAlarmAt).toBeGreaterThan(END);
      expect(yield* losses).toEqual(ONE);
      // The e-mail would ask for the confirmation that the owner just gave.
      const [email] = yield* sql`SELECT d.id FROM monitoring_deliveries AS d
        JOIN monitoring_channels AS c ON c.id = d.channel_id WHERE c.kind = 'email'`;
      expect(yield* deliverEmail(String(email?.["id"]))).toEqual({
        kind: "done",
        status: "skipped",
      });
      expect(yield* deliverEmail(String(email?.["id"]))).toEqual({ kind: "done", status: "final" });
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("stops the e-mail of the earlier expiry, also after the next expiry", () =>
    Effect.gen(function* () {
      const siteId = yield* expiringSite("twice.example.com");
      const emailOf = (deliveries: ReadonlyArray<{ readonly id: string; readonly kind: string }>) =>
        Option.getOrThrow(Arr.findFirst(deliveries, ({ kind }) => kind === "email")).id;
      yield* TestClock.setTime(END);
      const first = emailOf((yield* runSiteAlarm(siteId)).deliveries);
      const nextExpiry = END + 30 * DAY;
      yield* otherWrite(siteId, { status: "verified", ownership_expires_at: nextExpiry });
      yield* TestClock.setTime(nextExpiry + 5 * MINUTE);
      const second = emailOf((yield* runSiteAlarm(siteId)).deliveries);
      expect((yield* storedSite(siteId)).status).toBe("ownership_lost");
      expect(yield* deliverEmail(first)).toEqual({ kind: "done", status: "skipped" });
      expect(yield* deliverEmail(second)).toEqual({ kind: "done", status: "delivered" });
      expect(yield* Ref.get((yield* Harness).mail)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("wins when the alarm ended the ownership during the proof of a recovery", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { verified } = yield* verifiedBrowserSite("recovered.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${EXPIRY} WHERE id = ${verified.siteId}`;
      yield* TestClock.setTime(END - 1);
      const link = yield* requestRecoveryLink({
        url: "https://recovered.example.com",
        email: "Owner@Example.com",
        locale: "en",
        ip: "203.0.113.1",
      });
      yield* deliverAccessEmail(Option.getOrThrow(Option.fromNullishOr(link.issuance)));
      const consumed = yield* consumeRequest({ token: yield* lastLink, locale: "en" });
      const id = yield* sessionId(consumed.sessionToken);
      const { instructions } = yield* selectProofMethod({ sessionId: id, method: "file" });
      const recovered = yield* duringAlarm(
        verified.siteId,
        instructions.challenge,
        verifyPendingSetup(id),
      );
      expect(recovered.siteId).toBe(verified.siteId);
      expect((yield* storedSite(verified.siteId)).status).toBe("verified");
    }).pipe(Effect.provide(flowLayer)),
  );
});
