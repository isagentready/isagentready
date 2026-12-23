import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type Admission,
  type AdmissionPolicy,
  AdmissionState,
  admit,
  emptyAdmissionState,
  holdsPlace,
  queuePlace,
  release,
} from "../src/scans/admission.ts";
import type { ScanKind } from "../src/scans/kind.ts";

const policy = { capacity: 2, leaseMs: 1_000, staleMs: 300, maxQueued: 3 };

interface Run {
  readonly admissions: ReadonlyArray<Admission>;
  readonly state: AdmissionState;
}

/** Runs the calls one after the other and returns each admission and the last state. */
const run = (
  calls: ReadonlyArray<{
    readonly scanId: string;
    readonly now: number;
    readonly kind?: ScanKind;
    readonly resume?: boolean;
  }>,
  start: AdmissionState = emptyAdmissionState,
  rules: AdmissionPolicy = policy,
): Run => {
  const initial: Run = { admissions: [], state: start };
  return Arr.reduce(calls, initial, (accumulated, call) => {
    const result = admit(accumulated.state, { ...call, policy: rules });
    return { admissions: [...accumulated.admissions, result.admission], state: result.state };
  });
};

describe("the attempts of one audit run", () => {
  const ask = (state: AdmissionState, attempt: number, now: number, resume = false) =>
    admit(state, { scanId: "a", attempt, now, policy: { ...policy, capacity: 1 }, resume }).state;

  it("a late release of attempt 1 leaves the slot to attempt 2", () => {
    const shared = ask(ask(emptyAdmissionState, 1, 0), 2, 1);
    expect(release(shared, "a", 1)).toEqual(shared);
    expect(release(shared, "a", 2)).toEqual(emptyAdmissionState);
  });

  it("a release without an attempt frees the place of each attempt", () => {
    expect(release(ask(emptyAdmissionState, 2, 0), "a")).toEqual(emptyAdmissionState);
    expect(release(run([{ scanId: "a", now: 0 }]).state, "a")).toEqual(emptyAdmissionState);
  });

  it("a late renewal of attempt 1 does not give the slot back to attempt 1", () => {
    const renewed = ask(ask(emptyAdmissionState, 2, 0), 1, 1, true);
    expect(release(renewed, "a", 1)).toEqual(renewed);
  });

  it("a late question of attempt 1 does not renew the slot or the queue entry of attempt 2", () => {
    const late = (state: AdmissionState) =>
      admit(state, { scanId: "a", attempt: 1, now: 5, policy: { ...policy, capacity: 1 } });
    const slot = ask(emptyAdmissionState, 2, 0);
    expect(late(slot)).toEqual({ state: slot, admission: { _tag: "Inactive" } });
    const queued = ask(run([{ scanId: "b", now: 0 }]).state, 2, 1);
    expect(late(queued)).toEqual({ state: queued, admission: { _tag: "Inactive" } });
  });

  it("a new attempt starts its own wait, and a restart of an attempt keeps it", () => {
    const one = { ...policy, capacity: 1 };
    const other = admit(emptyAdmissionState, { scanId: "b", now: 0, policy: one }).state;
    const wait = (state: AdmissionState, attempt: number, now: number) =>
      admit(state, { scanId: "a", attempt, now, policy: one });
    const first = wait(other, 2, 1);
    const restarted = wait(first.state, 2, 5);
    expect(restarted.admission).toEqual({ _tag: "Queued", position: 1, waitedMs: 4 });
    const next = wait(restarted.state, 3, 6);
    expect(next.admission).toEqual({ _tag: "Queued", position: 1, waitedMs: 0 });
    expect(wait(next.state, 3, 9).admission).toEqual({ _tag: "Queued", position: 1, waitedMs: 3 });
  });

  it("a late release of attempt 1 leaves the queue entry to attempt 2", () => {
    const taken = run([{ scanId: "b", now: 0 }]).state;
    const queued = ask(ask(taken, 1, 0), 2, 1);
    expect(Arr.map(release(queued, "a", 1).queue, (entry) => entry.scanId)).toEqual(["a"]);
    expect(release(queued, "a", 2).queue).toEqual([]);
  });
});

