/**
 * A fake Stripe API on the test machine for the site audit tests. It
 * answers `POST /v1/checkout/sessions` as Stripe does and records each
 * request. No test of the lane reaches Stripe. Like the start gate, it is
 * a small TCP server that reads one HTTP/1.1 request per connection.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { serveFixture } from "./fixtureHttp.ts";

interface StripeRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly idempotencyKey: string | undefined;
  readonly form: URLSearchParams;
}

export interface FakeStripe {
  readonly requests: ReadonlyArray<StripeRequest>;
}

/** Starts the fake API on `STACK_STRIPE_PORT` for the scope. */
export const startFakeStripe: Effect.Effect<FakeStripe, never, Scope.Scope> = Effect.gen(
  function* () {
    const port = yield* Effect.orDie(Config.Int("STACK_STRIPE_PORT"));
    const requests: Array<StripeRequest> = [];
    yield* serveFixture(port, ({ path, authorization, idempotencyKey, body }) => {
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
