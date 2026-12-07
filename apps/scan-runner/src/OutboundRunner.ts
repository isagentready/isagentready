import * as Cloudflare from "@alchemy.run/cloudflare";
import type { WireCallJson, WireOutcomeJson } from "@isagentready/outbound-transport/wire";
import type * as Effect from "effect/Effect";

/**
 * The highest number of outbound runner instances. The API Worker sends
 * every call to one named host object, and a Durable Object has one
 * instance, so one instance serves every call.
 */
export const OUTBOUND_RUNNER_MAX_INSTANCES = 1;

/**
 * The container that sends the requests of the API Worker to destinations
 * that a user supplies: webhooks, ownership files and MCP callbacks. A
 * Worker cannot pin the address of a `fetch`, so the request runs here on
 * the pinned transport. It is a container class of its own, so a burst of
 * requests never takes a scan instance or a tool instance. This module holds
 * only the typed RPC shape. `outboundRuntime.ts` holds the program.
 */
export class OutboundRunner extends Cloudflare.Container<
  OutboundRunner,
  {
    /** Answers when the program serves. The host calls it after each start. */
    ready: () => Effect.Effect<true>;
    /**
     * One call of the pinned transport (`@isagentready/outbound-transport/wire`).
     * A value that is not a call gets `undefined`.
     */
    outbound: (call: WireCallJson) => Effect.Effect<WireOutcomeJson | undefined>;
  }
>()("OutboundRunner") {}
