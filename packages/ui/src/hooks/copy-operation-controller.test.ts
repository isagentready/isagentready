import { expect, test } from "vite-plus/test";
import {
  copyFeedbackDurationMs,
  createCopyOperationController,
  type CopyOutcome,
} from "./copy-operation-controller.ts";

type Deferred = {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (reason: Error) => void;
};

const deferred = (): Deferred => {
  const handlers: { resolve: () => void; reject: (reason: Error) => void } = {
    resolve: () => undefined,
    reject: () => undefined,
  };
  const promise = new Promise<void>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return {
    promise,
    resolve: () => handlers.resolve(),
    reject: (reason) => handlers.reject(reason),
  };
};

const denied = (): Promise<never> => Promise.reject(new Error("denied"));

test("announces success only after the clipboard write resolves", async () => {
  const writes: Array<string> = [];
  const announcements: Array<CopyOutcome> = [];
  const controller = createCopyOperationController({
    announce: (outcome) => announcements.push(outcome),
    write: async (text) => writes.push(await text),
  });
  expect(await controller.copy("npm install example")).toBe("success");
  expect(writes).toEqual(["npm install example"]);
  expect(announcements).toEqual(["success"]);
});

test("announces failure when the clipboard write rejects", async () => {
  const announcements: Array<CopyOutcome> = [];
  const controller = createCopyOperationController({
    announce: (outcome) => announcements.push(outcome),
    write: denied,
  });
  expect(await controller.copy("npm install example")).toBe("failure");
  expect(announcements).toEqual(["failure"]);
});

test("keeps a failure announced and schedules the cleanup of the visible feedback", async () => {
  const announcements: Array<CopyOutcome> = [];
  const cleanups: Array<string> = [];
  const scheduled: Array<{ readonly callback: () => void; readonly duration: number }> = [];
  const controller = createCopyOperationController({
    announce: (outcome) => announcements.push(outcome),
    cancelSchedule: () => undefined,
    clear: () => cleanups.push("clear"),
    schedule: (callback, duration) => {
      scheduled.push({ callback, duration });
      return "feedback-timer";
    },
    write: denied,
  });
  await controller.copy("npm install example");
  expect(announcements).toEqual(["failure"]);
  expect(cleanups).toEqual([]);
  expect(scheduled.map((item) => item.duration)).toEqual([copyFeedbackDurationMs]);
  scheduled[0]?.callback();
  expect(announcements).toEqual(["failure"]);
  expect(cleanups).toEqual(["clear"]);
});

test("announces failure when no clipboard writer is available", async () => {
  const announcements: Array<CopyOutcome> = [];
  const controller = createCopyOperationController({
    announce: (outcome) => announcements.push(outcome),
    write: null,
  });
  expect(await controller.copy("npm install example")).toBe("failure");
  expect(announcements).toEqual(["failure"]);
});

test("an earlier success cannot overwrite a newer failure", async () => {
  const first = deferred();
  const second = deferred();
  const announcements: Array<CopyOutcome> = [];
  const writes = [first.promise, second.promise];
  const controller = createCopyOperationController({
    announce: (outcome) => announcements.push(outcome),
    write: () => writes.shift() ?? denied(),
  });
  const firstAttempt = controller.copy("first");
  const secondAttempt = controller.copy("second");
  second.reject(new Error("newer attempt denied"));
  expect(await secondAttempt).toBe("failure");
  expect(announcements).toEqual(["failure"]);
  first.resolve();
  expect(await firstAttempt).toBe("success");
  expect(announcements).toEqual(["failure"]);
});
