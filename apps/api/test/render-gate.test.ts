import { describe, expect, it } from "@effect/vitest";
import { acquire, emptyGate, type GatePolicy, release } from "../src/rendering/gate.ts";

const policy: GatePolicy = { capacity: 2, leaseMs: 1_000, dailyBudget: 3 };
const NOON = Date.UTC(2026, 11, 2, 12, 0, 0);

describe("render gate", () => {
  it("grants up to the capacity and then answers busy until the first lease ends", () => {
    const a = acquire(emptyGate, "a", NOON, policy);
    const b = acquire(a.state, "b", NOON + 100, policy);
    const c = acquire(b.state, "c", NOON + 200, policy);
    expect([a.decision._tag, b.decision._tag]).toEqual(["Granted", "Granted"]);
    expect(c.decision).toEqual({ _tag: "Busy", retryAfterMs: 800 });
    expect(acquire(c.state, "c", NOON + 1_001, policy).decision._tag).toBe("Granted");
  });

  it("renews the slot of a holder and counts the holder once a day", () => {
    const first = acquire(emptyGate, "a", NOON, policy);
    const again = acquire(first.state, "a", NOON + 500, policy);
    expect(again.decision._tag).toBe("Granted");
    expect(again.state.slots["a"]).toBe(NOON + 1_500);
    expect(again.state.counted).toEqual(["a"]);
  });

  it("stops new holders at the daily budget until the next UTC day", () => {
    let state = emptyGate;
    for (const holder of ["a", "b", "c"]) {
      state = release(acquire(state, holder, NOON, policy).state, holder, NOON);
    }
    const over = acquire(state, "d", NOON, policy);
    expect(over.decision).toEqual({ _tag: "OverBudget", retryAfterMs: 12 * 3_600_000 });
    expect(acquire(state, "a", NOON, policy).decision._tag).toBe("Granted");
    expect(acquire(over.state, "d", NOON + 12 * 3_600_000, policy).decision._tag).toBe("Granted");
  });

  it("releases a slot, and a release of a free slot changes nothing", () => {
    const a = acquire(emptyGate, "a", NOON, policy);
    const released = release(a.state, "a", NOON);
    expect(released.slots).toEqual({});
    expect(release(released, "a", NOON)).toEqual(released);
  });
});
