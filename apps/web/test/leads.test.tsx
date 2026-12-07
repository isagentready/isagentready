/**
 * Unit tests for lead verification and unsubscribe routes:
 * - Same-site checks for browser POST forms and RFC 8058 exemption for one-click POST
 * - Internal API contract mapping, status codes, and no-store headers
 * - Legacy GET /unsubscribe/:token redirect without side effects
 * - Localized (en/nl) confirmation and outcome views, and token-free document heads
 */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { leadHead, UnsubscribeLeadPage, VerifyLeadPage } from "../src/pages/leads/page.tsx";
import {
  postedUnsubscribeOutcome,
  postedVerifyOutcome,
  type UnsubscribeOutcome,
  type VerifyOutcome,
} from "../src/pages/leads/route-data.ts";
import {
  oneClickUnsubscribe,
  redirectLegacyUnsubscribe,
  submitUnsubscribe,
  submitVerify,
} from "../src/server/leads.ts";
import type { ApiFetcher } from "../src/server/internal-api.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { isLeadPath, leadCsp, leadHeaders } from "../src/shell/leads-private.ts";
import { linkRendererForPath } from "../src/shell/page-layout.tsx";
import { renderRouterLink } from "../src/shell/router-link.tsx";

const origin = "https://isagentready.com";
const sampleToken = "v1.lane-lead.eyJwIjoidiJ9.sig_0123456789abcdef";

interface RecordedCall {
  readonly path: string;
  readonly search: string;
  readonly method: string;
  readonly body: unknown;
  readonly clientIp: string | null;
}

const fakeApi = (
  reply: (
    path: string,
    body: unknown,
  ) => {
    readonly status: number;
    readonly body: unknown;
    readonly headers?: Readonly<Record<string, string>>;
  },
) => {
  const calls: Array<RecordedCall> = [];
  const api: ApiFetcher = {
    fetch: async (request) => {
      const url = new URL(request.url);
      const body: unknown = await request.json();
      calls.push({
        path: url.pathname,
        search: url.search,
        method: request.method,
        body,
        clientIp: request.headers.get("cf-connecting-ip"),
      });
      const answer = reply(url.pathname, body);
      return new Response(
        typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body),
        {
          status: answer.status,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            ...answer.headers,
          },
        },
      );
    },
  };
  return { api, calls };
};

const post = (path: string, headers: Record<string, string> = {}, body = ""): Request =>
  new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      "cf-connecting-ip": "198.51.100.42",
      ...headers,
    },
    body,
  });

