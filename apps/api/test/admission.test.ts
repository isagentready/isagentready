import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import {
  type Admission,
  type AdmissionState,
  admit,
  emptyAdmissionState,
  release,
} from "../src/scans/admission.ts";

const policy = { capacity: 2, leaseMs: 1_000, staleMs: 300, maxQueued: 3 };

interface Run {
  readonly admissions: ReadonlyArray<Admission>;
  readonly state: AdmissionState;
}

/** Runs the calls one after the other and returns each admission and the last state. */
const run = (
  calls: ReadonlyArray<{ readonly scanId: string; readonly now: number }>,
  start: AdmissionState = emptyAdmissionState,
): Run => {
  const initial: Run = { admissions: [], state: start };
  return Arr.reduce(calls, initial, (accumulated, call) => {
    const result = admit(accumulated.state, { ...call, policy });
    return { admissions: [...accumulated.admissions, result.admission], state: result.state };
  });
};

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
