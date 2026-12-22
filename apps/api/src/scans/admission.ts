/**
 * The scanner queue. The container platform has no queue for a free
 * instance: a container start that finds no free instance fails. So the
 * scan workflow asks for a slot before each run, and a scan without a slot
 * waits in a first-in first-out queue.
 *
 * One Durable Object holds the slots and the queue and runs one call at a
 * time. The functions below are its logic, without storage.
 *
 * - A slot has a lease. The workflow renews the lease before each run and
 *   frees the slot at the end. A slot of a workflow that stopped without a
 *   release expires after the lease.
 * - A queued scan asks again at each poll. An entry that did not ask for
 *   `staleMs` leaves the queue, so a stopped workflow does not block the
 *   scans behind it.
 * - Only the first scans of the queue can take free slots. The position of a
 *   scan is the number of scans that start before it, plus 1.
 * - A running scan that lost its lease (`resume`) goes to the front of the
 *   queue, not to the end: it already waited its turn.
 * - The attempts of one audit run share a place. The place keeps the number of
 *   the latest attempt, and a release of an earlier attempt changes nothing.
 * - Page scans use at most half of the slots and half of the queue. A page
 *   scan over that limit keeps its place, and the scans behind it can start
 *   first. A site scan thus never waits for page scans in all slots. A page
 *   scan that asks for the slot that it has loses it when other page scans
 *   hold the share. That happens after an older version removed the marks.
 * - The queue holds at most `maxQueued` scans. A new scan over that limit
 *   gets `Full` and fails at once. The limit also bounds the stored value.
 *   Both limits of the queue stop only a new scan. A running scan that lost
 *   its lease (`resume`) always enters the queue.
 *
 * docs/architecture/scan-pipeline.md, section "Scanner queue", gives the
 * values and the limits.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ScanKind } from "./kind.ts";

export interface AdmissionPolicy {
  /** The number of scans that run at the same time. At most the container limit. */
  readonly capacity: number;
  /** The time that a slot stays taken without a renewal. */
  readonly leaseMs: number;
  /** The time after which a queued scan that did not ask again leaves the queue. */
  readonly staleMs: number;
  /** The most scans in the queue. */
  readonly maxQueued: number;
}

/** The latest attempt that asked for the place. Only the audits give one. */
const attemptField = { attempt: Schema.optionalKey(Schema.Finite) };

/** The mark of a page scan. A value without it is a site scan or an audit, also a value of an older version. */
const pageMark = { kind: Schema.optionalKey(Schema.Literal("page")) };

const Slot = Schema.Struct({
  scanId: Schema.String,
  leaseUntil: Schema.Finite,
  ...pageMark,
  ...attemptField,
});

const QueueEntry = Schema.Struct({
  scanId: Schema.String,
  ...pageMark,
  enqueuedAt: Schema.Finite,
  seenAt: Schema.Finite,
  ...attemptField,
});
type QueueEntry = typeof QueueEntry.Type;

/** The stored state of the scanner queue. */
export const AdmissionState = Schema.Struct({
  slots: Schema.Array(Slot),
  queue: Schema.Array(QueueEntry),
});
export type AdmissionState = typeof AdmissionState.Type;

export const emptyAdmissionState: AdmissionState = { slots: [], queue: [] };

export type Admission =
  | { readonly _tag: "Granted" }
  /** The queue is full. The scan did not enter it. */
  | { readonly _tag: "Full" }
  /** A later attempt asked for the place. This attempt must end. */
  | { readonly _tag: "Inactive" }
  | {
      readonly _tag: "Queued";
      /** 1 is next. */
      readonly position: number;
      /** The time since the scan entered the queue. */
      readonly waitedMs: number;
    };

/** The latest attempt that asked for a place, with the request. */
const latestAttempt = (
  places: ReadonlyArray<{ readonly scanId: string; readonly attempt?: number }>,
  request: { readonly scanId: string; readonly attempt?: number },
): { readonly attempt?: number } => {
  const attempts = Arr.filterMap(
    [request, ...Arr.filter(places, (place) => place.scanId === request.scanId)],
    ({ attempt }) => (attempt === undefined ? Result.failVoid : Result.succeed(attempt)),
  );
  return Arr.isReadonlyArrayNonEmpty(attempts) ? { attempt: Math.max(...attempts) } : {};
};