describe("lead private path rules", () => {
  it("matches localized and unlocalized verify and unsubscribe paths only", () => {
    expect(isLeadPath(`/en/verify/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/nl/verify/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/en/unsubscribe/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/nl/unsubscribe/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/unsubscribe/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/verify/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/EN/verify/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/de/unsubscribe/${sampleToken}`)).toBe(true);
    expect(isLeadPath(`/en//verify/${sampleToken}`)).toBe(true);
    expect(isLeadPath("/en/verifyx/token")).toBe(false);
    expect(isLeadPath("/en/about")).toBe(false);
  });

  it("uses native links on lead pages so leaving resets strict CSP", () => {
    expect(linkRendererForPath(`/en/verify/${sampleToken}`)).not.toBe(renderRouterLink);
    expect(linkRendererForPath(`/nl/unsubscribe/${sampleToken}`)).not.toBe(renderRouterLink);
    expect(linkRendererForPath("/en/about")).toBe(renderRouterLink);
    expect(linkRendererForPath("/nl/rankings")).toBe(renderRouterLink);
  });

  it("sets strict no-store, no-referrer, noindex headers and a no-connect CSP", () => {
    expect(Object.fromEntries(leadHeaders)).toEqual({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    });
    const csp = leadCsp("nonce123");
    expect(csp).toContain("script-src 'self' 'nonce-nonce123'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("img-src 'self' data:;");
    expect(csp).not.toContain("posthog");
  });
});

describe("submitVerify", () => {
  it("rejects cross-site and sandboxed-origin POST requests before calling the API", async () => {
    const { api, calls } = fakeApi(() => ({ status: 200, body: { status: "verified" } }));
    const crossSite = await submitVerify(
      api,
      post(`/en/verify/${sampleToken}`, {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      }),
      sampleToken,
    );
    expect(crossSite.kind).toBe("response");
    if (crossSite.kind === "response") {
      expect(crossSite.response.status).toBe(403);
      expect(crossSite.response.headers.get("cache-control")).toBe("no-store");
      expect(crossSite.response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(crossSite.response.headers.get("x-robots-tag")).toBe("noindex");
    }

    // A sandboxed frame has an opaque origin, so the browser marks its post cross-site.
    // `Origin: null` with `same-origin` is the post of this page under `no-referrer`.
    const nullOrigin = await submitVerify(
      api,
      post(`/en/verify/${sampleToken}`, { origin: "null", "sec-fetch-site": "cross-site" }),
      sampleToken,
    );
    expect(nullOrigin.kind === "response" ? nullOrigin.response.status : 0).toBe(403);
    expect(calls).toEqual([]);
  });

  it.each([
    [200, { status: "verified" }, "verified", 200],
    [200, { status: "verified_legacy" }, "verified_legacy", 200],
    [400, { status: "expired" }, "expired", 400],
    [400, { status: "invalid" }, "invalid", 400],
    [503, { status: "enqueue_failed" }, "enqueue_failed", 503],
    [503, { status: "unavailable" }, "unavailable", 503],
  ] as const)(
    "maps API %i %o to outcome %s with HTTP status %i",
    async (apiStatus, apiBody, expectedOutcome, expectedStatus) => {
      const { api, calls } = fakeApi(() => ({ status: apiStatus, body: apiBody }));
      const result = await submitVerify(api, post(`/en/verify/${sampleToken}`), sampleToken);
      expect(result).toEqual({
        kind: "render",
        outcome: expectedOutcome,
        status: expectedStatus,
        retryAfter: null,
      });
      expect(calls).toEqual([
        {
          path: "/internal/web/leads/verify",
          search: "",
          method: "POST",
          body: { token: sampleToken },
          clientIp: "198.51.100.42",
        },
      ]);
    },
  );

  it("maps 429 rate limits and preserves numeric Retry-After", async () => {
    const { api } = fakeApi(() => ({
      status: 429,
      body: { error: "rate_limited" },
      headers: { "retry-after": "120" },
    }));
    const result = await submitVerify(api, post(`/en/verify/${sampleToken}`), sampleToken);
    expect(result).toEqual({
      kind: "render",
      outcome: "rate_limited",
      status: 429,
      retryAfter: "120",
    });
  });

  it("maps malformed JSON and network errors to unavailable 503", async () => {
    const { api: badJsonApi } = fakeApi(() => ({ status: 200, body: "not-json" }));
    expect(await submitVerify(badJsonApi, post(`/en/verify/${sampleToken}`), sampleToken)).toEqual({
      kind: "render",
      outcome: "unavailable",
      status: 503,
      retryAfter: null,
    });

    const failingApi: ApiFetcher = {
      fetch: () => Promise.reject(new Error("upstream down")),
    };
    expect(await submitVerify(failingApi, post(`/en/verify/${sampleToken}`), sampleToken)).toEqual({
      kind: "render",
      outcome: "unavailable",
      status: 503,
      retryAfter: null,
    });
  });
});

describe("submitUnsubscribe", () => {
  it("rejects cross-site POST requests before calling the API", async () => {
    const { api, calls } = fakeApi(() => ({ status: 200, body: { status: "unsubscribed" } }));
    const result = await submitUnsubscribe(
      api,
      post(`/en/unsubscribe/${sampleToken}`, {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      }),
      sampleToken,
    );
    expect(result.kind === "response" ? result.response.status : 0).toBe(403);
    expect(calls).toEqual([]);
  });

  it.each([
    [200, { status: "unsubscribed" }, "unsubscribed", 200],
    [400, { status: "invalid" }, "invalid", 400],
    [503, { status: "unavailable" }, "unavailable", 503],
    [500, "boom", "unavailable", 503],
  ] as const)(
    "maps API %i to outcome %s with HTTP status %i",
    async (apiStatus, apiBody, expectedOutcome, expectedStatus) => {
      const { api, calls } = fakeApi(() => ({ status: apiStatus, body: apiBody }));
      const result = await submitUnsubscribe(
        api,
        post(`/nl/unsubscribe/${sampleToken}`),
        sampleToken,
      );
      expect(result).toEqual({
        kind: "render",
        outcome: expectedOutcome,
        status: expectedStatus,
      });
      expect(calls).toEqual([
        {
          path: "/internal/web/leads/unsubscribe",
          search: "",
          method: "POST",
          body: { token: sampleToken },
          clientIp: "198.51.100.42",
        },
      ]);
    },
  );
});

describe("oneClickUnsubscribe (RFC 8058)", () => {
  it("accepts cross-site POST without CSRF and returns plain text with no-store", async () => {
    const { api, calls } = fakeApi(() => ({ status: 200, body: { status: "unsubscribed" } }));
    const request = new Request(`${origin}/unsubscribe/${sampleToken}`, {
      method: "POST",
      headers: {
        origin: "https://mail.provider.example",
        "sec-fetch-site": "cross-site",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "List-Unsubscribe=One-Click",
    });
    const response = await oneClickUnsubscribe(api, request, sampleToken);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(await response.text()).toBe("You have been unsubscribed.");
    expect(calls[0]?.path).toBe("/internal/web/leads/unsubscribe");
    expect(calls[0]?.search).toBe("");
    expect(calls[0]?.body).toEqual({ token: sampleToken });
  });

  it("answers 400 plain text for an invalid token and 503 when the API is unavailable", async () => {
    const { api: invalidApi } = fakeApi(() => ({ status: 400, body: { status: "invalid" } }));
    const invalid = await oneClickUnsubscribe(
      invalidApi,
      new Request(`${origin}/unsubscribe/bad`, { method: "POST" }),
      "bad",
    );
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("cache-control")).toBe("no-store");
    expect(invalid.headers.get("x-robots-tag")).toBe("noindex");
    expect(await invalid.text()).toBe("Invalid unsubscribe link.");

    const { api: downApi } = fakeApi(() => ({ status: 503, body: { status: "unavailable" } }));
    const down = await oneClickUnsubscribe(
      downApi,
      new Request(`${origin}/unsubscribe/${sampleToken}`, { method: "POST" }),
      sampleToken,
    );
    expect(down.status).toBe(503);
    expect(down.headers.get("cache-control")).toBe("no-store");
    expect(await down.text()).toBe("Something went wrong on our end. Please try again later.");
  });
});

describe("redirectLegacyUnsubscribe", () => {
  it("redirects GET /unsubscribe/:token with 301 and sensitive headers", () => {
    const response = redirectLegacyUnsubscribe(sampleToken);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`/en/unsubscribe/${sampleToken}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("rejects empty or unsafe tokens with 404 and no-store", () => {
    for (const bad of ["", "abc\r\nX-Injected: 1", "abc\\def", "abc\u0000def"]) {
      const response = redirectLegacyUnsubscribe(bad);
      expect(response.status).toBe(404);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
});

describe("route-data server context guards", () => {
  it("reads known outcomes and ignores absent or unknown values", () => {
    expect(postedVerifyOutcome({})).toBeNull();
    expect(postedVerifyOutcome({ serverContext: { leadVerifyOutcome: "verified" } })).toBe(
      "verified",
    );
    expect(postedVerifyOutcome({ serverContext: { leadVerifyOutcome: "unknown" } })).toBeNull();
    expect(postedUnsubscribeOutcome({})).toBeNull();
    expect(
      postedUnsubscribeOutcome({ serverContext: { leadUnsubscribeOutcome: "unsubscribed" } }),
    ).toBe("unsubscribed");
    expect(
      postedUnsubscribeOutcome({ serverContext: { leadUnsubscribeOutcome: "verified" } }),
    ).toBeNull();
  });
});

describe("lead page views and head", () => {
  it("keeps the token out of canonical and hrefLang head links", () => {
    const head = leadHead("verify")({
      match: {
        context: { locale: "nl", shell: defaultShellConfig },
        pathname: `/nl/verify/${sampleToken}`,
      },
    });
    const serialized = JSON.stringify(head);
    expect(serialized).not.toContain(sampleToken);
    expect(serialized).toContain("noindex, nofollow");
    expect(serialized).toContain("Verifieer je e-mail");
  });

  it("renders verify confirmation form in en and nl without mutating copy", () => {
    const enHtml = renderToString(
      <VerifyLeadPage locale="en" token={sampleToken} outcome={null} />,
    );
    expect(enHtml).toContain(`action="/en/verify/${sampleToken}"`);
    expect(enHtml).toContain('method="post"');
    expect(enHtml).toContain("Confirm your email address");
    expect(enHtml).toContain("Verify email");
    expect(enHtml).toContain("Nothing changes until you confirm.");
    expect(enHtml).not.toContain("opacity-60");
    expect(enHtml).toContain("text-base-content/65");

    const nlHtml = renderToString(
      <VerifyLeadPage locale="nl" token={sampleToken} outcome={null} />,
    );
    expect(nlHtml).toContain(`action="/nl/verify/${sampleToken}"`);
    expect(nlHtml).toContain("Bevestig je e-mailadres");
    expect(nlHtml).toContain("E-mail verifiëren");
    expect(nlHtml).toContain("Er verandert niets totdat je bevestigt.");
  });

  it("renders every verify outcome in en and nl without leaking the token", () => {
    const expectedEn: Readonly<Record<VerifyOutcome, string>> = {
      verified: "Email verified successfully!",
      verified_legacy: "Email verified. Please submit a new report request to continue.",
      expired: "Verification link expired. Please request a new one.",
      invalid: "Invalid verification link.",
      enqueue_failed: "Email verified, but the report could not be queued. Please try again.",
      unavailable: "Something went wrong on our end. Please try again later.",
      rate_limited:
        "You&#x27;ve submitted too many requests. Please wait a few minutes and try again.",
    };
    const expectedNl: Readonly<Record<VerifyOutcome, string>> = {
      verified: "E-mail succesvol geverifieerd!",
      verified_legacy: "E-mail geverifieerd. Dien een nieuwe rapportaanvraag in om door te gaan.",
      expired: "Verificatielink verlopen. Vraag een nieuwe aan.",
      invalid: "Ongeldige verificatielink.",
      enqueue_failed:
        "E-mail geverifieerd, maar het rapport kon niet in de wachtrij worden gezet. Probeer het opnieuw.",
      unavailable: "Er ging iets mis aan onze kant. Probeer het later opnieuw.",
      rate_limited:
        "Je hebt te veel verzoeken ingediend. Wacht een paar minuten en probeer het opnieuw.",
    };
    const allVerifyOutcomes: ReadonlyArray<VerifyOutcome> = [
      "verified",
      "verified_legacy",
      "expired",
      "invalid",
      "enqueue_failed",
      "unavailable",
      "rate_limited",
    ];
    for (const outcome of allVerifyOutcomes) {
      const enHtml = renderToString(
        <VerifyLeadPage locale="en" token={sampleToken} outcome={outcome} />,
      );
      expect(enHtml, `en:${outcome}`).toContain(expectedEn[outcome]);
      expect(enHtml, `no 404 scan link en:${outcome}`).not.toContain('href="/en/scan"');
      if (outcome === "expired" || outcome === "verified_legacy") {
        expect(enHtml, `scan cta en:${outcome}`).toContain('href="/en/"');
        expect(enHtml, `scan cta label en:${outcome}`).toContain("Scan a website");
      }
      if (outcome !== "enqueue_failed" && outcome !== "unavailable") {
        expect(enHtml, `no token leak en:${outcome}`).not.toContain(sampleToken);
      }
      const nlHtml = renderToString(
        <VerifyLeadPage locale="nl" token={sampleToken} outcome={outcome} />,
      );
      expect(nlHtml, `nl:${outcome}`).toContain(expectedNl[outcome]);
      expect(nlHtml, `no 404 scan link nl:${outcome}`).not.toContain('href="/nl/scan"');
      if (outcome === "expired" || outcome === "verified_legacy") {
        expect(nlHtml, `scan cta nl:${outcome}`).toContain('href="/nl/"');
        expect(nlHtml, `scan cta label nl:${outcome}`).toContain("Scan een website");
      }
    }
  });

  it("renders unsubscribe confirmation and outcomes in en and nl", () => {
    const enForm = renderToString(
      <UnsubscribeLeadPage locale="en" token={sampleToken} outcome={null} />,
    );
    expect(enForm).toContain(`action="/en/unsubscribe/${sampleToken}"`);
    expect(enForm).toContain("Unsubscribe from IsAgentReady emails");
    expect(enForm).toContain("Nothing changes until you confirm.");

    const nlForm = renderToString(
      <UnsubscribeLeadPage locale="nl" token={sampleToken} outcome={null} />,
    );
    expect(nlForm).toContain(`action="/nl/unsubscribe/${sampleToken}"`);
    expect(nlForm).toContain("Afmelden voor e-mails van IsAgentReady");
    expect(nlForm).toContain("Er verandert niets totdat je bevestigt.");

    const outcomes: ReadonlyArray<readonly [UnsubscribeOutcome, string, string]> = [
      ["unsubscribed", "You have been unsubscribed.", "Je bent uitgeschreven."],
      ["invalid", "Invalid unsubscribe link.", "Ongeldige afmeldlink."],
      [
        "unavailable",
        "Something went wrong on our end. Please try again later.",
        "Er ging iets mis aan onze kant. Probeer het later opnieuw.",
      ],
    ];
    for (const [outcome, enCopy, nlCopy] of outcomes) {
      const enHtml = renderToString(
        <UnsubscribeLeadPage locale="en" token={sampleToken} outcome={outcome} />,
      );
      expect(enHtml).toContain(enCopy);
      if (outcome !== "unavailable") {
        expect(enHtml).not.toContain(sampleToken);
      }
      const nlHtml = renderToString(
        <UnsubscribeLeadPage locale="nl" token={sampleToken} outcome={outcome} />,
      );
      expect(nlHtml).toContain(nlCopy);
    }
  });
});
