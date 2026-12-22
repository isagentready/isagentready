/** The site alarm and the sweeps: the wait for a scan, the quota unit, and lost messages. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { DatabaseError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import { Scanning } from "@isagentready/db/Scanning";
import { evaluateRun } from "../src/Evaluation.ts";
import {
  applyAccessRetention,
  runSiteAlarm,
  unsentDeliveryMessages,
  waitingRunMessages,
} from "../src/Jobs.ts";
import { setupSession } from "./access-helpers.ts";
import { channels, deliveryId, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;

describe("Site alarm", () => {
  it.effect("does nothing for a site that does not exist", () =>
    Effect.gen(function* () {
      expect(yield* runSiteAlarm("00000000-0000-4000-8000-000000000000")).toEqual({
        slot: { kind: "not_due" },
        recheck: false,
        nextAlarmAt: null,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("waits for the active scan of the earlier run and keeps the slot", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("alarm-active.example.com");
      yield* TestClock.setTime(2 * DAY);
      expect((yield* runSiteAlarm(site.id)).slot.kind).toBe("scheduled");
      yield* TestClock.setTime(3 * DAY + 20 * MINUTE);
      expect((yield* runSiteAlarm(site.id)).slot).toEqual({
        kind: "deferred",
        reason: "scan_active",
      });
      const deferred = Option.getOrThrow(yield* monitoring.getSite(site.id));
      expect([deferred.deferred_scheduled_for, deferred.next_run_at]).toEqual([
        3 * DAY,
        3 * DAY + 40 * MINUTE,
      ]);
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 1, confirmed: 1 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives the quota unit back when another alarm took the slot", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const scanning = yield* Scanning;
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("alarm-race.example.com");
      yield* TestClock.setTime(2 * DAY);
      const outcome = yield* runSiteAlarm(site.id).pipe(
        Effect.provideService(Scanning, {
          ...scanning,
          activeOrRecentScan: (websiteId, cooldown) =>
            Effect.gen(function* () {
              const found = yield* scanning.activeOrRecentScan(websiteId, cooldown);
              const current = Option.getOrThrow(yield* monitoring.getSite(site.id));
              yield* monitoring.deferDueSite(site.id, current.next_run_at ?? 0, 3 * DAY);
              return found;
            }),
        }),
      );
      expect(outcome.slot).toEqual({ kind: "not_due" });
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 0, confirmed: 0 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives the quota unit back when the run joins a scan that just started", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const harness = yield* Harness;
      const setup = yield* verifiedSite("alarm-join.example.com");
      yield* TestClock.setTime(2 * DAY);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at, updated_at)
        VALUES ('started', ${setup.website.id}, 'pending', '2026-10-30', 1, 1)`;
      const { slot } = yield* runSiteAlarm(setup.site.id).pipe(
        // The alarm looked for a scan before that scan started.
        Effect.provideService(Scanning, {
          ...scanning,
          activeOrRecentScan: () => Effect.succeedNone,
        }),
      );
      expect(slot).toMatchObject({
        kind: "scheduled",
        scanCreated: false,
        run: { scan_id: "started" },
      });
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 0, confirmed: 0 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("defers the slot and gives the quota unit back when the batch fails", () =>
    Effect.gen(function* () {
      const monitoring = yield* Monitoring;
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("alarm-failed.example.com");
      yield* TestClock.setTime(2 * DAY);
      const { slot } = yield* runSiteAlarm(site.id).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          scheduleSite: () =>
            Effect.fail(new DatabaseError({ operation: "monitoring.scheduleSite", message: "x" })),
        }),
      );
      expect(slot).toEqual({ kind: "deferred", reason: "failure" });
      const deferred = Option.getOrThrow(yield* monitoring.getSite(site.id));
      expect([deferred.deferred_scheduled_for, deferred.next_run_at]).toEqual([
        2 * DAY,
        2 * DAY + 5 * MINUTE,
      ]);
      expect(yield* Ref.get(harness.quota)).toMatchObject({ reserved: 0, confirmed: 0 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("asks for a recheck only inside the last 7 days of the ownership", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("alarm-recheck.example.com", { schedule: null });
      yield* TestClock.setTime(93 * DAY - 1);
      expect(yield* runSiteAlarm(site.id)).toMatchObject({
        recheck: false,
        nextAlarmAt: 93 * DAY,
      });
      yield* TestClock.setTime(93 * DAY);
      expect(yield* runSiteAlarm(site.id)).toMatchObject({
        recheck: true,
        nextAlarmAt: 93 * DAY + 5 * MINUTE,
      });
      yield* TestClock.setTime(100 * DAY);
      expect(yield* runSiteAlarm(site.id)).toMatchObject({ recheck: false, nextAlarmAt: null });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Sweeps", () => {
  it.effect("lists a waiting run and an alert that no worker claimed for 10 minutes", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("sweep.example.com");
      yield* channels(setup.site.id);
      const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      expect(yield* waitingRunMessages()).toEqual([{ siteId: setup.site.id, runId: run.id }]);
      expect(yield* waitingRunMessages(0)).toEqual([]);
      const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
      expect(yield* waitingRunMessages()).toEqual([]);
      yield* TestClock.adjust(10 * MINUTE - 1);
      expect((yield* unsentDeliveryMessages()).deliveries).toEqual([]);
      yield* TestClock.adjust(1);
      const { deliveries } = yield* unsentDeliveryMessages();
      expect(new Set(deliveries)).toEqual(
        new Set([
          { id: deliveryId(evaluated, "email"), kind: "email" },
          { id: deliveryId(evaluated, "webhook"), kind: "webhook" },
        ]),
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("deletes old access requests and setups and keeps current ones", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(1_000_000);
      yield* setupSession("retention.example.com");
      expect(yield* applyAccessRetention).toEqual({ requests: 0, setups: 0 });
      yield* TestClock.setTime(400 * DAY);
      expect(yield* applyAccessRetention).toEqual({ requests: 1, setups: 1 });
      expect(yield* sql`SELECT id FROM monitoring_access_requests`).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
