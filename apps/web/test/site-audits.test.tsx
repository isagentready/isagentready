/**
 * The site audit pages in the web app: the private headers and the owner
 * cookie of the pipeline, the brand redirect, the webhook forward, the
 * cookies of the access grants, the post check, and the rendering of
 * hostile values from an audited site.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { createRef } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  CheckoutUnavailable,
  NoticeFlash,
  orderRequest,
  progressKey,
} from "../src/pages/site-audit.tsx";
import { CheckoutCard, PlanCard } from "../src/pages/site-audit-acquisition.tsx";
import { OrderCard } from "../src/pages/site-audit-order.tsx";
import { ReportSection } from "../src/pages/site-audit-report.tsx";
import { internalApi } from "../src/server/internal-api.ts";
import * as routes from "../src/server/site-audit-routes.ts";
import {
  ACCESS_COOKIE,
  accessGrants,
  isSameSitePost,
  OWNER_COOKIE,
  parseCookies,
  tokenFor,
  withGrant,
} from "../src/server/site-audit-cookies.ts";
import type { OrderView } from "../src/server/site-audits.ts";
import { handleRequest, type PipelineDependencies, type RouteInfo } from "../src/shell/pipeline.ts";

const pageMethods = new Set(["GET", "HEAD"]);

const setup = () => {
  const pages: Array<Request> = [];
  const api: Array<{ readonly path: string; readonly body: string }> = [];
  const routes: Readonly<Record<string, RouteInfo>> = {
    "/en/audits": { kind: "locale", methods: pageMethods },
    "/nl/audits": { kind: "locale", methods: pageMethods },
    "/en/audits/checkout": { kind: "locale", methods: new Set(["POST"]) },
    "/en/audits/0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10": { kind: "locale", methods: pageMethods },
    "/en/audits/0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10/export/html": {
      kind: "locale",
      methods: pageMethods,
    },
  };
  const dependencies: PipelineDependencies = {
    env: {},
    start: async (request) => {
      pages.push(request);
      return new Response("<html><body>page</body></html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
    api: async (request) => {
      api.push({ path: new URL(request.url).pathname, body: await request.text() });
      return Response.json({ received: true });
    },
    internal: { fetch: async () => new Response(null, { status: 404 }) },
    route: (pathname) => routes[pathname] ?? { kind: "none", methods: new Set() },
  };
  return { pages, api, dependencies };
};

const owner = "o".repeat(43);
const orderId = "0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10";

describe("the audit pipeline", () => {
  it("makes every audit response private and gives a new browser one owner token", async () => {
    const { pages, dependencies } = setup();
    const response = await handleRequest(
      new Request("https://isagentready.com/en/audits"),
      dependencies,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(
      /^__Host-iar_audit_owner=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
    // The page of the same request sees the new token, and the HTML never holds it.
    const token = cookie.split(";")[0]?.split("=")[1] ?? "";
    expect(parseCookies(pages[0]?.headers.get("cookie") ?? null).get(OWNER_COOKIE)).toBe(token);
    expect(await response.text()).not.toContain(token);

    const again = await handleRequest(
      new Request("https://isagentready.com/en/audits", {
        headers: { cookie: `${OWNER_COOKIE}=${owner}` },
      }),
      dependencies,
    );
    expect(again.headers.get("set-cookie")).toBeNull();
  });

  it("sends the WebMCP brand to the IsAgentReady acquisition page before a payment", async () => {
    const { pages, dependencies } = setup();
    const landing = await handleRequest(
      new Request("https://webmcpaudit.com/nl/audits"),
      dependencies,
    );
    const checkout = await handleRequest(
      new Request("https://webmcpaudit.com/en/audits/checkout", { method: "POST" }),
      dependencies,
    );
    expect([landing.status, landing.headers.get("location")]).toEqual([
      302,
      "https://isagentready.com/nl/audits",
    ]);
    expect(checkout.headers.get("location")).toBe("https://isagentready.com/en/audits");
    // An access link opens on both brands, so its notice goes along. Another query does not.
    const queries = [
      ["?notice=access_limited", "?notice=access_limited"],
      ["?notice=bogus&token=secret", ""],
    ] as const;
    for (const [query, kept] of queries) {
      const noticed = await handleRequest(
        new Request(`https://webmcpaudit.com/nl/audits${query}`),
        dependencies,
      );
      expect(noticed.headers.get("location")).toBe(`https://isagentready.com/nl/audits${kept}`);
    }
    expect(pages).toEqual([]);
    const order = await handleRequest(
      new Request(`https://webmcpaudit.com/en/audits/${orderId}`),
      dependencies,
    );
    expect(order.status).toBe(200);
  });

  it("forwards the raw body of the Stripe webhook to the API Worker", async () => {
    const { api, dependencies } = setup();
    const body = '{ "id": "evt_1",  "type": "unknown" }';
    const response = await handleRequest(
      new Request("https://isagentready.com/billing/site-audits/webhook", { method: "POST", body }),
      dependencies,
    );
    expect(response.status).toBe(200);
    expect(api).toEqual([{ path: "/billing/site-audits/webhook", body }]);
  });

  it("gives an export a policy without scripts and requests", async () => {
    const { dependencies } = setup();
    const response = await handleRequest(
      new Request(`https://isagentready.com/en/audits/${orderId}/export/html`),
      dependencies,
    );
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
    );
  });
});

describe("the private cookies", () => {
  const grant = (id: string) => `${id}~${"t".repeat(40)}`;

  it("keeps at most four valid grants and prefers the grant of the order", () => {
    const ids = ["1", "2", "3", "4", "5"].map((n) => `0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d1${n}`);
    const cookies = parseCookies(
      `${ACCESS_COOKIE}=${[...ids.map(grant), "bad~x", "x~y~z"].join("!")}; ${OWNER_COOKIE}=${owner}`,
    );
    expect(accessGrants(cookies).length).toBe(4);
    expect(tokenFor(cookies, ids[0] ?? "")).toBe("t".repeat(40));
    expect(tokenFor(cookies, orderId)).toBe(owner);
    const added = withGrant(accessGrants(cookies), orderId, "n".repeat(40));
    expect(added.map(([id]) => id)).toEqual([orderId, ...ids.slice(0, 3)]);
  });

  it("refuses a post from another site", () => {
    const post = (headers: Record<string, string>) =>
      isSameSitePost(
        new Request("https://isagentready.com/en/audits/checkout", { method: "POST", headers }),
      );
    expect(post({ origin: "https://isagentready.com", "sec-fetch-site": "same-origin" })).toBe(
      true,
    );
    expect(post({ origin: "https://evil.example", "sec-fetch-site": "cross-site" })).toBe(false);
    expect(post({ "sec-fetch-site": "same-site" })).toBe(false);
    expect(post({ origin: "https://evil.example" })).toBe(false);
  });

  // A page with `Referrer-Policy: no-referrer` (the monitoring pages) makes
  // Chrome send `Origin: null` on its own form posts. `Sec-Fetch-Site` then
  // tells a post of this site from a sandboxed frame of another site.
  it("accepts a same-origin post with an opaque origin, and only that one", () => {
    const post = (headers: Record<string, string>) =>
      isSameSitePost(
        new Request("https://isagentready.com/en/monitoring/x", { method: "POST", headers }),
      );
    expect(post({ origin: "null", "sec-fetch-site": "same-origin" })).toBe(true);
    expect(post({ origin: "null", "sec-fetch-site": "cross-site" })).toBe(false);
    expect(post({ origin: "null", "sec-fetch-site": "same-site" })).toBe(false);
    expect(post({ origin: "null" })).toBe(false);
  });
});

const hostile = '<img src=x onerror="alert(1)">';

const view: OrderView = {
  id: orderId,
  url: `https://example.com/${hostile}`,
  state: "completed",
  orderStatus: "paid",
  maxPages: 100,
  progress: null,
  queuePlace: null,
  canResume: false,
  canStartNew: false,
  retryAvailable: false,
  retryExhausted: false,
  recheckUntil: Date.UTC(2026, 11, 16, 10, 30),
  incomplete: false,
  comparison: { comparable: true, coverageChanged: true, resolved: 1, new: 0, regressed: 2 },
  live: false,
  report: {
    overallScore: 72.4,
    scanned: 1,
    unavailable: 0,
    limit: 100,
    truncated: true,
    methodologyVersion: "2026-10-30",
    coreFindings: [
      {
        id: "3.2",
        title: "Headings",
        recommendation: "Fix the headings",
        why: null,
        codeExample: "<h1>Title</h1>",
        references: [
          { title: "Script", url: "javascript:alert(1)" },
          { title: "Guide", url: "https://example.org/guide" },
        ],
        affected: [{ url: `https://example.com/${hostile}`, detail: `=HYPERLINK("x") ${hostile}` }],
        affectedTotal: 120,
      },
    ],
    optionalFindings: [],
    pages: [
      { url: `https://example.com/${hostile}`, status: "failed", score: null, error: hostile },
    ],
    pagesTotal: 1,
  },
};

describe("the readiness column of the audit report", () => {
  afterEach(() => {
    overwriteGetLocale(() => "en");
  });

  it.each(["en", "nl"] as const)(
    "uses the same word on a phone as on a wide screen in %s",
    (locale) => {
      overwriteGetLocale(() => locale);
      const html = renderToString(
        <ReportSection view={view} report={view.report!} base={`/${locale}/audits/${orderId}`} />,
      );
      // Each column heading with a short phone label and a long label for a wider screen.
      const labels = [
        ...html.matchAll(
          /<th[^>]*><span class="md:hidden">([^<]*)<\/span><span class="max-md:hidden">([^<]*)<\/span><\/th>/gu,
        ),
      ];
      const readiness = labels.find((match) => (match[2] ?? "").endsWith("0-100"));
      const phone = readiness?.[1] ?? "";
      const wide = readiness?.[2] ?? "";
      expect(phone).toBe(locale === "nl" ? "Gereedheid" : "Readiness");
      expect(wide.startsWith(`${phone} `)).toBe(true);
    },
  );
});

describe("the acquisition page", () => {
  it("shows a calm neutral notice instead of a loud yellow alert when checkout is off", () => {
    const html = renderToString(<CheckoutUnavailable locale="en" />);
    expect(html).toContain("Checkout is currently unavailable");
    expect(html).toContain("The free homepage scan is still available. No payment has been taken.");
    expect(html).not.toContain("bg-card-gold");
    expect(html).not.toContain("bg-score-low-tint");
    expect(html).toContain('href="/en/"');
  });
});

describe("the order page", () => {
  afterEach(() => {
    overwriteGetLocale(() => "en");
  });

  it("renders values of the audited site as text and links only http references", () => {
    const base = `/en/audits/${orderId}`;
    const html = renderToString(
      <>
        <OrderCard view={view} base={base} locale="en" statusRef={createRef()} />
        {view.report !== null && <ReportSection view={view} report={view.report} base={base} />}
      </>,
    );
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://example.org/guide"');
    expect(html).toContain("Evidence on 120 URLs");
    expect(html).toContain("1 resolved, 0 new and 2 regressed findings");
    expect(html).toContain("Available until 2026-12-16 10:30 UTC");
    expect(html).toContain(`action="${base}/recheck"`);
    expect(html).toContain(`href="${base}/export/json"`);
    expect(html).toContain(`href="${base}/export/pdf"`);
    expect(html).toContain('role="status"');
    // The card titles use sentence case, not the capitals of `text-card-title`.
    expect(html).not.toContain("text-card-title");
  });

  it("writes the card titles of the audit order page in sentence case", () => {
    const plan = { id: "standard", maxPages: 100, amountCents: 3900, currency: "eur" };
    const html = renderToString(
      <>
        <PlanCard plan={plan} selected disabled={false} onSelect={() => undefined} />
        <CheckoutCard
          locale="en"
          plans={[plan]}
          defaultPlan="standard"
          disabled={false}
          onSelectPlan={() => undefined}
        />
        <CheckoutCard
          locale="en"
          plans={[]}
          defaultPlan="standard"
          disabled
          onSelectPlan={() => undefined}
        />
      </>,
    );
    const headings = [...html.matchAll(/<h[23] class="([^"]*)"/g)].map((match) => match[1]);
    expect(headings).toHaveLength(2);
    for (const heading of headings) {
      expect(heading).not.toMatch(/text-display|text-card-title|uppercase/);
    }
  });

  it("shows the retry for a failed run and the contact link when the attempts are spent", () => {
    const failed: OrderView = { ...view, state: "failed", report: null, retryAvailable: true };
    const base = `/en/audits/${orderId}`;
    const retry = renderToString(
      <OrderCard view={failed} base={base} locale="en" statusRef={createRef()} />,
    );
    expect(retry).toContain(`action="${base}/retry"`);
    const spent = renderToString(
      <OrderCard
        view={{ ...failed, retryAvailable: false, retryExhausted: true }}
        base={base}
        locale="en"
        statusRef={createRef()}
      />,
    );
    expect(spent).not.toContain(`${base}/retry`);
    expect(spent).toContain('href="/en/contact"');
  });

  it("shows the place of a queued audit in the audit queue", () => {
    const queued: OrderView = { ...view, state: "queued", report: null, live: true, queuePlace: 2 };
    const html = renderToString(
      <OrderCard view={queued} base="/en/audits/x" locale="en" statusRef={createRef()} />,
    );
    expect(html).toContain("Your audit is queued");
    expect(html).toContain(
      "Place 2 in the audit queue. One audit runs at a time and takes up to one hour.",
    );
    expect(progressKey(queued)).toBe("queued:2");
  });

  it("shows the progress of a running audit", () => {
    const running: OrderView = {
      ...view,
      state: "running",
      report: null,
      live: true,
      progress: { checked: 0, unavailable: 1 },
    };
    const html = renderToString(
      <OrderCard view={running} base="/en/audits/x" locale="en" statusRef={createRef()} />,
    );
    const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("0 of 100 pages checked");
    expect(text).toContain("1 unavailable");
    expect(text).toContain("limit 100");
    expect(html).toContain("Checking your website");
  });

  it("renders audit notices inline with alert role instead of a fixed toast behind the header", () => {
    const html = renderToString(<NoticeFlash page="order" notice="checkout_unavailable" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("This checkout is no longer available.");
    expect(html).not.toContain("toast-top");
    expect(html).toContain("border-score-low");
  });

  it.each([
    [
      "en",
      "checkout_limited",
      "Checkout limit reached",
      "Too many checkout attempts in a short time. No payment was started. Try again later.",
    ],
    [
      "nl",
      "checkout_limited",
      "Limiet voor afrekenen bereikt",
      "Te vaak geprobeerd af te rekenen in korte tijd. Er is geen betaling gestart. Probeer het later opnieuw.",
    ],
    [
      "en",
      "access_limited",
      "Private link not opened",
      "The limit for opening private links is reached. Open your link again later.",
    ],
    [
      "nl",
      "access_limited",
      "Privélink niet geopend",
      "De limiet voor het openen van privélinks is bereikt. Open je link later opnieuw.",
    ],
  ] as const)(
    "tells a limited visitor to come back later (%s, %s)",
    (locale, value, title, text) => {
      overwriteGetLocale(() => locale);
      const html = renderToString(<NoticeFlash page="acquisition" notice={value} />);
      expect(html).toContain('role="alert"');
      expect(html).toContain(title);
      expect(html).toContain(text);
      // A second try at once gets the same refusal, so the notice has no link to the form.
      expect(html).not.toContain("#audit-checkout");
    },
  );

  it("links a failed checkout to the form", () => {
    expect(renderToString(<NoticeFlash page="acquisition" notice="checkout_failed" />)).toContain(
      "#audit-checkout",
    );
  });

  // The router keeps the raw query value of a notice, so each value can reach the component.
  it.each([undefined, "bogus", "toString", ["checkout_limited"], { a: 1 }])(
    "shows nothing for the unknown notice %j",
    (notice) => {
      expect(renderToString(<NoticeFlash page="acquisition" notice={notice} />)).toBe("");
      expect(renderToString(<NoticeFlash page="order" notice={notice} />)).toBe("");
    },
  );

  it.each([
    ["order", "checkout_failed"],
    ["order", "checkout_limited"],
    ["order", "access_limited"],
    ["acquisition", "checkout_unavailable"],
    ["acquisition", "run_refused"],
  ] as const)("shows nothing on the %s page for a notice of the other page, %s", (page, notice) => {
    expect(renderToString(<NoticeFlash page={page} notice={notice} />)).toBe("");
  });

  it("uses h2 headings for top-level order and report cards and shows the action links as buttons", () => {
    const base = `/en/audits/${orderId}`;
    const orderHtml = renderToString(
      <OrderCard
        view={{ ...view, canStartNew: true }}
        base={base}
        locale="en"
        statusRef={createRef()}
      />,
    );
    expect(orderHtml).toMatch(/<h2[^>]*>Your private audit<\/h2>/);
    expect(orderHtml).not.toMatch(/<h3[^>]*>Your private audit<\/h3>/);
    const accessLink = /<a[^>]*href="[^"]*\/access-link"[^>]*>/.exec(orderHtml)?.[0] ?? "";
    expect(accessLink).toContain("bg-ink");
    const newCheckoutLink = /<a[^>]*href="\/en\/audits"[^>]*>/.exec(orderHtml)?.[0] ?? "";
    expect(newCheckoutLink).toContain("rounded-full");

    const reportHtml = renderToString(
      <ReportSection view={view} report={view.report!} base={base} />,
    );
    expect(reportHtml).toMatch(/<h2[^>]*>Recheck comparison<\/h2>/);
    expect(reportHtml).toMatch(/<h2[^>]*>Verify your fixes<\/h2>/);
  });

  it("omits empty reference lists on findings and empty priority fixes heading on incomplete reports", () => {
    const base = `/en/audits/${orderId}`;
    const noValidRefs: OrderView = {
      ...view,
      report: {
        ...view.report!,
        coreFindings: [
          {
            ...view.report!.coreFindings[0]!,
            references: [{ title: "Bad", url: "javascript:alert(1)" }],
          },
        ],
      },
    };
    const findingHtml = renderToString(
      <ReportSection view={noValidRefs} report={noValidRefs.report!} base={base} />,
    );
    // The list of the fixes and the list of the affected URLs.
    expect(findingHtml.match(/<ul\b/g)?.length).toBe(2);

    const incompleteEmpty: OrderView = {
      ...view,
      incomplete: true,
      report: {
        ...view.report!,
        coreFindings: [],
      },
    };
    const incompleteHtml = renderToString(
      <ReportSection view={incompleteEmpty} report={incompleteEmpty.report!} base={base} />,
    );
    expect(incompleteHtml).not.toContain("Priority fixes");
  });
});

type Script = (path: string, request: Request) => Response;

/** A fake API Worker: answers with the script and records each request. */
const fakeApi = (script: Script) => {
  const calls: Array<{
    readonly path: string;
    readonly token: string | null;
    readonly body: string;
  }> = [];
  return {
    calls,
    api: {
      fetch: async (request: Request): Promise<Response> => {
        const path = new URL(request.url).pathname;
        calls.push({
          path,
          token: request.headers.get("x-site-audit-token"),
          body: await request.clone().text(),
        });
        return script(path, request);
      },
    },
  };
};

