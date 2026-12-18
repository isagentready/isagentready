import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { hex, hmacSha256, utf8 } from "../../packages/site-audits/src/Crypto.ts";
import { type FakeStripe, startFakeStripe } from "./support/fakeStripe.ts";
import { startGate } from "./support/gate.ts";

/**
 * The site audits from the purchase to the recheck and the exports, in
 * local workerd and Docker: the web pages, a fake Stripe API, webhook
 * events that the test signs, the audit workflow, the audit runner
 * container on the fixture sites (`*.fixture.test`) and the report.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const lifetime = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(lifetime));
    const stripe = yield* startFakeStripe.pipe(Scope.provide(lifetime));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, websiteUrl, stripe };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(lifetime, Exit.void)), { timeout: 300_000 });

const WEBHOOK_SECRET = "whsec_stack_lane";

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

/** One request without a redirect follow. */
const send = (
  url: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  } = {},
): Effect.Effect<Answer> =>
  Effect.gen(function* () {
    const base =
      options.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url);
    const request = HttpClientRequest.setHeaders(base, options.headers ?? {}).pipe((value) =>
      options.body === undefined
        ? value
        : HttpClientRequest.bodyText(
            value,
            options.body,
            options.headers?.["content-type"] ?? "text/plain",
          ),
    );
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    return { status: response.status, headers: response.headers, text: yield* response.text };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

/** The `name=value` part of the `Set-Cookie` header. */
const cookieOf = (answer: Answer): string => Str.split(answer.headers["set-cookie"] ?? "", ";")[0];

const signature = (body: string, timestamp: number, secret: string) =>
  Effect.map(
    hmacSha256(utf8(secret), utf8(`${timestamp}.${body}`)),
    (digest) => `t=${timestamp},v1=${hex(digest)}`,
  );

const deliver = (websiteUrl: string, body: string, header: string) =>
  send(`${websiteUrl}/billing/site-audits/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": header },
    body,
  });

/** Sends an event with a signature of `secret`, `offsetSeconds` away from the clock. */
const signedWebhook = (
  websiteUrl: string,
  event: unknown,
  secret = WEBHOOK_SECRET,
  offsetSeconds = 0,
) =>
  Effect.gen(function* () {
    const body = yield* Effect.orDie(
      Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(event),
    );
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    return yield* deliver(websiteUrl, body, yield* signature(body, now + offsetSeconds, secret));
  });

const paidEvent = (eventId: string, orderId: string, amount: number) => ({
  id: eventId,
  type: "checkout.session.completed",
  data: {
    object: {
      id: `cs_test_${orderId}`,
      mode: "payment",
      payment_status: "paid",
      status: "complete",
      client_reference_id: orderId,
      metadata: { order_id: orderId, brand: "isagentready" },
      amount_total: amount,
      currency: "eur",
      payment_intent: `pi_${orderId}`,
    },
  },
});

/** A browser with an owner cookie, from the acquisition page. */
const newBrowser = (websiteUrl: string) =>
  Effect.gen(function* () {
    const landing = yield* send(`${websiteUrl}/en/audits`);
    expect(landing.status).toBe(200);
    expect(landing.headers["cache-control"]).toBe("private, no-store");
    expect(landing.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(landing.text).toContain("Site readiness audit");
    const cookie = cookieOf(landing);
    expect(cookie).toMatch(/^__Host-iar_audit_owner=/);
    return cookie;
  });

/** A checkout through the form. The result is the order id that the fake Stripe API saw. */
const purchase = (
  websiteUrl: string,
  stripe: FakeStripe,
  cookie: string,
  url: string,
  plan: string,
) =>
  Effect.gen(function* () {
    const before = stripe.requests.length;
    const checkout = yield* send(`${websiteUrl}/en/audits/checkout`, {
      method: "POST",
      headers: {
        cookie,
        origin: websiteUrl,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ "audit[url]": url, "audit[plan]": plan }).toString(),
    });
    expect(checkout.status).toBe(302);
    expect(checkout.headers["location"]).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\//);
    expect(stripe.requests.length).toBe(before + 1);
    return stripe.requests[before]?.form.get("client_reference_id") ?? "";
  });

/** Reads the order page until it contains `text`, at most 4 minutes. */
const waitForPage = (websiteUrl: string, cookie: string, orderId: string, text: string) =>
  send(`${websiteUrl}/en/audits/${orderId}`, { headers: { cookie } }).pipe(
    Effect.filterOrFail((page) => Str.includes(text)(page.text)),
    Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 120 }),
    Effect.orElseSucceed((): Answer => ({ status: 0, headers: {}, text: "timeout" })),
  );

const authorized = (cookie: string) => ({ headers: { cookie } });

test(
  "a purchase runs from the checkout through the signed webhook and the crawl to the report, the exports, the access link and the recheck",
  Effect.gen(function* () {
    const { websiteUrl, stripe } = yield* context;
    const cookie = yield* newBrowser(websiteUrl);
    const orderId = yield* purchase(
      websiteUrl,
      stripe,
      cookie,
      "http://audit.fixture.test/",
      "standard",
    );
    const request = Option.getOrUndefined(Arr.last(stripe.requests));
    expect(request?.authorization).toBe("Bearer sk_test_stack_lane");
    expect(request?.idempotencyKey).toBe(`site-audit-${orderId}`);
    expect(request?.form.get("line_items[0][price_data][unit_amount]")).toBe("3900");

    // The return from Stripe does not mark the order paid.
    const pending = yield* send(`${websiteUrl}/en/audits/${orderId}`, authorized(cookie));
    expect(pending.text).toContain("Awaiting payment confirmation");
    // A stranger gets the 404 of an order that does not exist.
    const stranger = yield* send(`${websiteUrl}/en/audits/${orderId}`);
    const unknown = yield* send(
      `${websiteUrl}/en/audits/00000000-0000-4000-8000-000000000000`,
      authorized(cookie),
    );
    expect([stranger.status, unknown.status]).toEqual([404, 404]);

    // A forged signature changes nothing; two deliveries at the same time start one audit.
    const event = paidEvent("evt_lane_paid", orderId, 3900);
    expect((yield* signedWebhook(websiteUrl, event, "whsec_forged")).status).toBe(400);
    const deliveries = yield* Effect.all(
      [signedWebhook(websiteUrl, event), signedWebhook(websiteUrl, event)],
      { concurrency: 2 },
    );
    expect(Arr.map(deliveries, (answer) => answer.status)).toEqual([200, 200]);
    expect((yield* signedWebhook(websiteUrl, event)).status).toBe(200);

    const done = yield* waitForPage(websiteUrl, cookie, orderId, "Audit completed");
    expect(done.text).toContain("Audit completed");
    expect(done.text).toContain("http://audit.fixture.test/private/report");
    expect(done.text).toContain("http://audit.fixture.test/contact");
    expect(done.text).not.toContain("<script>alert(1)</script>");
    expect(done.text).toContain(`/en/audits/${orderId}/recheck`);

    // The exports: the owner gets each format; a stranger gets 404.
    const json = yield* send(`${websiteUrl}/en/audits/${orderId}/export/json`, authorized(cookie));
    expect(json.status).toBe(200);
    expect(json.headers["content-disposition"]).toBe(
      `attachment; filename="site-audit-${orderId}.json"`,
    );
    expect(json.text).toContain('"target_url":"http://audit.fixture.test/"');
    const html = yield* send(`${websiteUrl}/en/audits/${orderId}/export/html`, authorized(cookie));
    expect(html.headers["content-security-policy"]).toContain("default-src 'none'");
    const markdown = yield* send(
      `${websiteUrl}/en/audits/${orderId}/export/md`,
      authorized(cookie),
    );
    expect(markdown.status).toBe(200);
    // The PDF. The lane fails the first print of the isolate (`RENDERING_TEST_FAIL_FIRST_PRINT`):
    // a failed print gives the Phoenix text without a wait time, and the next download prints.
    const failed = yield* send(`${websiteUrl}/en/audits/${orderId}/export/pdf`, authorized(cookie));
    expect([failed.status, failed.headers["retry-after"]]).toEqual([503, undefined]);
    expect(failed.text).toContain("PDF export is currently unavailable");
    const pdf = yield* send(`${websiteUrl}/en/audits/${orderId}/export/pdf`, authorized(cookie));
    expect([pdf.status, pdf.headers["content-type"], Str.slice(0, 5)(pdf.text)]).toEqual([
      200,
      "application/pdf",
      "%PDF-",
    ]);
    expect((yield* send(`${websiteUrl}/en/audits/${orderId}/export/json`)).text).toBe(
      "Report not found",
    );

    // The access link opens the order in another browser.
    const link = yield* send(`${websiteUrl}/en/audits/${orderId}/access-link`, authorized(cookie));
    const accessUrl = Option.getOrElse(
      Arr.findFirst(Str.split(link.text, "\n"), Str.startsWith("https://")),
      () => "",
    );
    const parsed = new URL(accessUrl);
    const redeemed = yield* send(`${websiteUrl}${parsed.pathname}${parsed.search}`);
    expect([redeemed.status, redeemed.headers["location"]]).toEqual([302, `/en/audits/${orderId}`]);
    const other = yield* send(`${websiteUrl}/en/audits/${orderId}`, authorized(cookieOf(redeemed)));
    expect(other.status).toBe(200);
    // The link is single-use: a second exchange opens nothing, and the redirect holds no token.
    expect(redeemed.headers["location"]).not.toContain("token");
    expect((yield* send(`${websiteUrl}${parsed.pathname}${parsed.search}`)).status).toBe(404);

    // One included recheck: the second request is refused.
    const post = { method: "POST" as const, headers: { cookie, origin: websiteUrl } };
    const recheck = yield* send(`${websiteUrl}/en/audits/${orderId}/recheck`, post);
    expect([recheck.status, recheck.headers["location"]]).toEqual([302, `/en/audits/${orderId}`]);
    const second = yield* send(`${websiteUrl}/en/audits/${orderId}/recheck`, post);
    expect(second.headers["location"]).toBe(`/en/audits/${orderId}?notice=run_refused`);
    const rechecked = yield* waitForPage(websiteUrl, cookie, orderId, "Recheck comparison");
    expect(rechecked.text).toContain("Recheck comparison");
    expect(rechecked.text).not.toContain(`/en/audits/${orderId}/recheck"`);
  }),
  { timeout: 600_000 },
);

