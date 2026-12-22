/**
 * A fake Stripe API on the test machine for the site audit tests. It
 * answers `POST /v1/checkout/sessions` as Stripe does and records each
 * request. No test of the lane reaches Stripe. Like the start gate, it is
 * a small TCP server that reads one HTTP/1.1 request per connection.
 */
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { serveFixture } from "./fixtureHttp.ts";
import { laneServers } from "./laneServers.ts";

interface StripeRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly idempotencyKey: string | undefined;
  readonly form: URLSearchParams;
}

export interface FakeStripe {
  readonly requests: ReadonlyArray<StripeRequest>;
}

/** Starts the fake API at `SITE_AUDIT_STRIPE_API_BASE` for the scope. */
export const startFakeStripe: Effect.Effect<FakeStripe, never, Scope.Scope> = Effect.gen(
  function* () {
    const requests: Array<StripeRequest> = [];
    yield* serveFixture(laneServers.stripe, ({ path, authorization, idempotencyKey, body }) => {
      const form = new URLSearchParams(body);
      requests.push({ path, authorization, idempotencyKey, form });
      const id = `cs_test_${form.get("client_reference_id") ?? "none"}`;
      return {
        status: 200,
        body: `{"id":"${id}","url":"https://checkout.stripe.com/c/pay/${id}"}`,
      };
    });
    return { requests };
  },
);