const site = "https://isagentready.com";
const ownerCookie = `${OWNER_COOKIE}=${owner}`;

const formPost = (path: string, body: string, headers: Record<string, string> = {}): Request =>
  new Request(`${site}${path}`, {
    method: "POST",
    headers: {
      cookie: ownerCookie,
      origin: site,
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body,
  });

describe("the audit server routes", () => {
  const form = "audit%5Burl%5D=https%3A%2F%2Fexample.com%2F&audit%5Bplan%5D=standard";

  it("sends a checkout to Stripe and a refused one back with a notice", async () => {
    const ok = fakeApi(() =>
      Response.json({ checkoutUrl: "https://checkout.stripe.com/c/pay/cs_1" }),
    );
    const started = await routes.checkout(ok.api, formPost("/en/audits/checkout", form), "en");
    expect([started.status, started.headers.get("location")]).toEqual([
      302,
      "https://checkout.stripe.com/c/pay/cs_1",
    ]);
    expect(ok.calls[0]?.token).toBe(owner);
    expect(ok.calls[0]?.body).toContain('"url":"https://example.com/"');

    const refused = fakeApi(() => Response.json({ error: "checkout_failed" }, { status: 422 }));
    const back = await routes.checkout(refused.api, formPost("/nl/audits/checkout", form), "nl");
    expect(back.headers.get("location")).toBe("/nl/audits?notice=checkout_failed");
    const limited = fakeApi(() => Response.json({ error: "rate_limited" }, { status: 429 }));
    for (const locale of ["en", "nl"]) {
      const path = `/${locale}/audits/checkout`;
      const later = await routes.checkout(limited.api, formPost(path, form), locale);
      expect([later.status, later.headers.get("location")]).toEqual([
        303,
        `/${locale}/audits?notice=checkout_limited`,
      ]);
    }

    const crossSite = await routes.checkout(
      ok.api,
      formPost("/en/audits/checkout", form, { origin: "https://evil.example" }),
      "en",
    );
    expect(crossSite.status).toBe(403);
    const large = await routes.checkout(
      ok.api,
      formPost("/en/audits/checkout", form, { "content-length": "9000" }),
      "en",
    );
    expect(large.headers.get("location")).toBe("/en/audits?notice=checkout_failed");
    const noOwner = await routes.checkout(
      ok.api,
      formPost("/en/audits/checkout", form, { cookie: "" }),
      "en",
    );
    expect(noOwner.headers.get("location")).toBe("/en/audits?notice=checkout_failed");
    expect(ok.calls.length).toBe(1);
  });

  it("redirects a run action to the order, to the checkout, or with a notice", async () => {
    const path = `/en/audits/${orderId}`;
    const started = fakeApi(() => Response.json({ started: true }));
    const recheck = await routes.orderPost(
      started.api,
      formPost(`${path}/recheck`, ""),
      "en",
      orderId,
      "recheck",
    );
    expect(recheck.headers.get("location")).toBe(path);
    const resume = fakeApi(() =>
      Response.json({ checkoutUrl: "https://checkout.stripe.com/c/pay/cs_2" }),
    );
    const resumed = await routes.orderPost(
      resume.api,
      formPost(`${path}/resume`, ""),
      "en",
      orderId,
      "resume",
    );
    expect(resumed.headers.get("location")).toBe("https://checkout.stripe.com/c/pay/cs_2");
    const conflict = fakeApi(() => Response.json({ error: "recheck_used" }, { status: 409 }));
    const used = await routes.orderPost(
      conflict.api,
      formPost(`${path}/recheck`, ""),
      "en",
      orderId,
      "recheck",
    );
    expect(used.headers.get("location")).toBe(`${path}?notice=run_refused`);
    const gone = await routes.orderPost(
      conflict.api,
      formPost(`${path}/resume`, ""),
      "en",
      orderId,
      "resume",
    );
    expect(gone.headers.get("location")).toBe(`${path}?notice=checkout_unavailable`);
    // The order page answers 404, so Back does not ask to send the form again.
    const missing = fakeApi(() => Response.json({ error: "not_found" }, { status: 404 }));
    for (const action of ["recheck", "retry", "resume"] as const) {
      const post = formPost(`${path}/${action}`, "");
      const notFound = await routes.orderPost(missing.api, post, "en", orderId, action);
      expect([notFound.status, notFound.headers.get("location")]).toEqual([303, path]);
    }
  });

  it("opens an order from a valid access link and refuses another", async () => {
    const grant = "g".repeat(60);
    const valid = fakeApi(() => Response.json({ orderId, grant }));
    const token = "a".repeat(60);
    const opened = await routes.access(
      valid.api,
      new Request(`${site}/en/audits/access?token=${token}`),
      "en",
    );
    expect([opened.status, opened.headers.get("location")]).toEqual([302, `/en/audits/${orderId}`]);
    expect(opened.headers.get("set-cookie")).toBe(
      `${ACCESS_COOKIE}=${orderId}~${grant}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
    // The redirect and the cookie never hold the spent link token.
    expect(opened.headers.get("location")).not.toContain(token);
    expect(opened.headers.get("set-cookie")).not.toContain(token);
    const invalid = fakeApi(() => Response.json({ error: "not_found" }, { status: 404 }));
    const refusedLink = await routes.access(
      invalid.api,
      new Request(`${site}/en/audits/access?token=x`),
      "en",
    );
    expect([refusedLink.status, await refusedLink.text()]).toEqual([404, "Report not found"]);
    const empty = await routes.access(valid.api, new Request(`${site}/en/audits/access`), "en");
    expect(empty.status).toBe(404);
    const limited = fakeApi(() => Response.json({ error: "rate_limited" }, { status: 429 }));
    const later = await routes.access(
      limited.api,
      new Request(`${site}/nl/audits/access?token=${token}`),
      "nl",
    );
    // The URL of the notice page does not hold the token.
    expect([later.status, later.headers.get("location")]).toEqual([
      303,
      "/nl/audits?notice=access_limited",
    ]);
    expect(later.headers.get("set-cookie")).toBeNull();
  });

  it("serves the access link as a private text file", async () => {
    const link = fakeApi(() => Response.json({ token: "sa1.k.payload.mac" }));
    const request = new Request(`${site}/nl/audits/${orderId}/access-link`, {
      headers: { cookie: ownerCookie },
    });
    const file = await routes.accessLink(link.api, request, "nl", orderId);
    expect(file.headers.get("content-disposition")).toBe(
      'attachment; filename="site-audit-access.txt"',
    );
    expect(await file.text()).toContain(
      "https://isagentready.com/nl/audits/access?token=sa1.k.payload.mac",
    );
    const missing = fakeApi(() => Response.json({ error: "not_found" }, { status: 404 }));
    expect((await routes.accessLink(missing.api, request, "nl", orderId)).status).toBe(404);
  });

  it("passes an export through and maps the failures to the Phoenix texts", async () => {
    const request = new Request(`${site}/en/audits/${orderId}/export/md`, {
      headers: { cookie: ownerCookie },
    });
    const file = fakeApi(
      () =>
        new Response("# Report", {
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": `attachment; filename="site-audit-${orderId}.md"`,
            "x-internal": "drop",
          },
        }),
    );
    const served = await routes.exportFile(file.api, request, orderId, "md");
    expect([served.status, await served.text(), served.headers.get("x-internal")]).toEqual([
      200,
      "# Report",
      null,
    ]);
    const pdf = fakeApi(() => Response.json({ error: "pdf_unavailable" }, { status: 503 }));
    expect(await (await routes.exportFile(pdf.api, request, orderId, "pdf")).text()).toContain(
      "PDF export is currently unavailable",
    );
    // A full render gate: the visitor gets the same text and the wait time of the API.
    const busy = fakeApi(() =>
      Response.json({ error: "pdf_busy" }, { status: 503, headers: { "retry-after": "42" } }),
    );
    const waited = await routes.exportFile(busy.api, request, orderId, "pdf");
    expect([waited.status, waited.headers.get("retry-after")]).toEqual([503, "42"]);
    const printed = fakeApi(
      () =>
        new Response(new TextEncoder().encode("%PDF-1.7"), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": `attachment; filename="site-audit-${orderId}.pdf"`,
          },
        }),
    );
    const pdfFile = await routes.exportFile(printed.api, request, orderId, "pdf");
    expect([pdfFile.headers.get("content-type"), await pdfFile.text()]).toEqual([
      "application/pdf",
      "%PDF-1.7",
    ]);
    const stranger = new Request(`${site}/en/audits/${orderId}/export/md`);
    expect(await (await routes.exportFile(file.api, stranger, orderId, "md")).text()).toBe(
      "Report not found",
    );
  });

  it("reads the loader input and the progress key", () => {
    expect(orderRequest({ id: orderId })).toEqual({ id: orderId, reports: true });
    expect(orderRequest({ id: 1, reports: false })).toEqual({ id: "", reports: false });
    expect(
      progressKey({ ...view, state: "running", progress: { checked: 2, unavailable: 1 } }),
    ).toBe("running:2:1");
    expect(progressKey(view)).toBe("completed:");
  });
});

describe("review findings of the audit pages", () => {
  it("gives a private server function answer the private headers of the audit pages", async () => {
    const dependencies: PipelineDependencies = {
      env: {},
      start: async (request) =>
        new Response("{}", {
          headers: new URL(request.url).pathname.endsWith("/private")
            ? { "x-iar-private": "1", "content-type": "application/json" }
            : { "content-type": "application/json" },
        }),
      api: async () => new Response(null, { status: 404 }),
      internal: { fetch: async () => new Response(null, { status: 404 }) },
      route: () => ({ kind: "none", methods: new Set() }),
    };
    const order = await handleRequest(new Request(`${site}/_serverFn/private`), dependencies);
    expect(order.headers.get("cache-control")).toBe("private, no-store");
    expect(order.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(order.headers.get("x-iar-private")).toBeNull();
    const other = await handleRequest(new Request(`${site}/_serverFn/public`), dependencies);
    expect(other.headers.get("cache-control")).toBe("max-age=0, private, must-revalidate");
  });

  it("redirects only to a hosted Stripe checkout", async () => {
    const form = "audit%5Burl%5D=https%3A%2F%2Fexample.com%2F&audit%5Bplan%5D=standard";
    const evil = fakeApi(() => Response.json({ checkoutUrl: "https://evil.example/pay" }));
    const checkout = await routes.checkout(evil.api, formPost("/en/audits/checkout", form), "en");
    expect(checkout.headers.get("location")).toBe("/en/audits?notice=checkout_failed");
    const path = `/en/audits/${orderId}`;
    const resume = await routes.orderPost(
      evil.api,
      formPost(`${path}/resume`, ""),
      "en",
      orderId,
      "resume",
    );
    expect(resume.headers.get("location")).toBe(path);
    const stray = fakeApi(() =>
      Response.json({ checkoutUrl: "https://checkout.stripe.com/c/pay/x" }),
    );
    const recheck = await routes.orderPost(
      stray.api,
      formPost(`${path}/recheck`, ""),
      "en",
      orderId,
      "recheck",
    );
    expect(recheck.headers.get("location")).toBe(path);
  });

  it("stops reading a form body without a length at 8 192 bytes", async () => {
    const ok = fakeApi(() =>
      Response.json({ checkoutUrl: "https://checkout.stripe.com/c/pay/cs_1" }),
    );
    const request = formPost("/en/audits/checkout", `audit%5Burl%5D=${"a".repeat(9_000)}`);
    expect(request.headers.get("content-length")).toBeNull();
    const answer = await routes.checkout(ok.api, request, "en");
    expect(answer.headers.get("location")).toBe("/en/audits?notice=checkout_failed");
    expect(ok.calls).toEqual([]);
  });
});

describe("the internal binding", () => {
  it("adds the shared secret to each request, and an empty value without one", async () => {
    const seen: Array<string | null> = [];
    const api = {
      fetch: async (request: Request) => {
        seen.push(request.headers.get("x-internal-secret"));
        return new Response(null);
      },
    };
    await internalApi({ API: api, INTERNAL_API_SECRET: "lane-secret" }).fetch(
      new Request("https://api.internal/internal/web/site-audits/offer"),
    );
    await internalApi({ API: api }).fetch(new Request("https://api.internal/internal/tools/x"));
    expect(seen).toEqual(["lane-secret", ""]);
  });
});
