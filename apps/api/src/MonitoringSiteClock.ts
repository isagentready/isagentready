import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { encodeMessage, type MonitoringMessage } from "./monitoring/messages.ts";
import { MonitoringJobsQueue } from "./MonitoringJobsQueue.ts";

const StoredSite = Schema.String.check(Schema.isMaxLength(64));

/**
 * The alarm of one monitored site. The object name is the site id. `arm`
 * sets the alarm, or deletes it for `null`. The alarm sends `SiteAlarm` to
 * the queue; the consumer runs the alarm handler of the domain and arms the
 * next alarm. A failed send fails the alarm, and the platform retries it;
 * after the retries, the late alarm job finds the site.
 */
export class MonitoringSiteClock extends Cloudflare.DurableObject<
  MonitoringSiteClock,
  {
    arm: (input: {
      readonly siteId: string;
      readonly at: number | null;
    }) => Effect.Effect<void, never, RuntimeContext>;
  }
>()("MonitoringSiteClock") {}

const SITE_KEY = "site";

export const MonitoringSiteClockLive = MonitoringSiteClock.make(
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;
    const jobs = yield* MonitoringJobsQueue;
    const queue = yield* Cloudflare.Queues.WriteQueue(jobs);
    const handlers = {
      arm: (input: { readonly siteId: string; readonly at: number | null }) =>
        Effect.gen(function* () {
          yield* state.storage.put(SITE_KEY, input.siteId);
          if (input.at === null) {
            yield* state.storage.deleteAlarm();
            return;
          }
          yield* state.storage.setAlarm(input.at);
        }),
      alarm: () =>
        Effect.gen(function* () {
          const stored = Schema.decodeUnknownOption(StoredSite)(yield* state.storage.get(SITE_KEY));
          if (Option.isNone(stored)) {
            return;
          }
          const message: MonitoringMessage = { _tag: "SiteAlarm", siteId: stored.value };
          yield* queue.send(yield* encodeMessage(message), { contentType: "json" });
        }).pipe(Effect.orDie),
    };
    return yield* Effect.succeed(Effect.succeed(handlers));
  }),
);
