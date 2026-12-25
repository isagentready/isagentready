/**
 * The navigation of a Chromium page in the stack lane. Docker adds or removes a network interface
 * when a runner container starts or stops, and Chromium then stops the navigation that runs with
 * `ERR_NETWORK_CHANGED`. The lane has no control over that moment, so the navigation runs again.
 * Each other failure ends the test.
 */
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Page } from "playwright";

class NetworkChanged extends Schema.TaggedError<NetworkChanged>()(
  "@isagentready/test-stack/NetworkChanged",
  { message: Schema.String },
) {}

const RETRIES = 3;

type NavigateOptions = Parameters<Page["goto"]>[1];

export const navigate = (
  page: Pick<Page, "goto">,
  url: string,
  options?: NavigateOptions,
): Effect.Effect<void> =>
  Effect.promise(() =>
    (options === undefined ? page.goto(url) : page.goto(url, options)).then(
      () => null,
      (error: unknown) => {
        if (error instanceof Error && Str.includes("net::ERR_NETWORK_CHANGED")(error.message)) {
          return error.message;
        }
        return Promise.reject(error);
      },
    ),
  ).pipe(
    Effect.flatMap((message) =>
      message === null ? Effect.void : Effect.fail(new NetworkChanged({ message })),
    ),
    Effect.retry({ times: RETRIES, schedule: Schedule.spaced("500 millis") }),
    Effect.orDie,
  );
