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
import { nextAlarmAt } from "../src/Schedule.ts";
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
      expect(yield* Ref.get((yield* Harness).mail)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("alerts again for the next expiry", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* expiringSite("twice.example.com");
      yield* TestClock.setTime(END);
      yield* runSiteAlarm(siteId);
      yield* sql`UPDATE monitored_sites SET challenge_expires_at = ${END + DAY} WHERE id = ${siteId}`;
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

describe("A renewed proof at the expiry", () => {
  it.effect("wins when it is stored after the alarm read the site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const siteId = yield* expiringSite("renewed-first.example.com");
      yield* TestClock.setTime(END);
      const outcome = yield* runSiteAlarm(siteId).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          markOwnershipLost: (input) =>
            Effect.gen(function* () {
              yield* monitoring.changeSite(yield* Effect.orDie(storedSite(siteId)), {
                ownership_expires_at: END + 30 * DAY,
              });
              return yield* monitoring.markOwnershipLost(input);
            }).pipe(Effect.provideService(Monitoring, monitoring)),
        }),
      );
      expect(outcome.deliveries).toEqual([]);
      expect(outcome.nextAlarmAt).toBeGreaterThan(END);
      expect(yield* storedSite(siteId)).toMatchObject({ status: "verified", schedule: "daily" });
      expect(yield* losses).toEqual(NONE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tries again when a check without a decision changed the site", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const siteId = yield* expiringSite("other-write.example.com");
      yield* TestClock.setTime(END);
      const writes = yield* Ref.make(0);
      yield* runSiteAlarm(siteId).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          markOwnershipLost: (input) =>
            Effect.gen(function* () {
              if ((yield* Ref.updateAndGet(writes, (count) => count + 1)) === 1) {
                yield* monitoring.changeSite(yield* Effect.orDie(storedSite(siteId)), {
                  ownership_checked_at: END,
                });
              }
              return yield* monitoring.markOwnershipLost(input);
            }).pipe(Effect.provideService(Monitoring, monitoring)),
        }),
      );
      expect(yield* Ref.get(writes)).toBe(2);
      expect(yield* losses).toEqual(ONE);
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
