/**
 * Lead email verification and unsubscribe routes end-to-end in local workerd and Docker:
 * - GET /:locale/verify/:token renders the confirmation form without mutating state
 * - POST /:locale/verify/:token enforces same-site checks, verifies the lead, and starts
 *   the report workflow (delivering the report-ready email with List-Unsubscribe headers)
 * - GET and POST /:locale/unsubscribe/:token confirm and persist unsubscription in en and nl
 * - GET /unsubscribe/:token redirects 301 to /en/unsubscribe/:token without side effects
 * - POST /unsubscribe/:token handles RFC 8058 cross-site one-click unsubscribe with plain text
 * - Invalid and expired tokens return localized 400 responses with Cache-Control: no-store
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import { parseDigestKeys } from "../../packages/db/src/AccessDigests.ts";
import { LeadLinks } from "../../packages/leads/src/Links.ts";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import Stack from "../../alchemy.run.ts";
import { LEAD_TEST_SECRETS } from "./lane.ts";
import { type FakeMonitoring, startFakeMonitoring } from "./support/fakeMonitoring.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";
import { postScan, waitForResult } from "./support/scanClient.ts";

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const lifetime = Scope.makeUnsafe();

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

const send = (
  url: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly contentType?: string;
    readonly json?: unknown;
  } = {},
): Effect.Effect<Answer> =>
  Effect.gen(function* () {
    const base =
      options.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url);
    const withHeaders = HttpClientRequest.setHeaders(base, options.headers ?? {});
    const request =
      options.json !== undefined
        ? HttpClientRequest.bodyJsonUnsafe(withHeaders, options.json)
        : options.body !== undefined
          ? HttpClientRequest.bodyText(
              withHeaders,
              options.body,
              options.contentType ?? "application/x-www-form-urlencoded",
            )
          : withHeaders;
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    return {
      status: response.status,
      headers: response.headers,
      text: yield* response.text,
    };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(lifetime));
    const fake = yield* startFakeMonitoring.pipe(Scope.provide(lifetime));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    const created = yield* postScan(apiUrl, "http://ready.fixture.test/");
    expect([200, 202]).toContain(created.status);
    const result = yield* waitForResult(apiUrl, "ready.fixture.test");
    expect(result.body["status"]).toBe("completed");
    const scanId = typeof result.body["id"] === "string" ? result.body["id"] : "";
    expect(scanId).not.toBe("");
    return { apiUrl, websiteUrl, fake, scanId };
  }),
  { timeout: 900_000 },
);

afterAll(Effect.andThen(destroy(Stack), Scope.close(lifetime, Exit.void)), { timeout: 300_000 });

const mailTo = (fake: FakeMonitoring, address: string, after: number) =>
  Effect.suspend(() => {
    const found = Arr.findLast(Arr.drop(fake.emails, after), (email) =>
      Arr.contains(email.to, address),
    );
    return Effect.fromOption(found);
  }).pipe(Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 180 }), Effect.orDie);

const verifyTokenOf = (text: string, locale: "en" | "nl"): string =>
  new RegExp(`/${locale}/verify/([^\\s"<]+)`).exec(text)?.[1] ?? "";

const unsubscribeTokenOf = (header: string | undefined): string =>
  /\/unsubscribe\/([^>\s]+)/.exec(header ?? "")?.[1] ?? "";

const requestIdFromVerifyToken = (token: string): string => Str.split(token, ".")[4] ?? "";

const requestState = (apiUrl: string, requestId: string) =>
  Effect.gen(function* () {
    const answer = yield* send(`${apiUrl}/internal/test/report-requests/${requestId}`, {
      headers: yield* internalHeaders,
    });
    expect(answer.status).toBe(200);
    return yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Struct({ status: Schema.String })),
    )(answer.text).pipe(Effect.orDie);
  });

const requestReport = (
  apiUrl: string,
  scanId: string,
  email: string,
  locale: "en" | "nl",
  ip: string,
) =>
  Effect.gen(function* () {
    const answer = yield* send(`${apiUrl}/internal/web/report-requests`, {
      method: "POST",
      headers: { ...(yield* internalHeaders), "cf-connecting-ip": ip },
      json: {
        scan_id: scanId,
        domain: "ready.fixture.test",
        email,
        company_name: "",
        locale,
        site: "isagentready",
      },
    });
    expect(answer.status).toBe(200);
    const parsed = yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Struct({ status: Schema.String })),
    )(answer.text).pipe(Effect.orDie);
    expect(parsed.status).toBe("verification_sent");
  });

const sameSiteHeaders = (websiteUrl: string, ip: string): Readonly<Record<string, string>> => ({
  origin: new URL(websiteUrl).origin,
  "sec-fetch-site": "same-origin",
  "cf-connecting-ip": ip,
});

const issueExpiredVerifyToken = Effect.gen(function* () {
  const keys = yield* Effect.fromResult(parseDigestKeys(LEAD_TEST_SECRETS["LEAD_LINK_KEYS"] ?? ""));
  const legacy = Redacted.make(LEAD_TEST_SECRETS["SECRET_KEY_BASE"] ?? "");
  const now = yield* Clock.currentTimeMillis;
  return yield* Effect.gen(function* () {
    yield* TestClock.setTime(now - 2 * 86_400_000);
    return yield* (yield* LeadLinks).issue({
      purpose: "verify",
      leadId: "f295849a-846b-42ca-ac2f-f577ce0c4434",
      requestId: "164cd761-4abd-4c79-8ebc-28fa03d9b003",
    });
  }).pipe(Effect.provide(Layer.merge(TestClock.layer(), LeadLinks.layer(keys, legacy))));
}).pipe(Effect.orDie);

test(
  "GET confirms without side effects, POST verifies and starts the report, and unsubscribe works in en",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl, fake, scanId } = yield* context;
    const email = "lead-en@example.org";
    const ip = "198.51.100.11";
    const beforeVerifyMail = fake.emails.length;
    yield* requestReport(apiUrl, scanId, email, "en", ip);

    const verifyMail = yield* mailTo(fake, email, beforeVerifyMail);
    const verifyToken = verifyTokenOf(verifyMail.text, "en");
    expect(verifyToken).toMatch(/^l1\./);
    const requestId = requestIdFromVerifyToken(verifyToken);

    const getForm = yield* send(`${websiteUrl}/en/verify/${verifyToken}`);
    expect(getForm.status).toBe(200);
    expect(getForm.headers["cache-control"]).toBe("no-store");
    expect(getForm.headers["referrer-policy"]).toBe("no-referrer");
    expect(getForm.headers["x-robots-tag"]).toBe("noindex");
    expect(getForm.headers["content-security-policy"]).toContain("connect-src 'none'");
    expect(getForm.text).not.toContain('name="posthog-token"');
    expect(getForm.text).toContain(`action="/en/verify/${verifyToken}"`);
    expect(getForm.text).toContain("Confirm your email address");
    expect(getForm.text).toContain("Nothing changes until you confirm.");
    expect((yield* requestState(apiUrl, requestId)).status).toBe("pending");

    const crossSite = yield* send(`${websiteUrl}/en/verify/${verifyToken}`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
        "cf-connecting-ip": ip,
      },
    });
    expect(crossSite.status).toBe(403);
    expect(crossSite.headers["cache-control"]).toBe("no-store");
    expect((yield* requestState(apiUrl, requestId)).status).toBe("pending");

    const beforeReadyMail = fake.emails.length;
    const posted = yield* send(`${websiteUrl}/en/verify/${verifyToken}`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(posted.status).toBe(200);
    expect(posted.headers["cache-control"]).toBe("no-store");
    expect(posted.headers["referrer-policy"]).toBe("no-referrer");
    expect(posted.headers["x-robots-tag"]).toBe("noindex");
    expect(posted.text).toContain("Email verified successfully!");

    const readyMail = yield* mailTo(fake, email, beforeReadyMail);
    expect(readyMail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const unsubToken = unsubscribeTokenOf(readyMail.headers["List-Unsubscribe"]);
    expect(unsubToken).toMatch(/^l1\./);
    expect((yield* requestState(apiUrl, requestId)).status).toBe("completed");

    const legacyRedirect = yield* send(`${websiteUrl}/unsubscribe/${unsubToken}`);
    expect(legacyRedirect.status).toBe(301);
    expect(legacyRedirect.headers["location"]).toBe(`/en/unsubscribe/${unsubToken}`);
    expect(legacyRedirect.headers["cache-control"]).toBe("no-store");
    expect(legacyRedirect.headers["referrer-policy"]).toBe("no-referrer");
    expect(legacyRedirect.headers["x-robots-tag"]).toBe("noindex");

    const unsubForm = yield* send(`${websiteUrl}/en/unsubscribe/${unsubToken}`);
    expect(unsubForm.status).toBe(200);
    expect(unsubForm.headers["cache-control"]).toBe("no-store");
    expect(unsubForm.text).toContain(`action="/en/unsubscribe/${unsubToken}"`);
    expect(unsubForm.text).toContain("Unsubscribe from IsAgentReady emails");
    expect(unsubForm.text).toContain("Nothing changes until you confirm.");

    const crossSiteUnsub = yield* send(`${websiteUrl}/en/unsubscribe/${unsubToken}`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(crossSiteUnsub.status).toBe(403);

    const unsubDone = yield* send(`${websiteUrl}/en/unsubscribe/${unsubToken}`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(unsubDone.status).toBe(200);
    expect(unsubDone.headers["cache-control"]).toBe("no-store");
    expect(unsubDone.text).toContain("You have been unsubscribed.");
  }),
  { timeout: 600_000 },
);

test(
  "nl verify/unsubscribe pages, RFC 8058 one-click POST, and invalid/expired tokens",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl, fake, scanId } = yield* context;
    const email = "lead-nl@example.org";
    const ip = "198.51.100.12";
    const beforeVerifyMail = fake.emails.length;
    yield* requestReport(apiUrl, scanId, email, "nl", ip);

    const verifyMail = yield* mailTo(fake, email, beforeVerifyMail);
    const verifyToken = verifyTokenOf(verifyMail.text, "nl");
    expect(verifyToken).toMatch(/^l1\./);

    const nlForm = yield* send(`${websiteUrl}/nl/verify/${verifyToken}`);
    expect(nlForm.status).toBe(200);
    expect(nlForm.headers["cache-control"]).toBe("no-store");
    expect(nlForm.text).toContain("Bevestig je e-mailadres");
    expect(nlForm.text).toContain("Er verandert niets totdat je bevestigt.");

    const beforeReadyMail = fake.emails.length;
    const nlVerified = yield* send(`${websiteUrl}/nl/verify/${verifyToken}`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(nlVerified.status).toBe(200);
    expect(nlVerified.headers["cache-control"]).toBe("no-store");
    expect(nlVerified.text).toContain("E-mail succesvol geverifieerd!");

    const readyMail = yield* mailTo(fake, email, beforeReadyMail);
    const unsubToken = unsubscribeTokenOf(readyMail.headers["List-Unsubscribe"]);
    expect(unsubToken).toMatch(/^l1\./);

    const nlUnsubForm = yield* send(`${websiteUrl}/nl/unsubscribe/${unsubToken}`);
    expect(nlUnsubForm.status).toBe(200);
    expect(nlUnsubForm.headers["cache-control"]).toBe("no-store");
    expect(nlUnsubForm.text).toContain("Afmelden voor e-mails van IsAgentReady");
    expect(nlUnsubForm.text).toContain("Er verandert niets totdat je bevestigt.");

    // RFC 8058 one-click POST from a mail client: cross-site, no CSRF, plain text response.
    const oneClick = yield* send(`${websiteUrl}/unsubscribe/${unsubToken}`, {
      method: "POST",
      headers: {
        origin: "https://mail.provider.example",
        "sec-fetch-site": "cross-site",
      },
      body: "List-Unsubscribe=One-Click",
    });
    expect(oneClick.status).toBe(200);
    expect(oneClick.headers["content-type"]).toContain("text/plain");
    expect(oneClick.headers["cache-control"]).toBe("no-store");
    expect(oneClick.headers["x-robots-tag"]).toBe("noindex");
    expect(oneClick.text).toBe("You have been unsubscribed.");

    const invalidOneClick = yield* send(`${websiteUrl}/unsubscribe/invalid-token-value`, {
      method: "POST",
      headers: {
        origin: "https://mail.provider.example",
        "sec-fetch-site": "cross-site",
      },
      body: "List-Unsubscribe=One-Click",
    });
    expect(invalidOneClick.status).toBe(400);
    expect(invalidOneClick.headers["content-type"]).toContain("text/plain");
    expect(invalidOneClick.headers["cache-control"]).toBe("no-store");
    expect(invalidOneClick.text).toBe("Invalid unsubscribe link.");

    const invalidVerifyEn = yield* send(`${websiteUrl}/en/verify/invalid-token-value`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(invalidVerifyEn.status).toBe(400);
    expect(invalidVerifyEn.headers["cache-control"]).toBe("no-store");
    expect(invalidVerifyEn.text).toContain("Invalid verification link.");

    const invalidVerifyNl = yield* send(`${websiteUrl}/nl/verify/invalid-token-value`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(invalidVerifyNl.status).toBe(400);
    expect(invalidVerifyNl.headers["cache-control"]).toBe("no-store");
    expect(invalidVerifyNl.text).toContain("Ongeldige verificatielink.");

    const invalidUnsubNl = yield* send(`${websiteUrl}/nl/unsubscribe/invalid-token-value`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(invalidUnsubNl.status).toBe(400);
    expect(invalidUnsubNl.headers["cache-control"]).toBe("no-store");
    expect(invalidUnsubNl.text).toContain("Ongeldige afmeldlink.");

    const expiredToken = yield* issueExpiredVerifyToken;
    const expiredEn = yield* send(`${websiteUrl}/en/verify/${expiredToken}`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(expiredEn.status).toBe(400);
    expect(expiredEn.headers["cache-control"]).toBe("no-store");
    expect(expiredEn.text).toContain("Verification link expired. Please request a new one.");

    const expiredNl = yield* send(`${websiteUrl}/nl/verify/${expiredToken}`, {
      method: "POST",
      headers: sameSiteHeaders(websiteUrl, ip),
    });
    expect(expiredNl.status).toBe(400);
    expect(expiredNl.headers["cache-control"]).toBe("no-store");
    expect(expiredNl.text).toContain("Verificatielink verlopen. Vraag een nieuwe aan.");
  }),
  { timeout: 600_000 },
);
