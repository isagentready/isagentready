import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import D1Relay from "./D1Relay.ts";

/** A small stack for the D1 tests: one Worker and one local D1 database. */
export const RelayStack = Alchemy.Stack(
  "isagentready-d1-relay",
  {
    providers: Cloudflare.providers(),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const relay = yield* D1Relay;
    return { relayUrl: relay.url.as<string>() };
  }),
);
