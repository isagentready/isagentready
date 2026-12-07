import { describe, expect, it } from "@effect/vitest";
import { SCAN_RUNNER_MAX_INSTANCES, SCAN_RUNNER_SLOTS } from "../src/scan/instances.ts";

describe("scan runner instances", () => {
  it("keeps room for a stopping instance when every slot is busy", () => {
    // Each scan has its own instance. The instance of a finished scan can still stop
    // when the queue gives its slot to the next scan.
    expect(SCAN_RUNNER_MAX_INSTANCES).toBeGreaterThan(SCAN_RUNNER_SLOTS);
  });

  it("keeps the 4 slots of the Elixir scanning queue", () => {
    expect(SCAN_RUNNER_SLOTS).toBe(4);
  });
});
