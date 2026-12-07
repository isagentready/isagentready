/**
 * The producer of the monitoring queue (`MonitoringJobs`) on a queue binding.
 *
 * - The body of each message is the output of `encodeMessage`, so the
 *   consumer can always decode it.
 * - Each message keeps its own delay (`delaySeconds`).
 * - A delay that is not an integer from 0 to `MAX_DELAY_SECONDS` refuses the
 *   whole call with `JobSendFailed`, before any message goes out.
 * - A call sends one batch of at most 100 messages (the limit of the queue).
 *   A larger call sends one batch for each 100 messages.
 * - A failed send gives `JobSendFailed`. The log line holds the tags only.
 */
import {
  decodeMessage,
  encodeMessage,
  JobSendFailed,
  MAX_DELAY_SECONDS,
  MonitoringJobs,
  type Send,
} from "./messages.ts";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

/** The largest batch of one `sendBatch` call of a Cloudflare Queue. */
const MAX_BATCH_MESSAGES = 100;

/** One message for the queue binding. */
export interface QueueMessage {
  readonly body: unknown;
  readonly delaySeconds: number;
}

/** The send of the queue binding. The Worker gives the native `sendBatch`. */
type SendBatch = (messages: ReadonlyArray<QueueMessage>) => Effect.Effect<void, JobSendFailed>;

/** True for a delay that the queue accepts. */
const isValidDelay = (delaySeconds: number): boolean =>
  Number.isInteger(delaySeconds) && delaySeconds >= 0 && delaySeconds <= MAX_DELAY_SECONDS;

const tags = (sends: ReadonlyArray<Send>): string =>
  Arr.join(
    Arr.map(sends, (send) => send.message._tag),
    ",",
  );

/** The `send` of `MonitoringJobs` on a `sendBatch` function. */
export const sendJobs =
  (sendBatch: SendBatch) =>
  (sends: ReadonlyArray<Send>): Effect.Effect<void, JobSendFailed> =>
    Effect.gen(function* () {
      if (!Arr.every(sends, (send) => isValidDelay(send.delaySeconds))) {
        yield* Effect.logError("Monitoring queue send refused: delay out of range").pipe(
          Effect.annotateLogs({ tags: tags(sends) }),
        );
        return yield* new JobSendFailed();
      }
      const messages = yield* Effect.forEach(sends, (send) =>
        Effect.map(encodeMessage(send.message), (body) => ({
          body,
          delaySeconds: send.delaySeconds,
        })),
      );
      yield* Effect.forEach(
        Arr.chunksOf(messages, MAX_BATCH_MESSAGES),
        (batch) =>
          sendBatch(batch).pipe(
            Effect.catchCause(() =>
              Effect.andThen(
                Effect.logError("Monitoring queue send failed").pipe(
                  Effect.annotateLogs({ tags: tags(sends) }),
                ),
                Effect.fail(new JobSendFailed()),
              ),
            ),
          ),
        { discard: true },
      );
    });

/** The producer layer on a `sendBatch` function. */
export const monitoringJobsLayer = (sendBatch: SendBatch): Layer.Layer<MonitoringJobs> =>
  Layer.succeed(MonitoringJobs, MonitoringJobs.of({ send: sendJobs(sendBatch) }));

/**
 * A producer that records each sent message and its delay, for tests. It
 * applies the delay rule of the real producer and decodes each body, as the
 * consumer does. With `fail`, each send fails.
 */
export const recordingJobsLayer = (
  sent: Ref.Ref<ReadonlyArray<Send>>,
  fail?: Ref.Ref<boolean>,
): Layer.Layer<MonitoringJobs> =>
  monitoringJobsLayer((messages) =>
    Effect.gen(function* () {
      if (fail !== undefined && (yield* Ref.get(fail))) {
        return yield* new JobSendFailed();
      }
      const decoded = yield* Effect.forEach(messages, (message) =>
        Effect.map(decodeMessage(message.body), (body) =>
          body === undefined ? [] : [{ message: body, delaySeconds: message.delaySeconds }],
        ),
      );
      yield* Ref.update(sent, (list) => [...list, ...Arr.flatten(decoded)]);
    }),
  );
