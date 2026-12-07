/**
 * The monitoring pages with local data only: the private cookies, the form
 * posts and the e-mail links against a fake API Worker, the private
 * headers, and the pages with hostile values.
 */
import type { MonitoringView, Projection } from "@isagentready/monitoring-page/model";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { MonitoringPage } from "../src/pages/monitoring/page.tsx";
import { InvalidLink, LinkConfirmation, LinkResult } from "../src/pages/monitoring/links.tsx";
import { siteTitleKeyOf, validateMonitoringSearch } from "../src/pages/monitoring/route-data.ts";
import { isMonitoringPath, monitoringHeaders } from "../src/shell/monitoring-private.ts";
import type { ApiFetcher } from "../src/server/internal-api.ts";
import {
  LINK_COOKIE,
  linkToken,
  NOTICE_COOKIE,
  noticeOf,
  safeRedirect,
  SESSION_COOKIE,
  sessionToken,
} from "../src/server/monitoring.ts";
import {
  confirmLink,
  exchangeLink,
  legacyPost,
  legacyStateStatus,
  linkResultStatus,
  monitoringPost,
} from "../src/server/monitoring-routes.ts";

const origin = "https://isagentready.com";
const siteId = "4f1c2b9e-0d3a-4c5b-9e8f-1a2b3c4d5e6f";
const sessionValue = "iar_session_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const rtl = String.fromCodePoint(0x20_2e);
const bell = String.fromCodePoint(7);

interface Seen {
  readonly path: string;
  readonly body: unknown;
  readonly session: string | null;
}

/** A fake API Worker: it records each call and answers with `reply`. */
const fakeApi = (reply: (path: string, body: unknown) => unknown, status = 200) => {
  const seen: Array<Seen> = [];
  const api: ApiFetcher = {
    fetch: async (request) => {
      const body: unknown = await request.json();
      const path = new URL(request.url).pathname;
      seen.push({ path, body, session: request.headers.get("x-monitoring-session") });
      return new Response(JSON.stringify(reply(path, body)), { status });
    },
  };
  return { api, seen };
};

const post = (
  path: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Request => {
  const body = new URLSearchParams(form).toString();
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(body.length),
      origin,
      "sec-fetch-site": "same-origin",
      cookie: `${SESSION_COOKIE}=${sessionValue}`,
      ...headers,
    },
    body,
  });
};

const cookies = (response: Response): ReadonlyArray<string> => response.headers.getSetCookie();

const answer = (overrides: object = {}) => ({
  redirect: `/en/monitoring/${siteId}`,
  notice: { kind: "status", key: "saved" },
  session: { _tag: "Keep" },
  form: null,
  ...overrides,
});

describe("the monitoring cookies", () => {
  it("reads only a session token of the token form", () => {
    const request = (cookie: string): Request => new Request(origin, { headers: { cookie } });
    expect(sessionToken(request(`${SESSION_COOKIE}=${sessionValue}`))).toBe(sessionValue);
    expect(sessionToken(request(`${SESSION_COOKIE}=<script>`))).toBe("");
    expect(sessionToken(request(`other=${sessionValue}`))).toBe("");
    expect(linkToken(request(`${LINK_COOKIE}=email.v1.k.p.t`), "access")).toBeNull();
    expect(linkToken(request(`${LINK_COOKIE}=access.iar_access_abcdefghij`), "access")).toBe(
      "iar_access_abcdefghij",
    );
    expect(noticeOf(request(`${NOTICE_COOKIE}=alert.proof_invalid`))).toEqual({
      kind: "alert",
      key: "proof_invalid",
    });
    expect(noticeOf(request(`${NOTICE_COOKIE}=alert.<b>`))).toBeNull();
  });

  it("keeps a redirect inside the monitoring pages", () => {
    expect(safeRedirect(`/en/monitoring/${siteId}`, "en")).toBe(`/en/monitoring/${siteId}`);
    expect(safeRedirect("https://evil.example/", "nl")).toBe("/nl/monitoring");
    expect(safeRedirect("//evil.example/en/monitoring", "en")).toBe("/en/monitoring");
    expect(safeRedirect(null, "en")).toBe("/en/monitoring");
  });

  it("marks each monitoring path private", () => {
    expect(isMonitoringPath("/en/monitoring")).toBe(true);
    expect(isMonitoringPath(`/nl/monitoring/${siteId}/legacy-access`)).toBe(true);
    expect(isMonitoringPath("/en/monitoringx")).toBe(false);
    expect(Object.fromEntries(monitoringHeaders)).toEqual({
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
      "referrer-policy": "no-referrer",
    });
  });
});

