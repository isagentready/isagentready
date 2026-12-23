/**
 * The session cookie on a GET of a monitoring page. The answer of a GET with
 * an ended session must not remove the cookie that another answer set after
 * the browser sent that GET.
 */
import type { ViewAnswer } from "@isagentready/monitoring-page/model";
import { describe, expect, it } from "vite-plus/test";
import type { ApiFetcher } from "../src/server/internal-api.ts";
import { loadPage, NOTICE_COOKIE, SESSION_COOKIE } from "../src/server/monitoring.ts";
import { monitoringPost } from "../src/server/monitoring-routes.ts";

const origin = "https://isagentready.com";
const siteId = "4f1c2b9e-0d3a-4c5b-9e8f-1a2b3c4d5e6f";
const oldSession = "iar_session_old_site_session";
const newSession = "iar_session_new_workspace_session";

/** The view of the API Worker. Only the new session is valid. */
const viewOf = (session: string, requestedSite: string | null): ViewAnswer => {
  if (session === newSession) {
    return {
      view: { _tag: "Workspace", sites: [] },
      sessionValid: true,
      sessionKind: "workspace",
    };
  }
  return {
    view:
      requestedSite === null
        ? { _tag: "Acquisition", sessionSiteId: null }
        : { _tag: "PrivateAccessRequired", siteId: requestedSite },
    sessionValid: false,
    sessionKind: "none",
  };
};

/** The API Worker after a save ended the old session. */
const api: ApiFetcher = {
  fetch: async (request) => {
    const body: { readonly siteId: string | null } = await request.json();
    return Response.json(
      new URL(request.url).pathname.endsWith("/action")
        ? {
            redirect: "/en/monitoring",
            notice: null,
            session: { _tag: "Set", token: newSession },
            form: null,
          }
        : viewOf(request.headers.get("x-monitoring-session-token") ?? "", body.siteId),
    );
  },
};

const get = (cookie: string): Request =>
  new Request(`${origin}/en/monitoring`, { headers: { cookie } });

/** A browser cookie jar that applies `Set-Cookie` values in the order of the answers. */
const cookieJar = (session: string) => {
  const jar = new Map([[SESSION_COOKIE, session]]);
  return {
    session: () => jar.get(SESSION_COOKIE),
    apply: (values: ReadonlyArray<string>): void => {
      for (const value of values) {
        const [pair = "", ...attributes] = value.split("; ");
        const [name = "", content = ""] = pair.split("=");
        if (attributes.includes("Max-Age=0")) jar.delete(name);
        else jar.set(name, content);
      }
    },
  };
};

describe("a GET with the cookie of an ended session", () => {
  it("keeps the workspace cookie when its answer comes after the answer of the save", async () => {
    const jar = cookieJar(oldSession);
    const late = get(`${SESSION_COOKIE}=${oldSession}`);
    const saved = await monitoringPost(
      api,
      new Request(`${origin}/en/monitoring/workspace`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin,
          "sec-fetch-site": "same-origin",
          cookie: `${SESSION_COOKIE}=${oldSession}`,
        },
        body: "",
      }),
      { locale: "en", siteId: null, fixedAction: "save_to_workspace" },
    );
    jar.apply(saved.kind === "response" ? saved.response.headers.getSetCookie() : []);
    expect(jar.session()).toBe(newSession);

    const answer = await loadPage(api, late, { siteId: null, newSite: false });
    expect(answer.load.view).toEqual({ _tag: "Acquisition", sessionSiteId: null });
    jar.apply(answer.cookies);
    expect(jar.session()).toBe(newSession);

    const next = await loadPage(api, get(`${SESSION_COOKIE}=${jar.session() ?? ""}`), {
      siteId: null,
      newSite: false,
    });
    expect(next.load.view?._tag).toBe("Workspace");
  });

  it.each([
    ["the start page", null, 200, { _tag: "Acquisition", sessionSiteId: null }],
    ["a site page", siteId, 404, { _tag: "PrivateAccessRequired", siteId }],
    ["a page with a bad id", "bad", 404, { _tag: "PrivateAccessRequired", siteId: "bad" }],
  ] as const)("gives %s the answer of a browser without a cookie", async (_, id, status, view) => {
    const input = { siteId: id, newSite: false };
    const expected = { load: { view, notice: null }, status, cookies: [] };
    expect(await loadPage(api, get(""), input)).toEqual(expected);
    expect(await loadPage(api, get(`${SESSION_COOKIE}=${oldSession}`), input)).toEqual(expected);
  });

  it("answers 503 and keeps the cookie when the API Worker cannot check the session", async () => {
    const failed: ApiFetcher = { fetch: async () => new Response(null, { status: 500 }) };
    const request = get(`${SESSION_COOKIE}=${oldSession}`);
    expect(await loadPage(failed, request, { siteId: null, newSite: false })).toEqual({
      load: { view: null, notice: null },
      status: 503,
      cookies: [],
    });
  });

  it("clears only the notice after the first read", async () => {
    const request = get(`${SESSION_COOKIE}=${oldSession}; ${NOTICE_COOKIE}=status.saved`);
    const { load, cookies } = await loadPage(api, request, { siteId: null, newSite: false });
    expect(load.notice).toEqual({ kind: "status", key: "saved" });
    expect(cookies).toEqual([
      `${NOTICE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
    ]);
  });
});