test(
  "an audit stops at the page limit of its plan, and a page that blocks the runner fails at the step deadline",
  Effect.gen(function* () {
    const { websiteUrl, stripe } = yield* context;
    const cookie = yield* newBrowser(websiteUrl);
    const small = yield* purchase(
      websiteUrl,
      stripe,
      cookie,
      "http://audit.fixture.test/",
      "small",
    );
    expect((yield* signedWebhook(websiteUrl, paidEvent("evt_lane_small", small, 100))).status).toBe(
      200,
    );
    const limited = yield* waitForPage(websiteUrl, cookie, small, "Audit completed");
    expect(limited.text).toContain("The crawl reached its limit or could not discover every page.");
    expect(limited.text).toContain("/ limit 3");

    const blocked = yield* purchase(
      websiteUrl,
      stripe,
      cookie,
      "http://block.fixture.test/",
      "standard",
    );
    expect(
      (yield* signedWebhook(websiteUrl, paidEvent("evt_lane_block", blocked, 3900))).status,
    ).toBe(200);
    const failed = yield* waitForPage(websiteUrl, cookie, blocked, "Audit could not complete");
    expect(failed.text).toContain("Audit could not complete");
    expect(failed.text).toContain(`/en/audits/${blocked}/retry`);
  }),
  { timeout: 600_000 },
);

