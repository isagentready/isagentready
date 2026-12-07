/**
 * The messages of the benchmark queue (`BenchmarkJobs`).
 *
 * Rules of the queue:
 * - A message holds ids only.
 * - Queue retries (5, then the dead-letter queue) count only failures of the
 *   consumer code or storage. Planned deferrals (`busy` or `rate_limited`)
 *   ack cleanly and wait for the next 5-minute `sweepBenchmarks` tick so
 *   delayed messages never stack across sweeps.
 * - A body that does not decode goes to the dead-letter queue with a log
 *   line that holds its tag only.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));

/** Start the exact scan of one frozen observation: `rescanObservation`. */
const Rescan = Schema.TaggedStruct("Rescan", { observationId: Id });

const BenchmarkMessageSchema = Rescan;
export type BenchmarkMessage = typeof BenchmarkMessageSchema.Type;

/** A benchmark message and the seconds before the queue delivers it. */
export interface BenchmarkSend {
  readonly message: BenchmarkMessage;
  readonly delaySeconds: number;
}

/** One encoded message for the queue binding. */
interface BenchmarkQueueMessage {
  readonly body: unknown;
  readonly delaySeconds: number;
}

/** The longest delay of a Cloudflare Queue: 12 hours. */
const MAX_BENCHMARK_DELAY_SECONDS = 43_200;

/** The largest batch of one `sendBatch` call of a Cloudflare Queue. */
const MAX_BATCH_MESSAGES = 100;

/** A send without a delay. */
export const sendBenchmarkNow = (message: BenchmarkMessage): BenchmarkSend => ({
  message,
  delaySeconds: 0,
});

/** The decoded message of a queue body, or `undefined`. */
export const decodeBenchmarkMessage = (
  body: unknown,
): Effect.Effect<BenchmarkMessage | undefined> =>
  Schema.decodeUnknownEffect(BenchmarkMessageSchema)(body).pipe(
    Effect.orElseSucceed(() => undefined),
  );

/** The JSON body of a message for the queue. */
const encodeBenchmarkMessage = (message: BenchmarkMessage): Effect.Effect<unknown> =>
  Schema.encodeEffect(BenchmarkMessageSchema)(message).pipe(Effect.orDie);

/** The tag of a body for a log line: a short tag, or `unknown`. Never a payload value. */
export const benchmarkTagOf = (body: unknown): string => {
  const tag = typeof body === "object" && body !== null ? Reflect.get(body, "_tag") : undefined;
  return typeof tag === "string" && /^[A-Za-z]{1,40}$/u.test(tag) ? tag : "unknown";
};

/** A send to the benchmark queue or dead-letter queue failed. */
export class BenchmarkJobSendFailed extends Schema.TaggedError<BenchmarkJobSendFailed>()(
  "@isagentready/api/BenchmarkJobSendFailed",
  {},
) {}

/** The producer of the benchmark queue. */
export class BenchmarkJobs extends Context.Service<
  BenchmarkJobs,
  {
    readonly send: (
      sends: ReadonlyArray<BenchmarkSend>,
    ) => Effect.Effect<void, BenchmarkJobSendFailed>;
  }
>()("@isagentready/api/BenchmarkJobs") {}

/** The dead-letter queue of benchmark jobs. */
export class BenchmarkDeadLetters extends Context.Service<
  BenchmarkDeadLetters,
  { readonly send: (body: unknown) => Effect.Effect<void, BenchmarkJobSendFailed> }
>()("@isagentready/api/BenchmarkDeadLetters") {}

type SendBatch = (
  messages: ReadonlyArray<BenchmarkQueueMessage>,
) => Effect.Effect<void, BenchmarkJobSendFailed>;

const isValidDelay = (delaySeconds: number): boolean =>
  Number.isInteger(delaySeconds) &&
  delaySeconds >= 0 &&
  delaySeconds <= MAX_BENCHMARK_DELAY_SECONDS;

const tagsOf = (sends: ReadonlyArray<BenchmarkSend>): string =>
  Arr.join(
    Arr.map(sends, (send) => send.message._tag),
    ",",
  );

/** Encodes, validates delays, and sends messages in batches of at most 100. */
export const sendBenchmarkJobs =
  (sendBatch: SendBatch) =>
  (sends: ReadonlyArray<BenchmarkSend>): Effect.Effect<void, BenchmarkJobSendFailed> =>
    Effect.gen(function* () {
      if (sends.length === 0) {
        return;
      }
      if (!Arr.every(sends, (send) => isValidDelay(send.delaySeconds))) {
        yield* Effect.logError("Benchmark queue send refused: delay out of range").pipe(
          Effect.annotateLogs({ tags: tagsOf(sends) }),
        );
        return yield* new BenchmarkJobSendFailed();
      }
      const messages = yield* Effect.forEach(sends, (send) =>
        Effect.map(encodeBenchmarkMessage(send.message), (body) => ({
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
                Effect.logError("Benchmark queue send failed").pipe(
                  Effect.annotateLogs({ tags: tagsOf(sends) }),
                ),
                Effect.fail(new BenchmarkJobSendFailed()),
              ),
            ),
          ),
        { discard: true },
      );
    });

/** The producer layer on a `sendBatch` function. */
export const benchmarkJobsLayer = (sendBatch: SendBatch): Layer.Layer<BenchmarkJobs> =>
  Layer.succeed(BenchmarkJobs, BenchmarkJobs.of({ send: sendBenchmarkJobs(sendBatch) }));
