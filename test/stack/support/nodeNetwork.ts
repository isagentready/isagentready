/**
 * The network of a Chromium page in the stack lane. Docker adds or removes a network interface when
 * a container starts or stops, also during an image build of another test file. Chromium then stops
 * each request that runs with `ERR_NETWORK_CHANGED`. A stopped load of a client navigation shows the
 * error page of the router, and the test does not find the page that it waits for (issue 396).
 *
 * Here Node sends each request of the page, and Node keeps its connections after such a change.
 */
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { Page } from "playwright";

/**
 * Sends each request of the page from Node until the scope ends. Call it before `page.route`: a
 * later route gets each request first, and `route.fallback` gives the request to this one. The
 * page gets a redirect as it is, so its URL follows the redirect. Chromium itself then sends the
 * request for the target of the redirect.
 */
export const loadThroughNode = (
  page: Pick<Page, "route" | "unrouteAll">,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.asVoid(
    Effect.acquireRelease(
      Effect.promise(() =>
        page.route("**/*", (route) =>
          route.fetch({ maxRedirects: 0 }).then((response) => route.fulfill({ response })),
        ),
      ),
      // A request can still run at the end of a test. Its page closes, so its error says nothing.
      () => Effect.promise(() => page.unrouteAll({ behavior: "ignoreErrors" })),
    ),
  );
