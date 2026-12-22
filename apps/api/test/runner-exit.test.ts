/**
 * The exit of a runner container that stopped during a scan: an exit for
 * lack of memory gives one closed error, each other exit a crash.
 */
import { describe, expect, it } from "@effect/vitest";
import { RunnerCrashed, RunnerNotReady, RunnerOutOfMemory } from "../src/scans/errors.ts";
import {
  exitCodeOf,
  runnerStopError,
  stoppedRunner,
  streamFailureReason,
} from "../src/scans/runnerExit.ts";

const exit = (code: number): string => `Container exited with unexpected exit code: ${code}`;

describe("the exit of a stopped runner", () => {
  it("reads the exit code of the runtime text", () => {
    expect(exitCodeOf(exit(134))).toBe(134);
    expect(exitCodeOf("ContainerError: Container exited with unexpected exit code: 137")).toBe(137);
    expect(exitCodeOf("Network connection lost.")).toBeUndefined();
  });

  it("gives one error for a V8 heap abort (134) and a kill at the instance memory (137)", () => {
    expect(stoppedRunner("stream ended", exit(134))).toEqual(
      new RunnerOutOfMemory({ exitCode: 134 }),
    );
    expect(stoppedRunner("stream ended", exit(137))).toEqual(
      new RunnerOutOfMemory({ exitCode: 137 }),
    );
  });

  it("gives a crash for another exit and for no exit", () => {
    expect(stoppedRunner("stream ended", exit(1))).toEqual(
      new RunnerCrashed({ reason: "stream ended" }),
    );
    expect(stoppedRunner("stream ended", undefined)).toEqual(
      new RunnerCrashed({ reason: "stream ended" }),
    );
  });

  it("gives the memory error also when the runner sent no progress yet", () => {
    // Measured on a test stage of Cloudflare: a page that exhausts the heap in the first checker
    // ends the process before the first progress event. As "not ready", the scan started a new
    // container about every 20 seconds, without an attempt, up to the limit of 40 tries.
    expect(runnerStopError("stream ended", exit(134), false)).toEqual(
      new RunnerOutOfMemory({ exitCode: 134 }),
    );
    expect(runnerStopError("stream ended", exit(137), false)).toEqual(
      new RunnerOutOfMemory({ exitCode: 137 }),
    );
  });

  it("gives a crash for another exit code without progress, so the attempt counts", () => {
    expect(runnerStopError("stream ended", exit(1), false)).toEqual(
      new RunnerCrashed({ reason: "stream ended" }),
    );
  });

  it("keeps a broken stream without an exit and without progress as not ready", () => {
    expect(runnerStopError("stream ended", undefined, false)).toEqual(
      new RunnerNotReady({ reason: "stream ended" }),
    );
    expect(runnerStopError("stream ended", undefined, true)).toEqual(
      new RunnerCrashed({ reason: "stream ended" }),
    );
  });

  it("keeps the text of a stream failure out of the reason of a page scan", () => {
    const text = "Error: no answer for https://example.com/docs/secret-token";
    expect(streamFailureReason("page", text)).toBe("the runner stream failed");
    expect(streamFailureReason("site", text)).toBe(text);
  });

  it("reads the exit texts that Cloudflare sends for a memory end", () => {
    // Measured on a test stage on 2026-12-04: a kill at the instance memory gives this text
    // without an exit code, and a V8 heap abort at the heap limit exits with 139 (SIGSEGV).
    const instance =
      "Process ran out of memory, configure higher memory limits or check the process telemetry for issues";
    expect(runnerStopError("the runner stopped", instance, false)).toEqual(
      new RunnerOutOfMemory({ exitCode: 137 }),
    );
    expect(runnerStopError("the runner stopped", exit(139), false)).toEqual(
      new RunnerOutOfMemory({ exitCode: 139 }),
    );
    expect(stoppedRunner("the runner stopped", instance)).toEqual(
      new RunnerOutOfMemory({ exitCode: 137 }),
    );
  });
});
