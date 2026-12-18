/**
 * The data of the live sections of the home page: one call of the API Worker
 * (`GET /pages/{locale}/home`). A failed call gives the alerts of `HomeLive`; the home page
 * keeps the status 200, because its other content does not depend on the data.
 */
import { createServerFn } from "@tanstack/react-start";
import { createApiClient } from "./api-client.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import { type HomeLoad, localizeHomeView } from "./rankings-request.ts";

export const loadHome = createServerFn({ method: "GET" })
  .validator((input: unknown): "en" | "nl" => (input === "nl" ? "nl" : "en"))
  .handler(async ({ data: locale }): Promise<HomeLoad> => {
    const result = await createApiClient(internalApi(workerEnv())).homePage(locale);
    return result.ok
      ? { kind: "view", view: localizeHomeView(result.data, locale), loadedAt: Date.now() }
      : { kind: "unavailable" };
  });