/**
 * The time from which the wait of an attempt counts. A later attempt keeps the
 * position of the earlier one, but starts its own wait: else it could reach
 * the longest wait with its first question.
 */
const waitStart = (
  known: QueueEntry | undefined,
  attempt: number | undefined,
  now: number,
): number => {
  if (known === undefined) return now;
  const isLater = attempt !== undefined && known.attempt !== undefined && attempt > known.attempt;
  return isLater ? now : known.enqueuedAt;
};

interface AdmitResult {
  readonly state: AdmissionState;
  readonly admission: Admission;
}

const isPage = ({ kind }: { readonly kind?: "page" }): boolean => kind === "page";

/** The part of a limit that page scans can use. */
const pageShare = (limit: number): number => Math.max(1, Math.floor(limit / 2));

const pagesIn = (items: ReadonlyArray<{ readonly kind?: "page" }>): number =>
  Arr.filter(items, isPage).length;

/** `true` when the page scans of `items` use their part of `limit`. */
const pagesFill = (items: ReadonlyArray<{ readonly kind?: "page" }>, limit: number): boolean =>
  pagesIn(items) >= pageShare(limit);

/** `true` when the queue takes no new scan of this kind. */
const queueIsFull = (waiting: AdmissionState["queue"], page: boolean, maxQueued: number): boolean =>
  waiting.length >= maxQueued || (page && pagesFill(waiting, maxQueued));

/** The turn of a scan behind the scans `before` it, when `running` holds the taken slots. */
const turnOf = (
  running: AdmissionState["slots"],
  before: AdmissionState["queue"],
  page: boolean,
  capacity: number,
): { readonly starts: boolean; readonly position: number } => {
  const free = Math.max(0, capacity - running.length);
  const freeForPages = Math.max(0, pageShare(capacity) - pagesIn(running));
  const pagesBefore = pagesIn(before);
  // The scans before this one that can take a slot. A page scan over the limit of pages cannot.
  const ahead = before.length - Math.max(0, pagesBefore - freeForPages);
  // A page scan waits for each scan before it. A site scan passes the page scans over the limit.
  const waitsFor = page ? before.length : ahead;
  return {
    starts: ahead < free && (!page || pagesBefore < freeForPages),
    position: waitsFor - Math.min(free, ahead) + 1,
  };
};

/**
 * Puts the entry of a scan in the queue. A scan that waits at `index` keeps its
 * place, and its first time while the attempt is the same. Another scan goes to
 * the end, or to the front when it already ran (`resume`).
 */
const enqueue = (
  waiting: AdmissionState["queue"],
  index: Option.Option<number>,
  fresh: QueueEntry,
  resume: boolean,
): {
  readonly entry: QueueEntry;
  readonly place: number;
  readonly queue: ReadonlyArray<QueueEntry>;
} => {
  if (index._tag === "Some") {
    const before = waiting[index.value];
    const enqueuedAt = waitStart(before, fresh.attempt, fresh.enqueuedAt);
    const entry = { ...before, ...fresh, enqueuedAt };
    return {
      entry,
      place: index.value,
      queue: Arr.map(waiting, (item, at) => (at === index.value ? entry : item)),
    };
  }
  return resume
    ? { entry: fresh, place: 0, queue: [fresh, ...waiting] }
    : { entry: fresh, place: waiting.length, queue: [...waiting, fresh] };
};

/**
 * Gives a slot to a scan, renews the slot that it has, or keeps it in the
 * queue. A call for a scan that is not in the queue puts it at the end. A late
 * call of an earlier attempt changes nothing.
 */
