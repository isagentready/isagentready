import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  applyUpdate,
  initialState,
  type ProgressUpdate,
  type ScanProgressState,
  ServerMessage,
} from "../src/messages.ts";

const fold = (updates: ReadonlyArray<ProgressUpdate>): ScanProgressState =>
  Arr.reduce(
    updates,
    initialState("scan-1", 1_000),
    (state, update, index) => applyUpdate(state, update, 1_000 + index) ?? state,
  );

describe("applyUpdate", () => {
  it("moves through the phases of a scan and counts each change", () => {
    const state = fold([
      { _tag: "Starting", message: "Starting the scan runner" },
      { _tag: "Running" },
      { _tag: "Progress", checker: "discovery", message: "Checking discovery...", percent: 26 },
      { _tag: "Completed" },
    ]);
    expect(state).toEqual({
      scan_id: "scan-1",
      phase: "completed",
      checker: null,
      message: "Checking discovery...",
      percent: 100,
      error: null,
      queue_position: null,
      sequence: 4,
      updated_at: 1_003,
    });
  });

  it("keeps a terminal state when a late progress event arrives", () => {
    const failed = fold([{ _tag: "Running" }, { _tag: "Failed", error: "Domain not found." }]);
    expect(
      applyUpdate(failed, { _tag: "Progress", checker: null, message: "x", percent: 50 }, 9),
    ).toBeUndefined();
    expect(applyUpdate(failed, { _tag: "Completed" }, 9)).toBeUndefined();
    expect(failed.phase).toBe("failed");
    expect(failed.error).toBe("Domain not found.");
  });

  it("never lowers the percentage and clamps it to 0..100", () => {
    const state = fold([
      { _tag: "Progress", checker: null, message: "a", percent: 42.4 },
      { _tag: "Progress", checker: "security", message: "b", percent: 10 },
      { _tag: "Progress", checker: "security", message: "c", percent: null },
    ]);
    expect(state.percent).toBe(42);
    expect(fold([{ _tag: "Progress", checker: null, message: "d", percent: 140 }]).percent).toBe(
      100,
    );
  });

  it("shows the queue position of a waiting scan, and clears it when the scan starts", () => {
    const queued = fold([
      { _tag: "Queued", position: 3 },
      { _tag: "Queued", position: 2 },
    ]);
    expect(queued).toMatchObject({
      phase: "queued",
      queue_position: 2,
      message: "Queued, position 2",
      sequence: 2,
    });
    // The same position is no change, so no subscriber gets a message.
    expect(applyUpdate(queued, { _tag: "Queued", position: 2 }, 9)).toBeUndefined();
    const starting = applyUpdate(
      queued,
      { _tag: "Starting", message: "Starting the scanner..." },
      9,
    );
    expect(starting).toMatchObject({ phase: "starting", queue_position: null });
  });

  it("does not move a scan back to queued", () => {
    const running = fold([{ _tag: "Running" }]);
    expect(applyUpdate(running, { _tag: "Queued", position: 1 }, 5)).toBeUndefined();
    const starting = fold([{ _tag: "Starting", message: "Starting the scanner..." }]);
    expect(applyUpdate(starting, { _tag: "Queued", position: 1 }, 5)).toBeUndefined();
  });

  it.effect("encodes each state as a server message", () =>
    Effect.gen(function* () {
      const state = fold([{ _tag: "Canceled" }]);
      const encoded = yield* Schema.encodeEffect(ServerMessage)({ type: "state", state });
      expect(encoded).toEqual({ type: "state", state });
    }),
  );
});
