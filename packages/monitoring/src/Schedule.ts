/**
 * The schedule of monitored sites, as pure functions. Port of the schedule
 * rules of `Isagentready.Monitoring` (`advance_schedule/1`,
 * `persist_activation/3`, `site_update_attrs/3`, `defer_due_site/3`,
 * `due_site?/2`).
 *
 * Elixir runs a job each minute that pages through the due sites. The new
 * stack keeps one Durable Object per monitored site with one alarm. These
 * functions give the alarm time and the decisions of the alarm handler
 * (`Jobs.runScheduledSlot`); the Durable Object itself belongs to the app.
 */
import * as Arr from "effect/Array";
import type { MonitoredSiteRow } from "@isagentready/db/Rows";

const DAY_MS = 86_400_000;

/** The interval of each schedule. */
export const SCHEDULE_INTERVAL_MS = { daily: DAY_MS, weekly: 7 * DAY_MS } as const;

export type Schedule = keyof typeof SCHEDULE_INTERVAL_MS;

/** The shortest delay after a failed scheduling attempt. Port of `@scheduler_failure_deferral_seconds`. */
export const FAILURE_DEFERRAL_MS = 300_000;

/** The longest delay of a deferral. Port of `@maximum_quota_deferral_seconds`. */
export const MAX_DEFERRAL_MS = 3_600_000;

/** The window of the alarm jitter. A site always gets the same offset inside it. */
export const ALARM_JITTER_MS = 300_000;

/** The ownership recheck starts this long before the ownership expires. */
export const OWNERSHIP_RECHECK_WINDOW_MS = 7 * DAY_MS;

/**
 * The alarm ends an expired ownership this long after its expiry. A proof
 * check that started before the expiry ends inside this time (its requests
 * take 10 seconds at most), so a renewed proof is stored first.
 */
export const OWNERSHIP_EXPIRY_GRACE_MS = 300_000;

/** The site fields that the schedule reads. */
export type ScheduledSite = Pick<
  MonitoredSiteRow,
  | "id"
  | "status"
  | "schedule"
  | "current_policy_version"
  | "ownership_expires_at"
  | "next_run_at"
  | "deferred_scheduled_for"
>;

/** True for a supported schedule name. */
export const isSchedule = (value: unknown): value is Schedule =>
  value === "daily" || value === "weekly";

/**
 * The first run after an activation: one interval after `now`.
 * Port of `persist_activation/3`.
 */
export const activationNextRunAt = (schedule: Schedule, now: number): number =>
  now + SCHEDULE_INTERVAL_MS[schedule];

/**
 * The next run after an owner changes the schedule: the stored slot stays,
 * a site without a slot runs now. Port of `site_update_attrs/3`.
 */
export const updatedNextRunAt = (site: Pick<ScheduledSite, "next_run_at">, now: number): number =>
  site.next_run_at ?? now;

/** The logical slot of a due site: the deferred slot, or the stored slot. */
export const logicalSlot = (
  site: Pick<ScheduledSite, "next_run_at" | "deferred_scheduled_for">,
): number | null => site.deferred_scheduled_for ?? site.next_run_at;

/**
 * The slot after the logical slot. A deferral does not move it, so the
 * schedule does not drift. `null` for a site without a schedule or a slot.
 * Port of `advance_schedule/1`.
 */
export const advancedSlot = (site: ScheduledSite): number | null => {
  const slot = logicalSlot(site);
  return slot === null || !isSchedule(site.schedule)
    ? null
    : slot + SCHEDULE_INTERVAL_MS[site.schedule];
};

/** True for a site whose ownership has not expired at `now`. A run and a recheck need it. */
const hasCurrentOwnership = (
  site: Pick<ScheduledSite, "ownership_expires_at">,
  now: number,
): boolean => site.ownership_expires_at !== null && site.ownership_expires_at > now;

/** True when the site may run at `now`. Port of `due_site?/2`. */
export const isDue = (site: ScheduledSite, now: number): boolean =>
  site.status === "verified" &&
  site.schedule !== null &&
  site.current_policy_version > 0 &&
  site.next_run_at !== null &&
  hasCurrentOwnership(site, now) &&
  site.next_run_at <= now;

/** True when the site has a schedule that an alarm must serve. */
export const isScheduled = (site: ScheduledSite): boolean =>
  site.status === "verified" && site.schedule !== null && site.next_run_at !== null;

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.min(Math.max(value, minimum), maximum);

