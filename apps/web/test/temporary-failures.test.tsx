/**
 * The answers of the web app while the API Worker gives no answer or an error. A visitor must not
 * read that a link, a report or an order does not exist, when it only did not load.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { startScans } from "../src/server/compare-scans.ts";
import type { ApiFetcher } from "../src/server/internal-api.ts";
import { LINK_COOKIE } from "../src/server/monitoring.ts";
import { confirmLink, linkResultStatus } from "../src/server/monitoring-routes.ts";
import { reportDownload } from "../src/server/rendering.ts";
import { OWNER_COOKIE } from "../src/server/site-audit-cookies.ts";
import { access, accessLink, exportFile, orderPost } from "../src/server/site-audit-routes.ts";
import { loadOrderPage } from "../src/server/site-audits.ts";

const { env } = vi.hoisted(() => {
  const bindings: { API?: unknown } = {};
  return { env: bindings };
});
vi.mock("cloudflare:workers", () => ({ env }));

afterEach(() => {
  delete env.API;
});

const origin = "https://isagentready.com";
const orderId = "0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10";
const ownerCookie = `${OWNER_COOKIE}=${"o".repeat(43)}`;

const answers = (respond: () => Response): ApiFetcher => ({ fetch: async () => respond() });

/** The binding does not connect, or the API Worker fails. */
const failures: ReadonlyArray<readonly [name: string, api: ApiFetcher]> = [
  ["a lost connection", { fetch: () => Promise.reject(new Error("connection lost")) }],
  ["an error 500", answers(() => new Response("Internal Server Error", { status: 500 }))],
  ["an error 503", answers(() => Response.json({ error: "unavailable" }, { status: 503 }))],
];

const missing = answers(() => Response.json({ error: "not_found" }, { status: 404 }));

const get = (path: string, cookie = ownerCookie): Request =>
  new Request(`${origin}${path}`, { headers: { cookie } });

const post = (path: string, cookie: string, form: Record<string, string> = {}): Request =>
  new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      cookie,
      origin,
      "sec-fetch-site": "same-origin",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });

describe.for(failures)("a paid audit after %s", ([, api]) => {
  const path = `/en/audits/${orderId}`;

  it("loads the order page as unavailable, not as missing", async () => {
    const input = { id: orderId, reports: true };
    expect(await loadOrderPage(api, get(path), input)).toEqual({ kind: "unavailable" });
    expect(await loadOrderPage(missing, get(path), input)).toEqual({ kind: "missing" });
    expect(await loadOrderPage(api, get(path, ""), input)).toEqual({ kind: "missing" });
  });

  it("answers a private access link with 503, so the owner keeps the link", async () => {
    const link = get("/en/audits/access?token=sa1.k.payload.mac");
    const answer = await access(api, link, "en");
    expect(answer.status).toBe(503);
    expect(await answer.text()).toBe("Something went wrong on our end. Please try again later.");
    expect((await access(missing, link, "en")).status).toBe(404);
  });

  it("answers the file with the private access link with 503", async () => {
    const answer = await accessLink(api, get(`${path}/access-link`), "en", orderId);
    expect([answer.status, answer.headers.get("content-disposition")]).toEqual([503, null]);
    expect(await answer.text()).toBe("Something went wrong on our end. Please try again later.");
  });

  it("answers a text export with 503 and no advice about the PDF", async () => {
    const answer = await exportFile(api, get(`${path}/export/md`), orderId, "md");
    expect(answer.status).toBe(503);
    expect(await answer.text()).toBe("Something went wrong on our end. Please try again later.");
  });

  it("asks the owner to try a run or a payment again, and does not call it refused", async () => {
    for (const action of ["recheck", "retry", "resume"] as const) {
      const request = post(`${path}/${action}`, ownerCookie);
      const answer = await orderPost(api, request, "en", orderId, action);
      expect(answer.headers.get("location")).toBe(`${path}?notice=action_failed`);
    }
  });
});

describe.for(failures)("a monitoring e-mail link after %s", ([, api]) => {
  it("stays usable: the answer is 503 and the link cookie stays", async () => {
    const request = post("/en/monitoring/access", `${LINK_COOKIE}=access.iar_access_cookie_value`);
    const result = await confirmLink(api, request, "access", "en");
    expect(result).toEqual({ kind: "render", answer: "unavailable", cookies: [] });
    expect(linkResultStatus("unavailable")).toBe(503);
  });

  it("keeps the fresh token of the form for the next try", async () => {
    const request = post("/en/monitoring/recovery", "", { confirmation_token: "v1.k.payload.mac" });
    const result = await confirmLink(api, request, "recovery", "en");
    expect(result).toEqual({
      kind: "render",
      answer: "unavailable",
      cookies: [
        `${LINK_COOKIE}=recovery.v1.k.payload.mac; Path=/; Max-Age=1800; Secure; HttpOnly; SameSite=Lax`,
      ],
    });
  });

  it("keeps the token of an old path link for the next try", async () => {
    const token = "v1.k.payload.mac";
    const request = post(`/en/monitoring/email/verify/${token}`, "");
    const result = await confirmLink(api, request, "email", "en", token);
    expect(result.kind === "render" ? result.cookies : null).toEqual([
      `${LINK_COOKIE}=email.${token}; Path=/; Max-Age=1800; Secure; HttpOnly; SameSite=Lax`,
    ]);
  });
});

it.for(failures)("a report download after %s is unavailable", async ([, api]) => {
  expect(await reportDownload(api, get("/en/reports/token"), "token")).toEqual({
    kind: "failed",
    status: 503,
  });
});

it.for(failures)("a start of the compared scans after %s shows a notice", async ([, api]) => {
  env.API = api;
  const request = post("/en/compare/a.example/b.example", "");
  const answer = await startScans(request, "en", "a.example", "b.example");
  expect([answer.status, answer.headers.get("location")]).toEqual([
    303,
    "/en/compare/a.example/b.example?start=failed",
  ]);
});