describe("a monitoring form post", () => {
  it("refuses a post of another site before the API", async () => {
    const { api, seen } = fakeApi(() => answer());
    const result = await monitoringPost(
      api,
      post(
        "/en/monitoring",
        { _action: "pause" },
        { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      ),
      {
        locale: "en",
        siteId,
      },
    );
    expect(result.kind === "response" ? result.response.status : 0).toBe(403);
    expect(seen).toEqual([]);
  });

  it("answers a change with 303, the session cookie and the notice", async () => {
    const { api, seen } = fakeApi(() =>
      answer({ session: { _tag: "Set", token: "iar_session_new_token_value" } }),
    );
    const result = await monitoringPost(
      api,
      post(`/en/monitoring/${siteId}`, { _action: "pause" }),
      { locale: "en", siteId },
    );
    expect(result.kind).toBe("response");
    if (result.kind === "response") {
      expect(result.response.status).toBe(303);
      expect(result.response.headers.get("location")).toBe(`/en/monitoring/${siteId}`);
      const [session, notice] = cookies(result.response);
      expect(session).toBe(
        `${SESSION_COOKIE}=iar_session_new_token_value; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax`,
      );
      expect(notice).toContain(`${NOTICE_COOKIE}=status.saved`);
    }
    expect(seen[0]?.session).toBe(sessionValue);
    expect(seen[0]?.body).toEqual({ action: "pause", locale: "en", siteId, fields: {} });
  });

  it("renders a form again with its answer, and refuses an unknown action", async () => {
    const form = {
      name: "setup",
      state: "form",
      errors: { url: "field_invalid_url" },
      values: { url: "x", email: "" },
      maskedEmail: null,
    };
    const { api } = fakeApi(() => answer({ redirect: null, notice: null, form }));
    const rendered = await monitoringPost(
      api,
      post("/en/monitoring", { _action: "request_setup", url: "x" }),
      { locale: "en", siteId: null },
    );
    expect(rendered.kind === "render" ? rendered.answer.form?.errors : null).toEqual({
      url: "field_invalid_url",
    });
    const unknown = await monitoringPost(api, post("/en/monitoring", { _action: "drop_table" }), {
      locale: "en",
      siteId: null,
    });
    expect(unknown.kind === "response" ? cookies(unknown.response)[0] : "").toContain(
      `${NOTICE_COOKIE}=alert.failed`,
    );
  });

  it("shows the limit of the API as a notice", async () => {
    const { api } = fakeApi(() => ({ error: "rate_limited" }), 429);
    const result = await monitoringPost(api, post("/en/monitoring", { _action: "request_setup" }), {
      locale: "en",
      siteId: null,
    });
    expect(result.kind === "response" ? cookies(result.response)[0] : "").toContain(
      "alert.rate_limited_request",
    );
  });
});

describe("an e-mail link", () => {
  it("moves the token to a cookie and answers without the token", () => {
    const response = exchangeLink("access", "iar_access_abcdefghijklmnop", "nl");
    expect(response?.status).toBe(303);
    expect(response?.headers.get("location")).toBe("/nl/monitoring/access");
    expect(response === null ? [] : cookies(response)).toEqual([
      `${LINK_COOKIE}=access.iar_access_abcdefghijklmnop; Path=/; Max-Age=1800; Secure; HttpOnly; SameSite=Lax`,
    ]);
    expect(exchangeLink("access", "<script>alert(1)</script>", "en")).toBeNull();
    expect(exchangeLink("access", null, "en")).toBeNull();
  });

  it("uses the token of the cookie once, sets the session and clears the link", async () => {
    const { api, seen } = fakeApi(() => ({
      _tag: "Opened",
      token: "iar_session_opened_value",
      redirect: `/en/monitoring/${siteId}`,
    }));
    const request = post(
      "/en/monitoring/access",
      {},
      { cookie: `${LINK_COOKIE}=access.iar_access_abcdefghijklmnop` },
    );
    const result = await confirmLink(api, request, "access", "en");
    expect(seen[0]?.body).toEqual({
      kind: "access",
      token: "iar_access_abcdefghijklmnop",
      locale: "en",
    });
    expect(seen[0]?.session).toBe("");
    if (result.kind === "response") {
      expect(result.response.status).toBe(303);
      expect(cookies(result.response)).toEqual([
        `${SESSION_COOKIE}=iar_session_opened_value; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax`,
        `${LINK_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
      ]);
    } else {
      expect.unreachable();
    }
  });

  it("uses a fresh fragment token over a stale link cookie", async () => {
    const { api, seen } = fakeApi(() => ({
      _tag: "Opened",
      token: "iar_session_opened_value",
      redirect: `/en/monitoring/${siteId}`,
    }));
    const request = post(
      "/en/monitoring/access",
      { access_token: "iar_access_fresh_fragment_value" },
      { cookie: `${LINK_COOKIE}=access.iar_access_stale_cookie_value` },
    );
    const result = await confirmLink(api, request, "access", "en");
    expect(seen[0]?.body).toEqual({
      kind: "access",
      token: "iar_access_fresh_fragment_value",
      locale: "en",
    });
    expect(result.kind === "response" ? result.response.status : null).toBe(303);
  });

  it("replaces a stale link cookie with the fresh fragment token when the link waits", async () => {
    const { api } = fakeApi(() => ({ error: "rate_limited" }), 429);
    const request = post(
      "/en/monitoring/access",
      { access_token: "iar_access_fresh_fragment_value" },
      { cookie: `${LINK_COOKIE}=access.iar_access_stale_cookie_value` },
    );
    const result = await confirmLink(api, request, "access", "en");
    expect(result).toEqual({
      kind: "render",
      answer: "rate_limited",
      cookies: [
        `${LINK_COOKIE}=access.iar_access_fresh_fragment_value; Path=/; Max-Age=1800; Secure; HttpOnly; SameSite=Lax`,
      ],
    });
  });

  it("keeps the link cookie when a cookie link waits, and clears it after an answer", async () => {
    const cookie = { cookie: `${LINK_COOKIE}=access.iar_access_cookie_only_value` };
    const limited = await confirmLink(
      fakeApi(() => ({ error: "rate_limited" }), 429).api,
      post("/en/monitoring/access", {}, cookie),
      "access",
      "en",
    );
    expect(limited).toEqual({ kind: "render", answer: "rate_limited", cookies: [] });
    const invalid = await confirmLink(
      fakeApi(() => ({ _tag: "Invalid" })).api,
      post("/en/monitoring/access", {}, cookie),
      "access",
      "en",
    );
    expect(invalid).toEqual({
      kind: "render",
      answer: { _tag: "Invalid" },
      cookies: [`${LINK_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`],
    });
  });

  it("answers a post without a token as an invalid link, without a call", async () => {
    const { api, seen } = fakeApi(() => ({
      _tag: "Opened",
      token: "x",
      redirect: "/en/monitoring",
    }));
    const result = await confirmLink(
      api,
      post("/en/monitoring/access", {}, { cookie: "" }),
      "access",
      "en",
    );
    expect(result.kind === "render" ? result.answer : null).toEqual({ _tag: "Invalid" });
    expect(seen).toEqual([]);
  });

  it("answers the legacy form the same for each valid form", async () => {
    const { api } = fakeApi(() => ({ _tag: "Accepted" }));
    const valid = await legacyPost(
      api,
      post(`/en/monitoring/${siteId}/legacy-access`, {
        email: "a@example.com",
        management_token: "iar_mon_x",
      }),
      "en",
      siteId,
    );
    expect(valid).toEqual({ kind: "render", state: "accepted" });
    const missing = await legacyPost(
      api,
      post(`/en/monitoring/${siteId}/legacy-access`, { email: "" }),
      "en",
      siteId,
    );
    expect(missing).toEqual({ kind: "render", state: "missing" });
  });

  it("uses a path token for recovery and maps link and legacy statuses", async () => {
    const { api, seen } = fakeApi(() => ({
      _tag: "Recovered",
      managementToken: "iar_mon_rotated_value",
    }));
    const result = await confirmLink(
      api,
      post("/en/monitoring/recovery/v1.k.p.t", {}, { cookie: "" }),
      "recovery",
      "en",
      "v1.k.p.t",
    );
    expect(seen[0]?.body).toEqual({ kind: "recovery", token: "v1.k.p.t", locale: "en" });
    expect(result).toEqual({
      kind: "render",
      answer: { _tag: "Recovered", managementToken: "iar_mon_rotated_value" },
      cookies: [`${LINK_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`],
    });
    expect(linkResultStatus({ _tag: "Invalid" })).toBe(404);
    expect(linkResultStatus("rate_limited")).toBe(429);
    expect(linkResultStatus({ _tag: "Verified" })).toBe(200);
    expect(legacyStateStatus("accepted")).toBe(202);
    expect(legacyStateStatus("invalid_email")).toBe(422);
    expect(legacyStateStatus("missing")).toBe(422);
  });
});

const projection: Projection = {
  state: "healthy",
  displayState: "healthy",
  statusDescriptor: {
    badge: "on_track",
    headingKey: "healthy",
    renderHeadingKey: "healthy",
    bodyKey: "healthy",
    primaryAction: null,
    action: null,
    actionLabelKey: null,
    icon: "ph-check-circle",
    tone: "positive",
  },
  operation: "completed",
  selectedResult: "on_track",
  selectedResultAt: 1_800_000_000_000,
  frequency: "every_day",
  selectedCheckCount: 1,
  lastCheckedAt: 1_800_000_000_000,
  nextCheckAt: 1_800_086_400_000,
  delivery: null,
  timeline: [],
  standardsUpdate: null,
};

const hostileDomain = `<img src=x onerror=alert(1)>${rtl}gnp.exe${bell}${"a".repeat(2000)}.example`;

const siteView = (
  overrides: Partial<Extract<MonitoringView, { readonly _tag: "Site" }>> = {},
): MonitoringView => ({
  _tag: "Site",
  capability: "manage",
  workspace: false,
  site: {
    id: siteId,
    domain: hostileDomain,
    status: "verified",
    schedule: "daily",
    maskedEmail: "o***@example.com",
  },
  sensitiveReady: false,
  projection,
  hasPolicy: true,
  selectedChecks: [
    {
      id: "1.1",
      name: `<script>alert(2)</script>${rtl}`,
      level: "pass",
      status: "pass",
      stage: "find",
    },
  ],
  history: [],
  instructions: null,
  startingPoints: null,
  baselineScan: null,
  result: null,
  outcomeImports: null,
  ...overrides,
});

const page = (
  view: MonitoringView,
  locale: "en" | "nl" = "en",
  tab: "overview" | "history" | "settings" = "overview",
): string =>
  renderToString(
    <MonitoringPage
      data={{ view, notice: null, posted: null, recoveryOpen: false, tab }}
      locale={locale}
    />,
  );

describe("the monitoring pages", () => {
  it("render site text as bounded, inert text", () => {
    for (const tab of ["overview", "history", "settings"] as const) {
      const html = page(siteView(), "en", tab);
      expect(html).not.toContain("<img src=x");
      expect(html).not.toContain("<script>alert(2)");
      expect(html).not.toContain(rtl);
      expect(html).not.toContain(bell);
      expect(html).not.toContain("a".repeat(400));
    }
  });

  it("show the recovery and no manage form after a lost ownership", () => {
    const lost = {
      ...projection,
      state: "ownership_lost",
      displayState: "ownership_lost",
    } satisfies Projection;
    const overview = page(siteView({ capability: "reverify", projection: lost }));
    expect(overview).toContain("monitoring-verification-recovery");
    expect(overview).toContain('value="select_reverification_method"');
    for (const tab of ["overview", "history", "settings"] as const) {
      const html = page(siteView({ capability: "reverify", projection: lost }), "en", tab);
      for (const action of [
        "pause",
        "update_schedule",
        "remove_monitoring",
        "request_email_change",
        "save_to_workspace",
      ]) {
        expect(html).not.toContain(`value="${action}"`);
      }
      expect(html).not.toContain('action="/en/monitoring/workspace"');
    }
  });

  it("explains alerts and names the site before the first baseline scan", () => {
    const domain = "monitoring.example.com";
    const view = siteView({
      hasPolicy: false,
      site: { id: siteId, domain, status: "verified", schedule: null, maskedEmail: null },
    });
    for (const [locale, recovery] of [
      ["en", "When it returns, we will send a recovery alert."],
      ["nl", "Zodra het weer terug is, sturen we een herstelmelding."],
    ] as const) {
      const html = page(view, locale);
      expect(html.includes(recovery)).toBe(true);
      const form = html
        .match(/<form\b[^>]*>[\s\S]*?<\/form>/g)
        ?.find((item) => item.includes('value="start_baseline_scan"'));
      expect(form?.replace(/<[^>]+>/g, "")).toContain(`Scan ${domain}`);
    }
  });

  it("identifies the site and explains each frequency before activation", () => {
    const domain = "monitoring.example.com";
    const view = siteView({
      site: { id: siteId, domain, status: "verified", schedule: null, maskedEmail: null },
      activationEstimates: { daily: Date.UTC(2026, 7, 28, 8), weekly: Date.UTC(2026, 8, 3, 8) },
      projection: { ...projection, state: "configure_alerts" },
    });
    for (const [locale, daily, weekly] of [
      ["en", "One scheduled check every day.", "One scheduled check every week."],
      ["nl", "Elke dag één geplande controle.", "Elke week één geplande controle."],
    ] as const) {
      const html = page(view, locale);
      expect(html).toContain(domain);
      const labels = html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? [];
      expect(labels.find((label) => label.includes('value="daily"'))).toContain(daily);
      expect(labels.find((label) => label.includes('value="weekly"'))).toContain(weekly);
      expect(labels.find((label) => label.includes('value="daily"'))).toContain(
        "2026-08-28T08:00:00",
      );
      expect(labels.find((label) => label.includes('value="weekly"'))).toContain(
        "2026-09-03T08:00:00",
      );
    }
  });

  it("give every form of the site page a real action and method", () => {
    const html = page(siteView({ sensitiveReady: true }), "nl", "settings");
    const forms = html.match(/<form[^>]*>/g) ?? [];
    expect(forms.length).toBeGreaterThan(3);
    for (const form of forms) {
      expect(form).toContain('method="post"');
      expect(form).toMatch(/action="\/nl\/monitoring/);
    }
  });

  it("shows where to publish each proof and when to report back without copying the note", () => {
    const domain = "monitoring.example.com";
    for (const [locale, method, prefix, reportBack] of [
      ["en", "dns", "Location", "Tell me when the record is live so I can return and check it."],
      [
        "nl",
        "file",
        "Locatie",
        "Laat me weten wanneer het bestand openbaar is, zodat ik kan terugkeren en het controleren.",
      ],
    ] as const) {
      const recordName = `_isagentready.${domain}`;
      const proofUrl = `https://${domain}/.well-known/isagentready-verification.txt`;
      const html = page(
        {
          _tag: "Setup",
          domain,
          instructions: { method, recordName, proofUrl, challenge: "example", expiresAt: null },
        },
        locale,
      );
      const visible = html.replace(/<[^>]+>/g, " ");
      expect(visible).toContain(`${prefix}: ${method === "dns" ? recordName : proofUrl}`);
      expect(visible).toContain(reportBack);
    }
  });

  it("show no copy key as text", () => {
    const views: ReadonlyArray<MonitoringView> = [
      { _tag: "Acquisition", sessionSiteId: null },
      { _tag: "PrivateAccessRequired", siteId },
      {
        _tag: "Setup",
        domain: "shop.example",
        instructions: {
          method: "dns",
          challenge: "isagentready-domain-verification=abc",
          proofUrl: null,
          recordName: "_isagentready.shop.example",
          expiresAt: 1_800_000_000_000,
        },
      },
      {
        _tag: "Workspace",
        sites: [
          {
            id: siteId,
            domain: "a.example",
            status: "active",
            latestResult: "on_track",
            latestResultAt: null,
            nextCheckAt: null,
          },
        ],
      },
      siteView(),
    ];
    for (const view of views) {
      for (const locale of ["en", "nl"] as const) {
        const visible = page(view, locale).replace(/<[^>]+>/g, " ");
        expect(visible).not.toMatch(/\b[a-z]+_[a-z_]{3,}\b(?!\.)/);
      }
    }
  });

  it("shows the same locked page for each site id", () => {
    const html = page({ _tag: "PrivateAccessRequired", siteId: `x"><script>alert(3)</script>` });
    expect(html).not.toContain("<script>alert(3)");
    expect(html).toContain("legacy-access");
  });

  it("disables the confirmation without a link token, as Phoenix does", () => {
    for (const kind of ["access", "email", "recovery"] as const) {
      const html = renderToString(
        <LinkConfirmation kind={kind} locale="en" action="/en/monitoring/access" ready={false} />,
      );
      const button = /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0] ?? "";
      expect(button, kind).toMatch(/\sdisabled=""/);
      expect(html, kind).toContain("<noscript>");
      expect(html, kind).toContain("JavaScript is required to confirm this access link.");
    }
  });

  it("enables the confirmation when the link cookie holds a token", () => {
    const html = renderToString(
      <LinkConfirmation kind="access" locale="nl" action="/nl/monitoring/access" ready />,
    );
    const button = /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0] ?? "";
    expect(button).not.toMatch(/\sdisabled/);
    expect(html).not.toContain("<noscript>");
  });

  it("shows the shield icon of the confirmation, hidden from assistive technology", () => {
    const html = renderToString(
      <LinkConfirmation kind="access" locale="en" action="/en/monitoring/access" ready={false} />,
    );
    expect(html).toMatch(
      /<div[^>]*aria-hidden="true"[^>]*><svg[^>]*><path d="M12 3 5 6v5c0 4.6 2.9 8 7 10 4.1-2 7-5.4 7-10V6l-7-3Z"/,
    );
  });

  it("render the link pages without a token in the HTML", () => {
    const html = renderToString(
      <LinkConfirmation kind="access" locale="en" action="/en/monitoring/access" ready={false} />,
    );
    expect(html).toContain('method="post"');
    expect(html).not.toContain("iar_access_");
    expect(renderToString(<InvalidLink locale="nl" />)).toContain("/nl/monitoring");
    const recovered = renderToString(
      <LinkResult
        answer={{ _tag: "Recovered", managementToken: "iar_mon_<b>x</b>" }}
        locale="en"
      />,
    );
    expect(recovered).toContain("iar_mon_&lt;b&gt;x&lt;/b&gt;");
  });

  it("renders dashboard overview, history, settings and setup progress parity", () => {
    const setupHtml = page({ _tag: "Setup", domain: "shop.example", instructions: null }, "en");
    expect(setupHtml).toContain("Completed: </span>Email confirmed");
    expect(setupHtml).not.toContain("Completed : ");

    const overviewHtml = page(
      siteView({
        site: {
          id: siteId,
          domain: "shop.example",
          status: "verified",
          schedule: "daily",
          maskedEmail: "o***@example.com",
        },
        selectedChecks: [],
        result: { scanId: "scan-123", kind: "current" },
      }),
      "en",
      "overview",
    );
    expect(overviewHtml).toContain("monitoring-completed-setup");
    expect(overviewHtml).toContain("Setup complete");
    expect(overviewHtml).toContain("monitoring-more-actions");
    expect(overviewHtml).toContain("/en/scan/shop.example/snapshots/scan-123");
    expect(overviewHtml).toContain("Review notifications");
    expect(overviewHtml).toContain('<p id="monitoring-selected-checks"');

    const standardsHtml = page(
      siteView({
        projection: {
          ...projection,
          state: "methodology_changed",
          displayState: "methodology_changed",
          standardsUpdate: {
            actionRequired: true,
            practices: [
              { name: "Markdown", status: "fail" },
              { name: "Discovery", status: "pass" },
            ],
          },
        },
      }),
      "en",
      "overview",
    );
    expect(standardsHtml).toContain("What changed");
    expect(standardsHtml).toContain("Needs attention");
    expect(standardsHtml).toContain("Covered");
    expect(standardsHtml).toContain("Review");

    const historyHtml = page(
      siteView({
        result: { scanId: "scan-123", kind: "current" },
        projection: {
          ...projection,
          timeline: [
            {
              titleKey: "selected_checks_became_worse",
              bodyKey: "selected_checks_below_starting_point",
              occurredAt: 1_800_000_000_000,
              action: "review_changes",
              delivery: "delivered",
            },
          ],
        },
      }),
      "en",
      "history",
    );
    expect(historyHtml).toContain("What this means");
    expect(historyHtml).toContain("Next step");
    expect(historyHtml).toContain("Review the changed result");

    const lostHistoryHtml = page(
      siteView({
        capability: "reverify",
        projection: {
          ...projection,
          state: "ownership_lost",
          displayState: "ownership_lost",
          timeline: [
            {
              titleKey: "monitoring_paused",
              bodyKey: "scheduled_checks_will_not_run",
              occurredAt: 1_800_000_000_000,
              action: "resume_monitoring",
              delivery: null,
            },
          ],
        },
      }),
      "en",
      "history",
    );
    expect(lostHistoryHtml).toContain('value="reverify_ownership"');
    expect(lostHistoryHtml).not.toContain('value="resume"');

    const settingsHtml = page(siteView(), "en", "settings");
    expect(settingsHtml).toContain("monitoring-advanced-settings");
    expect(settingsHtml).toContain("Connected services");
  });

  it("summarizes the selected checks, the more actions and the e-mail status as Phoenix does", () => {
    const html = page(siteView(), "en", "overview");
    // The selected checks card shows the stage line under the count, with a name for screen readers.
    const selected =
      /<details[^>]*id="monitoring-selected-checks"[\s\S]*?<\/summary>/.exec(html)?.[0] ?? "";
    expect(selected).toContain("rounded-[1.25rem]");
    expect(selected).toContain('<span class="sr-only">View selected checks</span>');
    expect(selected).toMatch(/Find[\s\S]*1\/1/);
    // More actions has the caret of the Phoenix expandable.
    const more = /<details id="monitoring-more-actions"[\s\S]*?<\/summary>/.exec(html)?.[0] ?? "";
    expect(more).toContain("ph-caret-down");
    // The e-mail status is a band with an envelope icon.
    const status =
      /<div id="monitoring-notification-status"[\s\S]*?<\/div><\/div><\/div>/.exec(html)?.[0] ?? "";
    expect(status).toContain("bg-base-200/35");
    expect(status).toContain("ph-envelope-simple");
  });

  it("shows the e-mail state of a history item as a pill with an envelope", () => {
    const html = page(
      siteView({
        projection: {
          ...projection,
          timeline: [
            {
              titleKey: "selected_checks_became_worse",
              bodyKey: "selected_checks_below_starting_point",
              occurredAt: 1_790_000_000_000,
              action: "review_changes",
              delivery: "delivered",
            },
          ],
        },
      }),
      "en",
      "history",
    );
    const pill = /<p data-delivery-status="delivered"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0] ?? "";
    expect(pill).toContain("rounded-full");
    expect(pill).toContain("ph-envelope-simple");
  });

  it("renders each monitoring time in UTC for the browser to add the local time, as Phoenix does", () => {
    // `LocalTime` keeps the UTC text in the first HTML; the page script adds the time zone of the visitor.
    const timeOf = (html: string, id: string): string =>
      new RegExp(`<time[^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? "";
    for (const locale of ["en", "nl"] as const) {
      const overview = page(siteView(), locale, "overview");
      for (const id of [
        "monitoring-latest-check",
        "monitoring-last-valid-result",
        "monitoring-next-check",
      ]) {
        const tag = timeOf(overview, id);
        expect(tag, `${locale} ${id}`).toContain('dateTime="');
        expect(tag, `${locale} ${id}`).toContain(`data-locale="${locale}"`);
        expect(tag, `${locale} ${id}`).toMatch(/data-utc-fallback="[^"]*2027[^"]* UTC"/);
      }
      expect(timeOf(overview, "monitoring-latest-check")).toContain(
        `data-prefix="${locale === "en" ? "Latest check" : "Laatste controle"}"`,
      );
      const history = page(
        siteView({
          projection: {
            ...projection,
            timeline: [
              {
                titleKey: "selected_checks_became_worse",
                bodyKey: "selected_checks_below_starting_point",
                occurredAt: 1_800_000_000_000,
                action: "review_changes",
                delivery: null,
              },
            ],
          },
        }),
        locale,
        "history",
      );
      expect(timeOf(history, "monitoring-change-0-time")).toContain("data-utc-fallback=");
      const workspace = page(
        {
          _tag: "Workspace",
          sites: [
            {
              id: siteId,
              domain: "a.example",
              status: "active",
              latestResult: "on_track",
              latestResultAt: 1_800_000_000_000,
              nextCheckAt: 1_800_086_400_000,
            },
          ],
        },
        locale,
      );
      expect(timeOf(workspace, `workspace-site-${siteId}-latest-result-at`)).toContain(
        "data-utc-fallback=",
      );
      expect(timeOf(workspace, `workspace-site-${siteId}-next-check-at`)).toContain(
        "data-utc-fallback=",
      );
    }
  });

  it("groups the settings in two disclosure cards, as the Phoenix dashboard does", () => {
    const html = page(siteView(), "en", "settings");
    const settings = /<details[^>]*id="monitoring-settings"[^>]*>/.exec(html)?.[0] ?? "";
    const advanced = /<details[^>]*id="monitoring-advanced-settings"[^>]*>/.exec(html)?.[0] ?? "";
    // The settings card is open, so the links to `#monitoring-recipient-recovery` land on a visible form.
    expect(settings).toMatch(/\sopen=""/);
    expect(advanced).not.toMatch(/\sopen/);
    expect(html).toContain("lg:grid-cols-2");
    expect(html).toMatch(/<summary[^>]*>Settings<span class="ph-caret-down/);
    expect(html).toMatch(/<summary[^>]*>Advanced<span class="ph-caret-down/);
    // The schedule uses the select of the design system, with its label and caret.
    expect(html).toMatch(/<select id="monitoring-schedule-select" name="schedule"[^>]*bg-base-200/);
    // The recipient label and the reasons box follow the Phoenix layout.
    expect(html).toMatch(/uppercase[^"]*">Important changes go to<\/p>/);
    expect(html).toMatch(
      /<details id="monitoring-email-reasons" class="[^"]*rounded-xl bg-base-200\/55/,
    );
    // The reasons box is a disclosure inside the open settings card. Its caret follows its own
    // open state (a named group), not the state of the card around it.
    const reasons =
      /<details id="monitoring-email-reasons"[\s\S]*?<\/summary>/.exec(html)?.[0] ?? "";
    expect(reasons).toContain("group/reasons");
    expect(reasons).toContain("group-open/reasons:rotate-180");
    expect(reasons).not.toMatch(/\sgroup-open:rotate-180/);
  });

  it("ignores malformed percent-encoding in the link cookie without throwing", () => {
    const request = new Request(`${origin}/en/monitoring/access`, {
      headers: { cookie: `${LINK_COOKIE}=access.%ZZ` },
    });
    expect(linkToken(request, "access")).toBeNull();
  });

  it("preserves ?new=1 on workspace add-site forms and recovery links", () => {
    const html = page({ _tag: "WorkspaceNewSite" }, "en");
    expect(html).toContain('action="/en/monitoring?new=1"');
    expect(html).toContain('href="/en/monitoring?new=1&amp;recovery=1"');
    const recoveryHtml = renderToString(
      <MonitoringPage
        locale="en"
        data={{
          view: { _tag: "WorkspaceNewSite" },
          notice: null,
          posted: null,
          recoveryOpen: true,
          tab: "overview",
        }}
      />,
    );
    expect(recoveryHtml).toContain('action="/en/monitoring?new=1"');
    expect(recoveryHtml).toContain('href="/en/monitoring?new=1"');
  });

  it("keeps heading hierarchy valid inside ownership recovery proof steps", () => {
    const html = page(
      siteView({
        capability: "reverify",
        projection: { ...projection, state: "ownership_lost", displayState: "ownership_lost" },
        instructions: {
          method: "dns",
          challenge: "iar_verify=abc123",
          recordName: "_isagentready.shop.example",
          proofUrl: null,
          expiresAt: 1_800_086_400_000,
        },
      }),
      "en",
      "overview",
    );
    expect(html).toContain('<h4 id="dns-instructions-heading"');
    expect(html).not.toContain('<h2 id="dns-instructions-heading"');
  });

  it("accepts numeric and string query flags for recovery and new-site monitoring routes", () => {
    expect(validateMonitoringSearch({ recovery: 1 })).toEqual({ recovery: "1" });
    expect(validateMonitoringSearch({ new: 1 })).toEqual({ new: "1" });
    expect(validateMonitoringSearch({ new: 1, recovery: "1" })).toEqual({
      new: "1",
      recovery: "1",
    });
    expect(validateMonitoringSearch({ recovery: 0, new: "false" })).toEqual({});
  });

  it("selects dashboard title for configured site routes and setup title otherwise", () => {
    expect(siteTitleKeyOf({ view: siteView() })).toBe("dashboard_title");
    expect(siteTitleKeyOf({ view: siteView({ hasPolicy: false }) })).toBe("monitoring_setup_title");
    expect(siteTitleKeyOf({ view: { _tag: "PrivateAccessRequired", siteId } })).toBe(
      "monitoring_setup_title",
    );
  });

  it("aligns workspace sign-in controls, workspace card buttons, and top bar with notice padding", () => {
    const acquisition = page({ _tag: "Acquisition", sessionSiteId: null }, "en");
    expect(acquisition).not.toContain("sm:mt-7");
    expect(acquisition).toMatch(/<label[^>]*for="workspace-email"/);

    const workspace = page(
      {
        _tag: "Workspace",
        sites: [
          {
            id: siteId,
            domain: "a.example",
            status: "active",
            latestResult: "on_track",
            latestResultAt: 1_800_000_000_000,
            nextCheckAt: 1_800_086_400_000,
          },
        ],
      },
      "en",
    );
    const card = /<article[^>]*>[\s\S]*?<\/article>/.exec(workspace)?.[0] ?? "";
    expect(card).toContain("flex-col");
    expect(card).toContain("mt-auto");

    const withNotice = renderToString(
      <MonitoringPage
        locale="en"
        data={{
          view: siteView({ workspace: true }),
          notice: { kind: "alert", key: "proof_invalid" },
          posted: null,
          recoveryOpen: false,
          tab: "overview",
        }}
      />,
    );
    expect(withNotice).toMatch(
      /<div class="content-product px-4[^"]*">\s*<p id="monitoring-notice"/,
    );
    expect(withNotice).toContain("text-error-strong");
    // Combined workspace back link and sign-out bar appears once, not in two separate chrome containers.
    const barMatches = withNotice.match(/monitoring-sign-out/g) ?? [];
    expect(barMatches).toHaveLength(1);
    expect(withNotice).toMatch(/Back to workspace[\s\S]*monitoring-sign-out/);
  });

  it("provides copy feedback metadata and disclosure styling on setup proof steps", () => {
    const setupHtml = page(
      {
        _tag: "Setup",
        domain: "shop.example",
        instructions: {
          method: "dns",
          challenge: "isagentready-domain-verification=abc",
          proofUrl: null,
          recordName: "_isagentready.shop.example",
          expiresAt: 1_800_000_000_000,
        },
      },
      "en",
    );
    expect(setupHtml).toContain("data-copy-feedback");
    expect(setupHtml).toContain("data-copy-status");
    expect(setupHtml).toContain("data-copy-success");
    expect(setupHtml).toContain("data-copy-failure");
    const helpDetails =
      /<details id="site-verification-help"[\s\S]*?<\/summary>/.exec(setupHtml)?.[0] ?? "";
    expect(helpDetails).toContain("list-none");
    expect(helpDetails).toContain("focus-visible:outline-2");
    expect(setupHtml).not.toContain("text-base-content/50");
    expect(setupHtml).not.toContain("text-base-content/55");
    expect(setupHtml).not.toContain("text-base-content/60");
  });

  it("does not duplicate first-scan card while a baseline scan is running and collapses extra scans", () => {
    const runningHtml = page(
      siteView({
        hasPolicy: false,
        site: {
          id: siteId,
          domain: "shop.example",
          status: "verified",
          schedule: null,
          maskedEmail: null,
        },
        startingPoints: [],
        baselineScan: { scanId: "scan-running", state: "running" },
      }),
      "en",
    );
    expect(runningHtml).toContain("loading-spinner");
    expect(runningHtml).not.toContain("Run one scan first");

    const twoPoints = [
      {
        scanId: "scan-1",
        completedAt: 1_800_000_000_000,
        score: 82,
        grade: "B",
        stale: false,
        checks: [
          {
            id: "1.1",
            name: "robots.txt",
            category: "Discovery",
            minimumStatus: "pass" as const,
            selected: true,
            eligible: true,
          },
        ],
      },
      {
        scanId: "scan-2",
        completedAt: 1_799_000_000_000,
        score: 70,
        grade: "C",
        stale: false,
        checks: [
          {
            id: "1.1",
            name: "robots.txt",
            category: "Discovery",
            minimumStatus: "pass" as const,
            selected: true,
            eligible: true,
          },
        ],
      },
    ];
    const multiHtml = page(
      siteView({
        hasPolicy: false,
        site: {
          id: siteId,
          domain: "shop.example",
          status: "verified",
          schedule: null,
          maskedEmail: null,
        },
        startingPoints: twoPoints,
        baselineScan: null,
      }),
      "en",
    );
    expect(multiHtml).toContain('id="other-starting-scans"');
    expect(multiHtml).toContain("lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]");

    const scheduleHtml = page(
      siteView({
        site: {
          id: siteId,
          domain: "shop.example",
          status: "verified",
          schedule: null,
          maskedEmail: null,
        },
        projection: { ...projection, state: "configure_alerts" },
      }),
      "en",
    );
    expect(scheduleHtml).toContain("has-[:checked]:border-primary");
    expect(scheduleHtml).toContain("radio-primary");
    expect(scheduleHtml).toContain("lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]");
  });

  it("avoids viewport overflow on link pages and adds navigation and copy actions on link results", () => {
    const confirmHtml = renderToString(
      <LinkConfirmation kind="access" locale="en" action="/en/monitoring/access" ready />,
    );
    expect(confirmHtml).not.toContain("min-h-screen");
    expect(confirmHtml).toContain("min-h-[calc(100svh-6rem)]");
    expect(confirmHtml).not.toContain("text-base-content/60");

    const verifiedHtml = renderToString(<LinkResult answer={{ _tag: "Verified" }} locale="en" />);
    expect(verifiedHtml).toContain('href="/en/monitoring"');

    const limitedHtml = renderToString(<LinkResult answer="rate_limited" locale="nl" />);
    expect(limitedHtml).toContain('href="/nl/monitoring"');

    const recoveredHtml = renderToString(
      <LinkResult
        answer={{ _tag: "Recovered", managementToken: "iar_mon_token_123" }}
        locale="en"
      />,
    );
    expect(recoveredHtml).toContain("<code>iar_mon_token_123</code>");
    expect(recoveredHtml).toContain("data-copy-text=");
  });

  it("shows a temporary outage message instead of a save error when monitoring cannot load", () => {
    const enHtml = renderToString(
      <MonitoringPage
        locale="en"
        data={{ view: null, notice: null, posted: null, recoveryOpen: false, tab: "overview" }}
      />,
    );
    expect(enHtml).toContain("Monitoring is temporarily unavailable");
    expect(enHtml).toContain("We could not load monitoring right now.");
    expect(enHtml).not.toContain("This could not be saved");
    expect(enHtml).not.toContain("Monitoring access required");

    const nlHtml = renderToString(
      <MonitoringPage
        locale="nl"
        data={{ view: null, notice: null, posted: null, recoveryOpen: false, tab: "overview" }}
      />,
    );
    expect(nlHtml).toContain("Monitoring is tijdelijk niet beschikbaar");
    expect(nlHtml).toContain("We kunnen monitoring nu niet laden.");
    expect(nlHtml).not.toContain("Dit kon niet worden opgeslagen");

    const siteHtml = renderToString(
      <MonitoringPage
        locale="en"
        retryHref="/en/monitoring/site-123"
        data={{ view: null, notice: null, posted: null, recoveryOpen: false, tab: "overview" }}
      />,
    );
    expect(siteHtml).toContain('href="/en/monitoring/site-123"');
  });
});