/**
 * The retry time after a quota denial: `retryAfterSeconds` from the quota,
 * at least 1 second and at most 1 hour. Port of `defer_due_site/3`.
 */
export const quotaRetryAt = (now: number, retryAfterSeconds: number): number =>
  now + clamp(Math.trunc(retryAfterSeconds) * 1000, 1000, MAX_DEFERRAL_MS);

/**
 * The retry time after a failed scheduling attempt. Elixir waits a fixed
 * 5 minutes. The port waits as long as the slot is already late, at least
 * 5 minutes and at most 1 hour, so repeated failures back off
 * exponentially without a stored counter.
 */
export const failureRetryAt = (
  site: Pick<ScheduledSite, "next_run_at" | "deferred_scheduled_for">,
  now: number,
): number => {
  const slot = logicalSlot(site) ?? now;
  return now + clamp(now - slot, FAILURE_DEFERRAL_MS, MAX_DEFERRAL_MS);
};

/** FNV-1a (32 bit) of a text. A stable spread, not a secret. */
const fnv1a = (text: string): number => {
  let hash = 0x81_1c_9d_c5;
  for (const byte of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0;
  }
  return hash;
};

/** The fixed alarm offset of a site inside `ALARM_JITTER_MS`. */
export const alarmJitterMs = (siteId: string): number => fnv1a(siteId) % ALARM_JITTER_MS;

/**
 * The alarm time of the site Durable Object, or `null` when no alarm is due.
 * The jitter spreads sites with the same slot over five minutes. It never
 * changes the slot that a run records (`scheduled_for`).
 */
export const alarmAt = (site: ScheduledSite): number | null =>
  isScheduled(site) && site.next_run_at !== null ? site.next_run_at + alarmJitterMs(site.id) : null;

/** The pause between two rechecks of one site. Port of the `unique: [period: 300]` of `OwnershipVerificationJob`. */
export const RECHECK_INTERVAL_MS = 300_000;

/**
 * The time of the next ownership recheck, or `null`. A verified site with
 * an unexpired ownership enters the recheck window 7 days before the
 * expiry; inside the window a recheck runs at most every 5 minutes. Port of
 * `schedule_ownership_rechecks/1`.
 */
export const ownershipRecheckAt = (
  site: Pick<ScheduledSite, "status" | "ownership_expires_at"> & {
    readonly ownership_checked_at: number | null;
  },
  now: number,
): number | null => {
  if (
    site.status !== "verified" ||
    site.ownership_expires_at === null ||
    site.ownership_expires_at <= now
  ) {
    return null;
  }
  const windowStart = site.ownership_expires_at - OWNERSHIP_RECHECK_WINDOW_MS;
  const afterLastCheck =
    site.ownership_checked_at === null
      ? windowStart
      : site.ownership_checked_at + RECHECK_INTERVAL_MS;
  return Math.max(windowStart, afterLastCheck);
};

/**
 * The time when the alarm ends the ownership of a verified or paused site,
 * if no proof renews it before. `null` for a site without an ownership.
 */
export const ownershipEndAt = (
  site: Pick<ScheduledSite, "status" | "ownership_expires_at">,
): number | null =>
  (site.status === "verified" || site.status === "paused") && site.ownership_expires_at !== null
    ? site.ownership_expires_at + OWNERSHIP_EXPIRY_GRACE_MS
    : null;

/**
 * The next alarm of the site Durable Object: the slot, the recheck or the
 * end of the ownership, whichever comes first. With `recheckQueued`, the alarm has just queued a
 * recheck that has not written yet, so the next recheck waits the full
 * interval. Port of the `unique: [period: 300]` of `OwnershipVerificationJob`.
 *
 * A late slot of an expired ownership gives no alarm: it cannot run, so its
 * alarm would fire again at once.
 */
export const nextAlarmAt = (
  site: ScheduledSite & { readonly ownership_checked_at: number | null },
  now: number,
  recheckQueued = false,
): number | null => {
  const slot = alarmAt(site);
  const canFire = slot !== null && (slot > now || hasCurrentOwnership(site, now));
  const recheck = ownershipRecheckAt(site, now);
  const times = Arr.filter(
    [
      canFire ? slot : null,
      recheck !== null && recheckQueued ? Math.max(recheck, now + RECHECK_INTERVAL_MS) : recheck,
      ownershipEndAt(site),
    ],
    (time): time is number => time !== null,
  );
  return times.length === 0 ? null : Math.min(...times);
};
