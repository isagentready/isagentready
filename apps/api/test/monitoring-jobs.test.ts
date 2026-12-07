import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { JobSendFailed, MonitoringJobs, type Send } from "../src/monitoring/messages.ts";
import {
  monitoringJobsLayer,
  type QueueMessage,
  recordingJobsLayer,
} from "../src/monitoring/jobs.ts";

const recheck: Send = {
  message: { _tag: "Recheck", siteId: "site-1", attempt: 1 },
  delaySeconds: 0,
};

const sendWith = (batches: Array<ReadonlyArray<QueueMessage>>, sends: ReadonlyArray<Send>) =>
  Effect.flatMap(Effect.service(MonitoringJobs), (jobs) => jobs.send(sends)).pipe(
    Effect.provide(
      monitoringJobsLayer((messages) =>
        Effect.sync(() => {
          batches.push(messages);
        }),
      ),
    ),
  );

describe("the producer of the monitoring queue", () => {
  it.effect("sends the encoded messages with their delays in one batch", () =>
    Effect.gen(function* () {
      const batches: Array<ReadonlyArray<QueueMessage>> = [];
      yield* sendWith(batches, [recheck, { ...recheck, delaySeconds: 43_200 }]);
      expect(batches).toEqual([
        [
          { body: { _tag: "Recheck", siteId: "site-1", attempt: 1 }, delaySeconds: 0 },
          { body: { _tag: "Recheck", siteId: "site-1", attempt: 1 }, delaySeconds: 43_200 },
        ],
      ]);
    }),
  );

  it.effect("refuses a delay over 12 hours, a negative delay and a fraction before any send", () =>
    Effect.gen(function* () {
      for (const delaySeconds of [43_201, -1, 1.5]) {
        const batches: Array<ReadonlyArray<QueueMessage>> = [];
        const error = yield* Effect.flip(
          sendWith(batches, [recheck, { ...recheck, delaySeconds }]),
        );
        expect(error).toBeInstanceOf(JobSendFailed);
        expect(batches).toEqual([]);
      }
    }),
  );

  it.effect("sends at most 100 messages in one batch", () =>
    Effect.gen(function* () {
      const batches: Array<ReadonlyArray<QueueMessage>> = [];
      yield* sendWith(batches, Arr.replicate(recheck, 150));
      expect(Arr.map(batches, (batch) => batch.length)).toEqual([100, 50]);
    }),
  );

  it.effect("fails with JobSendFailed when the queue refuses the batch", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.flatMap(Effect.service(MonitoringJobs), (jobs) => jobs.send([recheck])).pipe(
          Effect.provide(monitoringJobsLayer(() => Effect.fail(new JobSendFailed()))),
        ),
      );
      expect(error).toBeInstanceOf(JobSendFailed);
    }),
  );

  it.effect("records the messages and their delays in the test layer", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Send>>([]);
      const down = yield* Ref.make(false);
      const send = (sends: ReadonlyArray<Send>) =>
        Effect.flatMap(Effect.service(MonitoringJobs), (jobs) => jobs.send(sends)).pipe(
          Effect.provide(recordingJobsLayer(sent, down)),
        );
      yield* send([{ ...recheck, delaySeconds: 60 }]);
      expect(yield* Ref.get(sent)).toEqual([{ ...recheck, delaySeconds: 60 }]);
      expect(yield* Effect.flip(send([{ ...recheck, delaySeconds: 50_000 }]))).toBeInstanceOf(
        JobSendFailed,
      );
      yield* Ref.set(down, true);
      expect(yield* Effect.flip(send([recheck]))).toBeInstanceOf(JobSendFailed);
      expect(yield* Ref.get(sent)).toHaveLength(1);
    }),
  );
});