export const admit = (
  state: AdmissionState,
  request: {
    readonly scanId: string;
    /** The attempt that asks, when more than one attempt can share the place. */
    readonly attempt?: number;
    readonly now: number;
    readonly policy: AdmissionPolicy;
    /** The scan already runs and asks for its slot again. */
    readonly resume?: boolean;
    /** Default: `site`. */
    readonly kind?: ScanKind;
  },
): AdmitResult => {
  const { scanId, now, policy } = request;
  const mark = request.kind === "page" ? { kind: "page" as const } : {};
  const live = Arr.filter(state.slots, (slot) => slot.leaseUntil > now);
  const others = Arr.filter(live, (slot) => slot.scanId !== scanId);
  const attempt = latestAttempt([...live, ...state.queue], request);
  if (request.attempt !== undefined && request.attempt !== attempt.attempt) {
    return { state, admission: { _tag: "Inactive" } };
  }
  const lease = { scanId, leaseUntil: now + policy.leaseMs, ...mark, ...attempt };
  const waiting = Arr.filter(
    state.queue,
    (entry) => entry.scanId === scanId || now - entry.seenAt < policy.staleMs,
  );
  const holds = others.length < live.length;
  const resume = holds || request.resume === true;
  if (holds && !(isPage(mark) && pagesFill(others, policy.capacity))) {
    return {
      state: {
        slots: [...others, lease],
        queue: Arr.filter(waiting, (entry) => entry.scanId !== scanId),
      },
      admission: { _tag: "Granted" },
    };
  }
  const index = Arr.findFirstIndex(waiting, (entry) => entry.scanId === scanId);
  if (index._tag === "None" && !resume && queueIsFull(waiting, isPage(mark), policy.maxQueued)) {
    return { state: { slots: others, queue: waiting }, admission: { _tag: "Full" } };
  }
  const { entry, place, queue } = enqueue(
    waiting,
    index,
    { scanId, enqueuedAt: now, seenAt: now, ...mark, ...attempt },
    resume,
  );
  const turn = turnOf(others, Arr.take(queue, place), isPage(mark), policy.capacity);
  if (turn.starts) {
    return {
      state: {
        slots: [...others, lease],
        queue: Arr.filter(queue, (item) => item.scanId !== scanId),
      },
      admission: { _tag: "Granted" },
    };
  }
  return {
    state: { slots: others, queue },
    admission: { _tag: "Queued", position: turn.position, waitedMs: now - entry.enqueuedAt },
  };
};

/**
 * `true` while a live workflow holds a place: a slot with a lease, or a
 * queue entry that asked within `staleMs`. A workflow that ended holds no
 * place after its lease or its last question.
 */
export const holdsPlace = (
  state: AdmissionState,
  request: { readonly scanId: string; readonly now: number; readonly staleMs: number },
): boolean =>
  Arr.some(
    state.slots,
    (slot) => slot.scanId === request.scanId && slot.leaseUntil > request.now,
  ) ||
  Arr.some(
    state.queue,
    (entry) => entry.scanId === request.scanId && request.now - entry.seenAt < request.staleMs,
  );

/**
 * The place of a scan in the queue: 1 is next. `null` when the scan has a
 * slot or no fresh queue entry. Entries that did not ask within `staleMs`
 * do not count.
 */
export const queuePlace = (
  state: AdmissionState,
  request: { readonly scanId: string; readonly now: number; readonly staleMs: number },
): number | null => {
  const fresh = Arr.filter(state.queue, (entry) => request.now - entry.seenAt < request.staleMs);
  const index = Arr.findFirstIndex(fresh, (entry) => entry.scanId === request.scanId);
  return index._tag === "Some" ? index.value + 1 : null;
};

/**
 * Frees the slot of a scan and takes the scan out of the queue. A place that a
 * later attempt asked for stays. A release without an attempt frees every place
 * of the scan: a public scan has no attempts, and a Worker of an earlier version
 * sends none during a deploy.
 */
export const release = (
  state: AdmissionState,
  scanId: string,
  attempt = Number.POSITIVE_INFINITY,
): AdmissionState => {
  const stays = (place: { readonly scanId: string; readonly attempt?: number }): boolean =>
    place.scanId !== scanId || (place.attempt ?? 0) > attempt;
  return { slots: Arr.filter(state.slots, stays), queue: Arr.filter(state.queue, stays) };
};

/** The scanner queue as the workflow and the cancel see it. */
export class ScanAdmission extends Context.Service<
  ScanAdmission,
  {
    readonly acquire: (
      scanId: string,
      policy: AdmissionPolicy,
      resume: boolean,
      kind: ScanKind,
    ) => Effect.Effect<Admission>;
    readonly release: (scanId: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/ScanAdmission") {}
