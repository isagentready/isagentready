/** The limits of the schedule rules and the plan of a due slot. */
import { describe, expect, it } from "@effect/vitest";
import { scanPlan } from "../src/Jobs.ts";
import {
  advancedSlot,
  alarmAt,
  alarmJitterMs,
  failureRetryAt,
  isDue,
  isSchedule,
  nextAlarmAt,
  ownershipRecheckAt,
  quotaRetryAt,
  updatedNextRunAt,
} from "../src/Schedule.ts";
import { DAY } from "./fixtures.ts";

const NOW = 10 * DAY;
const MINUTES = 60_000;

const site = {
  id: "site-1",
  status: "verified" as const,
  schedule: "daily" as const,
  current_policy_version: 1,
  ownership_expires_at: 100 * DAY,
  next_run_at: NOW,
  deferred_scheduled_for: null,
  ownership_checked_at: null,
};

describe("Slots", () => {
  it("knows two schedules and gives a site without a slot the current time", () => {
    expect([isSchedule("daily"), isSchedule("weekly"), isSchedule("hourly")]).toEqual([
      true,
      true,
      false,
    ]);
    expect(updatedNextRunAt({ next_run_at: null }, 7)).toBe(7);
    expect(updatedNextRunAt({ next_run_at: 9 }, 7)).toBe(9);
    expect(advancedSlot({ ...site, next_run_at: null })).toBeNull();
    expect(advancedSlot({ ...site, schedule: null })).toBeNull();
  });

  it("is not due without a schedule, a slot or an ownership date", () => {
    expect(isDue({ ...site, schedule: null }, NOW)).toBe(false);
    expect(isDue({ ...site, next_run_at: null }, NOW)).toBe(false);
    expect(isDue({ ...site, ownership_expires_at: null }, NOW)).toBe(false);
  });

  it("waits a whole number of seconds and counts the delay from the logical slot", () => {
    expect(quotaRetryAt(5, 2.9)).toBe(2005);
    expect(quotaRetryAt(5, -3)).toBe(1005);
    expect(failureRetryAt({ next_run_at: null, deferred_scheduled_for: null }, NOW)).toBe(
      NOW + 5 * MINUTES,
    );
    expect(
      failureRetryAt({ next_run_at: NOW, deferred_scheduled_for: NOW - 20 * MINUTES }, NOW),
    ).toBe(NOW + 20 * MINUTES);
  });
});

describe("Alarms", () => {
  it("keeps the offset of a site stable", () => {
    // FNV-1a (32 bit) of the id, modulo 5 minutes. A change moves every alarm.
    expect([alarmJitterMs(""), alarmJitterMs("a")]).toEqual([
      2_166_136_261 % 300_000,
      3_826_002_220 % 300_000,
    ]);
    expect(alarmAt(site)).toBe(NOW + alarmJitterMs("site-1"));
    expect(alarmAt({ ...site, status: "paused" })).toBeNull();
    expect(alarmAt({ ...site, next_run_at: null })).toBeNull();
  });

  it("rechecks the ownership at most every 5 minutes inside the last 7 days", () => {
    expect(ownershipRecheckAt({ ...site, ownership_checked_at: 2 * DAY }, NOW)).toBe(93 * DAY);
    expect(ownershipRecheckAt({ ...site, ownership_expires_at: NOW }, NOW)).toBeNull();
    expect(ownershipRecheckAt({ ...site, ownership_expires_at: NOW - DAY }, NOW)).toBeNull();
    expect(ownershipRecheckAt({ ...site, ownership_expires_at: null }, NOW)).toBeNull();
  });

  it("takes the first of the slot, the recheck and the end of the ownership", () => {
    const now = 95 * DAY;
    const later = { ...site, next_run_at: 96 * DAY };
    expect(nextAlarmAt(later, now)).toBe(93 * DAY);
    expect(nextAlarmAt(later, now, true)).toBe(now + 5 * MINUTES);
    expect(nextAlarmAt({ ...later, schedule: null }, now, true)).toBe(now + 5 * MINUTES);
    expect(nextAlarmAt(site, NOW)).toBe(alarmAt(site));
    // A paused site has no slot and no recheck, but its ownership ends.
    const end = 100 * DAY + 5 * MINUTES;
    expect(nextAlarmAt({ ...site, status: "paused" }, NOW)).toBe(end);
    expect(nextAlarmAt({ ...site, status: "paused", ownership_expires_at: null }, NOW)).toBeNull();
    expect(nextAlarmAt({ ...later, next_run_at: 200 * DAY }, 100 * DAY)).toBe(end);
    for (const status of ["pending", "ownership_lost"] as const) {
      expect(nextAlarmAt({ ...site, status }, NOW), status).toBeNull();
    }
    // An expired ownership needs no recheck, also after the alarm queued one.
    expect(nextAlarmAt({ ...site, ownership_expires_at: NOW }, NOW, true)).toBe(alarmAt(site));
  });
});

describe("Scan plan", () => {
  it("waits only for the active scan of the run that still waits", () => {
    const waiting = { status: "awaiting_scan", scan_id: "scan" } as const;
    expect(scanPlan(waiting, null)).toEqual({ kind: "new" });
    for (const status of ["pending", "running"] as const) {
      expect(scanPlan(waiting, { id: "scan", status })).toEqual({ kind: "wait" });
      const attach = { kind: "reuse", scanId: undefined };
      expect(scanPlan(waiting, { id: "other", status })).toEqual(attach);
      expect(scanPlan({ ...waiting, status: "evaluated" }, { id: "scan", status })).toEqual(attach);
      expect(scanPlan(null, { id: "scan", status })).toEqual(attach);
    }
    expect(scanPlan(waiting, { id: "scan", status: "completed" })).toEqual({
      kind: "reuse",
      scanId: "scan",
    });
  });
});
