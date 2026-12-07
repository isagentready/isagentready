/**
 * The deploy step of a lane outside `test/stack` that tests the API Worker
 * of the complete stack, for example the replay lane (`test/replay`).
 * The Alchemy rule of `tooling/fallow/architecture.jsonc` keeps Alchemy in
 * `test/stack`, so such a lane imports this module, not Alchemy.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import * as Effect from "effect/Effect";
import Stack from "../../../alchemy.run.ts";

interface DeployedApi<A> {
  /** The test function of Alchemy for this file. */
  readonly test: Test.TestApi["test"];
  /** The result of `prepare` and the URL of the API Worker, after the deploy. */
  readonly context: Effect.Effect<{ readonly prepared: A; readonly apiUrl: string }>;
}

/**
 * Deploys the stack in local workerd one time for the test file and destroys
 * it after the last test. `prepare` runs before the deploy, so a missing
 * setting fails the file before the slow deploy starts.
 */
export const deployedApi = <A>(prepare: Test.TestEffect<A>): DeployedApi<A> => {
  const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
    providers: Cloudflare.providers(),
    dev: true,
  });
  const context = beforeAll(
    Effect.gen(function* () {
      const prepared = yield* prepare;
      const { apiUrl } = yield* deploy(Stack);
      yield* Test.getWhenReady(`${apiUrl}/health`);
      return { prepared, apiUrl };
    }),
    { timeout: 900_000 },
  );
  afterAll(destroy(Stack), { timeout: 300_000 });
  return { test, context };
};