describe("admit", () => {
  it("gives free slots in order and queues the next scans first in, first out", () => {
    const { admissions } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 1 },
      { scanId: "c", now: 2 },
      { scanId: "d", now: 3 },
    ]);
    expect(admissions).toEqual([
      { _tag: "Granted" },
      { _tag: "Granted" },
      { _tag: "Queued", position: 1, waitedMs: 0 },
      { _tag: "Queued", position: 2, waitedMs: 0 },
    ]);
  });

  it("gives a freed slot to the first scan of the queue, not to the scan that asks first", () => {
    const full = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 1 },
      { scanId: "d", now: 2 },
    ]).state;
    const freed = release(full, "a");
    // d asks before c, but c is first in the queue.
    expect(run([{ scanId: "d", now: 10 }], freed).admissions).toEqual([
      { _tag: "Queued", position: 1, waitedMs: 8 },
    ]);
    const after = run(
      [
        { scanId: "c", now: 11 },
        { scanId: "d", now: 12 },
      ],
      freed,
    );
    expect(after.admissions).toEqual([
      { _tag: "Granted" },
      { _tag: "Queued", position: 1, waitedMs: 10 },
    ]);
  });

  it("renews the slot of a scan that asks again, and the slot expires without a renewal", () => {
    const { admissions, state } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "a", now: 900 },
      { scanId: "c", now: 1_100 },
    ]);
    // The lease of b ended at 1 000. c takes its slot; a renewed until 1 900.
    expect(admissions).toEqual([
      { _tag: "Granted" },
      { _tag: "Granted" },
      { _tag: "Granted" },
      { _tag: "Granted" },
    ]);
    expect(Arr.map(state.slots, (slot) => slot.scanId).sort()).toEqual(["a", "c"]);
  });

  it("drops a queued scan that stopped asking, so the scans behind it move up", () => {
    const { admissions } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 0 },
      { scanId: "d", now: 0 },
      { scanId: "d", now: 250 },
      { scanId: "d", now: 400 },
    ]);
    // c did not ask for 300 ms, so d is first at 400.
    expect(admissions.slice(3)).toEqual([
      { _tag: "Queued", position: 2, waitedMs: 0 },
      { _tag: "Queued", position: 2, waitedMs: 250 },
      { _tag: "Queued", position: 1, waitedMs: 400 },
    ]);
  });

  it("keeps the place and the wait of a scan that asks again after a long pause", () => {
    const { admissions } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 0 },
      // c did not ask for 400 ms, and no other scan took it out of the queue.
      { scanId: "c", now: 400 },
    ]);
    expect(admissions.at(-1)).toEqual({ _tag: "Queued", position: 1, waitedMs: 400 });
  });

  it("a release takes a scan out of the queue", () => {
    const { state } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 0 },
      { scanId: "d", now: 0 },
    ]);
    expect(run([{ scanId: "d", now: 1 }], release(state, "c")).admissions).toEqual([
      { _tag: "Queued", position: 1, waitedMs: 1 },
    ]);
  });

  it("refuses a new scan when the queue is full, and keeps the scans in it", () => {
    const { admissions, state } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 0 },
      { scanId: "d", now: 0 },
      { scanId: "e", now: 0 },
      { scanId: "f", now: 0 },
      { scanId: "e", now: 1 },
    ]);
    expect(admissions.slice(2)).toEqual([
      { _tag: "Queued", position: 1, waitedMs: 0 },
      { _tag: "Queued", position: 2, waitedMs: 0 },
      { _tag: "Queued", position: 3, waitedMs: 0 },
      { _tag: "Full" },
      { _tag: "Queued", position: 3, waitedMs: 1 },
    ]);
    expect(Arr.map(state.queue, (entry) => entry.scanId)).toEqual(["c", "d", "e"]);
  });

  it("puts a running scan that lost its lease at the front of the queue", () => {
    const { state } = run([
      { scanId: "a", now: 0 },
      { scanId: "b", now: 0 },
      { scanId: "c", now: 0 },
    ]);
    // The lease of a and b ended at 1 000. c takes a slot; d holds the other.
    const later = run(
      [
        { scanId: "c", now: 1_001 },
        { scanId: "d", now: 1_001 },
        { scanId: "e", now: 1_001 },
      ],
      state,
    ).state;
    const resumed = admit(later, { scanId: "a", now: 1_002, policy, resume: true });
    expect(resumed.admission).toEqual({ _tag: "Queued", position: 1, waitedMs: 0 });
    expect(Arr.map(resumed.state.queue, (entry) => entry.scanId)).toEqual(["a", "e"]);
  });
});

