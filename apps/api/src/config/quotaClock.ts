import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { requireTestLane } from "./testLane.ts";

/** Only the local tools test reads quota time from its fixture on the loopback interface. */
export const quotaClock: Effect.Effect<Pick<Clock.Clock, "currentTimeMillis">> = Effect.gen(
  function* () {
    const port = yield* Config.option(Config.Port("TEST_QUOTA_CLOCK_PORT"));
    if (Option.isNone(port)) {
      return yield* Clock.Clock;
    }
    yield* requireTestLane("TEST_QUOTA_CLOCK_PORT");
    const currentTimeMillis = HttpClient.get(`http://127.0.0.1:${port.value}/quota-time`).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Int)),
      Effect.provide(FetchHttpClient.layer),
      Effect.orDie,
    );
    return { currentTimeMillis };
  },
).pipe(Effect.orDie);
