/**
 * The data of a monitoring page: the view of the session from the API
 * Worker, the notice of the last post (read once), and the cookies to clear.
 * The route loaders call `loadMonitoring`; it runs on the server.
 *
 * Every answer is private: the response gets `cache-control: private,
 * no-store` and `referrer-policy: no-referrer` (also for a client
 * navigation, whose server function answer the pipeline marks).
 */
import type { MonitoringView, Notice, ViewAnswer } from "@isagentready/monitoring-page/model";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import {
  clearNoticeCookie,
  clearSessionCookie,
  fetchView,
  noticeOf,
  sessionToken,
} from "./monitoring.ts";

interface MonitoringLoad {
  readonly view: MonitoringView | null;
  readonly notice: Notice | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const lookupSiteId = (id: string | null): string | null =>
  id === null || uuid.test(id) ? id : "00000000-0000-4000-8000-000000000000";

const pageView = (answer: ViewAnswer | null, id: string | null): MonitoringView | null => {
  if (answer === null) {
    setResponseStatus(503);
    return null;
  }
  const view = answer.view;
  if (view._tag !== "PrivateAccessRequired") return view;
  setResponseStatus(404);
  return { ...view, siteId: id ?? view.siteId };
};

const expireCookies = (clearNotice: boolean, clearSession: boolean): void => {
  const cookies = [];
  if (clearNotice) cookies.push(clearNoticeCookie());
  if (clearSession) cookies.push(clearSessionCookie());
  if (cookies.length > 0) setResponseHeader("set-cookie", cookies);
};

export const loadMonitoring = createServerFn({ method: "GET" })
  .validator(loadInput)
  .handler(async ({ data }): Promise<MonitoringLoad> => {
    const request = getRequest();
    privateHeaders();
    const notice = noticeOf(request);
    const answer = await fetchView(internalApi(workerEnv()), request, {
      siteId: lookupSiteId(data.siteId),
      newSite: data.newSite,
    });
    expireCookies(notice !== null, answer?.sessionValid === false && sessionToken(request) !== "");
    const view = pageView(answer, data.siteId);
    return { view, notice };
  });