test(
  "a post from another site, a webhook with an old timestamp and a direct internal call change nothing",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl } = yield* context;
    // The internal endpoints need the secret of the web Worker, also on the URL of the API Worker.
    const direct = yield* send(`${apiUrl}/internal/web/site-audits/offer`);
    const forged = yield* send(`${apiUrl}/internal/web/site-audits/offer`, {
      headers: { "x-internal-secret": "guess" },
    });
    // The router matches without regard to case: the guard must too.
    const upper = yield* send(`${apiUrl}/INTERNAL/web/site-audits/offer`);
    expect([direct.status, forged.status, upper.status]).toEqual([404, 404, 404]);
    const cookie = yield* newBrowser(websiteUrl);
    const crossSite = yield* send(`${websiteUrl}/en/audits/checkout`, {
      method: "POST",
      headers: {
        cookie,
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "audit%5Burl%5D=http%3A%2F%2Faudit.fixture.test%2F&audit%5Bplan%5D=standard",
    });
    expect(crossSite.status).toBe(403);
    const expired = {
      id: "evt_lane_old",
      type: "checkout.session.expired",
      data: { object: { id: "cs_x" } },
    };
    expect((yield* signedWebhook(websiteUrl, expired, WEBHOOK_SECRET, -600)).status).toBe(400);
  }),
);
