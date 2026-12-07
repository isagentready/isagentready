/**
 * The DNS seam: the A (`inet`) or AAAA (`inet6`) answers of one host name.
 * A port of the `:family_resolver` option of the Elixir transport.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { IpAddress } from "./IpAddress.ts";

export type AddressFamily = "inet" | "inet6";

/** A failed lookup of one family. `reason` is for logs only: the transport ignores it. */
export class ResolverError extends Schema.TaggedError<ResolverError>()(
  "@isagentready/outbound-transport/ResolverError",
  { reason: Schema.String },
) {}

export interface ResolverShape {
  /**
   * The answers of one family, in the order of the answer. An empty list is
   * NODATA. The resolver returns only addresses of the asked family.
   */
  readonly resolve: (
    host: string,
    family: AddressFamily,
  ) => Effect.Effect<ReadonlyArray<IpAddress>, ResolverError>;
}

export class Resolver extends Context.Service<Resolver, ResolverShape>()(
  "@isagentready/outbound-transport/Resolver",
) {}
