/**
 * The data of a monitoring page: the view of the session from the API
 * Worker, and the notice of the last post (read once, then its cookie clears).
 * The route loaders call `loadMonitoring`; it runs on the server.
 *
 * Every answer is private: the response gets `cache-control: private,
 * no-store` and `referrer-policy: no-referrer` (also for a client
 * navigation, whose server function answer the pipeline marks).
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import { loadPage, type MonitoringLoad } from "./monitoring.ts";

/** The input of a load: the site id of the path (any text) and the `new` query. */
const loadInput = (
  input: unknown,
): { readonly siteId: string | null; readonly newSite: boolean } => {
  if (typeof input !== "object" || input === null) return { siteId: null, newSite: false };
  const siteId: unknown = Reflect.get(input, "siteId");
  const newSite: unknown = Reflect.get(input, "newSite");
  return {
    siteId: typeof siteId === "string" ? siteId.slice(0, 64) : null,
    newSite: newSite === true,
  };
};

/** The private headers of a monitoring answer. */
const privateHeaders = (): void => {
  setResponseHeader("cache-control", "private, no-store");
  setResponseHeader("referrer-policy", "no-referrer");
  setResponseHeader("x-robots-tag", "noindex, nofollow");
};

export const loadMonitoring = createServerFn({ method: "GET" })
  .validator(loadInput)
  .handler(async ({ data }): Promise<MonitoringLoad> => {
    const request = getRequest();
    privateHeaders();
    const { load, status, cookies } = await loadPage(internalApi(workerEnv()), request, data);
    if (status !== 200) setResponseStatus(status);
    if (cookies.length > 0) setResponseHeader("set-cookie", [...cookies]);
    return load;
  });
