/**
 * A start gate for the stack lane. A new deployment of a container needs
 * minutes before it answers. The stack lane imitates that: with
 * `SCAN_RUNNER_STARTUP_GATE` set to a URL, the container program waits
 * until that URL answers `open` before it serves requests. The pipeline then
 * sees a container that does not answer, as after a real deployment.
 *
 * Only the stack lane sets the variable, and only together with
 * `SCAN_RUNNER_FIXTURES=1`.
 */
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Schedule from "effect/Schedule";

/** Waits until the gate answers `open`. It asks one time each half second. */
export const waitForStartupGate = (url: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const open = client.get(url).pipe(
      Effect.flatMap((response) => response.text),
      Effect.timeout("2 seconds"),
      Effect.filterOrFail((text) => text === "open"),
    );
    yield* open.pipe(Effect.retry(Schedule.spaced("500 millis")), Effect.orDie);
  }).pipe(Effect.provide(FetchHttpClient.layer));