describe("admit with page scans", () => {
  const four = { capacity: 4, leaseMs: 1_000, staleMs: 300, maxQueued: 6 };
  const page = (scanId: string, now = 0) => ({ scanId, now, kind: "page" as const });
  const site = (scanId: string, now = 0) => ({ scanId, now, kind: "site" as const });
  const queued = (position: number, waitedMs = 0): Admission => ({
    _tag: "Queued",
    position,
    waitedMs,
  });
  const granted: Admission = { _tag: "Granted" };

  it("gives page scans two of the four slots, and a site scan passes the page scans that wait", () => {
    const { admissions, state } = run(
      [page("p1"), page("p2"), page("p3"), page("p4"), site("s1"), site("s2"), site("s3")],
      emptyAdmissionState,
      four,
    );
    expect(admissions).toEqual([
      granted,
      granted,
      queued(1),
      queued(2),
      granted,
      granted,
      // p3 and p4 cannot start while p1 and p2 run, so s3 is the next to start.
      queued(1),
    ]);
    expect(Arr.map(state.queue, ({ scanId }) => scanId)).toEqual(["p3", "p4", "s3"]);
  });

  it("gives a slot that a page scan frees to the first scan, and a slot of a site to the site", () => {
    const full = run(
      [page("p1"), page("p2"), site("s1"), site("s2"), page("p3"), site("s3")],
      emptyAdmissionState,
      four,
    ).state;
    expect(run([site("s3", 1), page("p3", 1)], release(full, "p1"), four).admissions).toEqual([
      queued(1, 1),
      granted,
    ]);
    expect(run([page("p3", 1), site("s3", 1)], release(full, "s1"), four).admissions).toEqual([
      queued(1, 1),
      granted,
    ]);
  });

  it("keeps the order of a page scan behind a site scan", () => {
    const { admissions } = run(
      [site("s1"), site("s2"), site("s3"), site("s4"), site("s5"), page("p1"), site("s6")],
      emptyAdmissionState,
      four,
    );
    expect(Arr.drop(admissions, 4)).toEqual([queued(1), queued(2), queued(3)]);
  });

  it("keeps half of the queue for site scans", () => {
    const { admissions } = run(
      [
        ...Arr.map(["p1", "p2", "p3", "p4", "p5", "p6"], (id) => page(id)),
        ...Arr.map(["s1", "s2", "s3"], (id) => site(id)),
      ],
      emptyAdmissionState,
      four,
    );
    expect(Arr.drop(admissions, 5)).toEqual([{ _tag: "Full" }, granted, granted, queued(1)]);
  });

  it("puts a page scan that lost its lease at the front, inside the limit of page scans", () => {
    const start = run([page("p1"), page("p2"), page("p3")], emptyAdmissionState, four).state;
    const { admissions, state } = run([{ ...page("p0", 1), resume: true }], start, four);
    expect(admissions).toEqual([queued(1)]);
    expect(Arr.map(state.queue, ({ scanId }) => scanId)).toEqual(["p0", "p3"]);
  });

  it("runs a page scan in a queue with one slot", () => {
    const { admissions } = run([page("p1"), site("s1")], emptyAdmissionState, {
      ...four,
      capacity: 1,
    });
    expect(admissions).toEqual([granted, queued(1)]);
  });

  it("gives a waiting page scan its mark back when an older version wrote the entry", () => {
    const start = {
      slots: [
        { scanId: "p1", leaseUntil: 900, kind: "page" as const },
        { scanId: "p2", leaseUntil: 900, kind: "page" as const },
      ],
      queue: [{ scanId: "p3", enqueuedAt: 0, seenAt: 0 }],
    };
    const { admissions, state } = run([page("p3", 1), site("s1", 1)], start, four);
    expect(state.queue).toEqual([{ scanId: "p3", enqueuedAt: 0, seenAt: 1, kind: "page" }]);
    expect(admissions).toEqual([queued(1, 1), granted]);
  });

  it("brings page scans back to their share when an older version removed the marks", () => {
    const start = {
      slots: [
        { scanId: "p1", leaseUntil: 900 },
        { scanId: "p2", leaseUntil: 900 },
      ],
      queue: [],
    };
    const { admissions, state } = run(
      [page("p3"), page("p4"), page("p1", 1), page("p2", 1), site("s1", 1), site("s2", 1)],
      start,
      four,
    );
    expect(admissions).toEqual([granted, granted, queued(1), queued(1), granted, granted]);
    expect(Arr.map(state.slots, ({ scanId }) => scanId)).toEqual(["p3", "p4", "s1", "s2"]);
  });

  it("puts a page scan that lost its lease in the queue also over the limit of page scans", () => {
    const start = run(
      Arr.map(["p1", "p2", "p3", "p4", "p5"], (id) => page(id)),
      emptyAdmissionState,
      four,
    ).state;
    expect(run([page("p6", 1)], start, four).admissions).toEqual([{ _tag: "Full" }]);
    const resumed = run([{ ...page("p0", 1), resume: true }], start, four);
    expect(resumed.admissions).toEqual([queued(1)]);
    // Four page scans now wait on three places, and the queue has room for site scans only.
    expect(run([page("p6", 1)], resumed.state, four).admissions).toEqual([{ _tag: "Full" }]);
  });

  it("reads a stored entry without a kind as a site scan", () => {
    const stored = {
      slots: [
        { scanId: "a", leaseUntil: 900 },
        { scanId: "b", leaseUntil: 900 },
      ],
      queue: [],
    };
    const old = Result.getOrThrow(Schema.decodeResult(AdmissionState)(stored));
    expect(run([page("p1"), page("p2"), page("p3")], old, four).admissions).toEqual([
      granted,
      granted,
      queued(1),
    ]);
  });
});

describe("the place of a scan for a reader of the queue", () => {
  const now = 10_000;
  const state: AdmissionState = {
    slots: [
      { scanId: "runs", leaseUntil: now + 1 },
      { scanId: "stopped", leaseUntil: now - 1 },
    ],
    queue: [
      { scanId: "gone", enqueuedAt: 0, seenAt: now - 301 },
      { scanId: "first", enqueuedAt: 0, seenAt: now - 299 },
      { scanId: "second", enqueuedAt: 0, seenAt: now },
    ],
  };
  const read = { now, staleMs: 300 };

  it.each([
    ["runs", true],
    ["stopped", false],
    ["first", true],
    ["gone", false],
    ["unknown", false],
  ])("the scan %s holds a place: %s", (scanId, holds) => {
    expect(holdsPlace(state, { ...read, scanId })).toBe(holds);
  });

  it.each([
    ["first", 1],
    ["second", 2],
    ["gone", null],
    ["runs", null],
  ])("the scan %s waits at the place %s", (scanId, place) => {
    expect(queuePlace(state, { ...read, scanId })).toBe(place);
  });
});
