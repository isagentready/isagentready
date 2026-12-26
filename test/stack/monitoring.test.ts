import { connect } from "node:net";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import { pageFacts } from "../../apps/web/scripts/page-facts.ts";
import { discardDeadlineMs } from "../../apps/web/src/server/monitoring-outcomes.ts";
import Stack from "../../alchemy.run.ts";
import { type FakeMonitoring, startFakeMonitoring } from "./support/fakeMonitoring.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";

/**
 * Monitoring in local workerd and Docker, from the link e-mail to a lost
 * ownership: the web pages, the internal endpoints, the queue and its
 * consumer, the alarm of the site, the scan runner on a fixture site, the
 * outbound runner container for file proof and webhook delivery, and the
 * fake e-mail API and resolvers of `support/fakeMonitoring.ts`. No test
 * sends a real e-mail or asks a real resolver.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const lifetime = Scope.makeUnsafe();

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly cookies: ReadonlyArray<string>;
  readonly text: string;
}

/** The request with its body: a multipart form, a URL-encoded form, JSON or none. */
const withBody = (
  request: HttpClientRequest.HttpClientRequest,
  options: {
    readonly form?: Readonly<Record<string, string | ReadonlyArray<string>>>;
    readonly json?: unknown;
    readonly multipart?: FormData;
  },
): HttpClientRequest.HttpClientRequest => {
  if (options.multipart !== undefined) {
    return HttpClientRequest.bodyFormData(request, options.multipart);
  }
  if (options.json !== undefined) {
    return HttpClientRequest.bodyJsonUnsafe(request, options.json);
  }
  if (options.form === undefined) {
    return request;
  }
  const form = new URLSearchParams();
  for (const [name, value] of Record.toEntries(options.form)) {
    for (const item of typeof value === "string" ? [value] : value) {
      form.append(name, item);
    }
  }
  return HttpClientRequest.bodyText(request, form.toString(), "application/x-www-form-urlencoded");
};

/** One request without a redirect follow. */
const send = (
  url: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly headers?: Readonly<Record<string, string>>;
    readonly form?: Readonly<Record<string, string | ReadonlyArray<string>>>;
    readonly json?: unknown;
    readonly multipart?: FormData;
  } = {},
): Effect.Effect<Answer> =>
  Effect.gen(function* () {
    const base =
      options.method === "POST" ? HttpClientRequest.post(url) : HttpClientRequest.get(url);
    const withHeaders = HttpClientRequest.setHeaders(base, options.headers ?? {});
    const request = withBody(withHeaders, options);
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    return {
      status: response.status,
      headers: response.headers,
      cookies: setCookies(response.headers),
      text: yield* response.text,
    };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

/** The `name=value` parts of the `Set-Cookie` headers. */
const setCookies = (headers: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Arr.map(Str.split(headers["set-cookie"] ?? "", /,(?=\s*__Host-)/), (cookie) =>
    Str.trim(Str.split(cookie, ";")[0] ?? ""),
  );

/** A browser: a cookie jar and the headers of a same-site post. */
const browser = (websiteUrl: string, ip?: string) => {
  const jar = new Map<string, string>();
  const keep = (answer: Answer): Answer => {
    for (const cookie of answer.cookies) {
      const [name, value = ""] = Str.split(cookie, "=");
      if (name !== "") {
        if (value === "") {
          jar.delete(name);
        } else {
          jar.set(name, value);
        }
      }
    }
    return answer;
  };
  const baseHeaders = (): Record<string, string> => ({
    ...(ip === undefined ? {} : { "cf-connecting-ip": ip }),
    ...(jar.size === 0
      ? {}
      : {
          cookie: Arr.join(
            Arr.map([...jar], ([name, value]) => `${name}=${value}`),
            "; ",
          ),
        }),
  });
  const origin = new URL(websiteUrl).origin;
  return {
    jar,
    get: (path: string) =>
      Effect.map(send(`${websiteUrl}${path}`, { headers: baseHeaders() }), keep),
    post: (path: string, form: Readonly<Record<string, string | ReadonlyArray<string>>>) =>
      Effect.map(
        send(`${websiteUrl}${path}`, {
          method: "POST",
          headers: { ...baseHeaders(), origin, "sec-fetch-site": "same-origin" },
          form,
        }),
        keep,
      ),
    upload: (path: string, multipart: FormData) =>
      Effect.map(
        send(`${websiteUrl}${path}`, {
          method: "POST",
          headers: { ...baseHeaders(), origin, "sec-fetch-site": "same-origin" },
          multipart,
        }),
        keep,
      ),
  };
};

type Browser = ReturnType<typeof browser>;

/**
 * Sends the head of an upload and 1 KiB of its declared 100 KiB, then sends nothing more. Gives
 * the status line of the answer, or `null` when no answer comes within `waitMs`.
 */
const stalledUpload = (websiteUrl: string, path: string, waitMs: number) =>
  Effect.callback<string | null>((resume) => {
    const url = new URL(websiteUrl);
    const head = Arr.join(
      [
        `POST ${path} HTTP/1.1`,
        `Host: ${url.host}`,
        `Origin: ${url.origin}`,
        "Sec-Fetch-Site: same-origin",
        "Content-Type: multipart/form-data; boundary=x",
        "Content-Length: 102400",
        "",
        "",
      ],
      "\r\n",
    );
    let received = "";
    const socket = connect({ host: url.hostname, port: Number(url.port) }, () => {
      socket.write(`${head}${Str.repeat(1024)("x")}`);
    });
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("latin1");
      const [line, ...rest] = Str.split(received, "\r\n");
      if (rest.length > 0) {
        socket.destroy();
        resume(Effect.succeed(line));
      }
    });
    socket.on("error", () => resume(Effect.succeed(null)));
    return Effect.sync(() => socket.destroy());
  }).pipe(
    Effect.timeoutOrElse({ duration: `${waitMs} millis`, orElse: () => Effect.succeed(null) }),
  );

/** The last captured e-mail to an address, waiting at most 60 seconds. */
const mailTo = (fake: FakeMonitoring, address: string, after: number) =>
  Effect.suspend(() => {
    const found = Arr.findLast(Arr.drop(fake.emails, after), (email) =>
      Arr.contains(email.to, address),
    );
    return Effect.fromOption(found);
  }).pipe(Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 120 }), Effect.orDie);

const linkToken = (text: string): string =>
  decodeURIComponent(/[?]token=([^\s&"]+)/.exec(text)?.[1] ?? "");

/** Requests a setup link for a domain and gives the access token of its e-mail. */
const requestSetupLink = (
  websiteUrl: string,
  fake: FakeMonitoring,
  domain: string,
  address: string,
  ip?: string,
) =>
  Effect.gen(function* () {
    const requester = browser(websiteUrl, ip);
    const before = fake.emails.length;
    const requested = yield* requester.post("/en/monitoring", {
      _action: "request_setup",
      url: `https://${domain}`,
      email: address,
    });
    expect(requested.status).toBe(200);
    expect(requested.text).toContain("monitoring-email-confirmation");
    const email = yield* mailTo(fake, address, before);
    const token = linkToken(email.text);
    expect(token).toMatch(/^iar_access_/);
    return token;
  });

/** Requests a setup link and opens it in a new browser. The browser holds the setup session. */
const setupBrowser = (
  websiteUrl: string,
  fake: FakeMonitoring,
  domain: string,
  address: string,
  ip?: string,
) =>
  Effect.gen(function* () {
    const token = yield* requestSetupLink(websiteUrl, fake, domain, address, ip);
    // The link opens in a second browser context, as a mail client does.
    const owner = browser(websiteUrl, ip);
    const exchanged = yield* owner.get(`/en/monitoring/access?token=${encodeURIComponent(token)}`);
    expect(exchanged.status).toBe(303);
    expect(exchanged.headers["location"]).toBe("/en/monitoring/access");
    expect(exchanged.headers["referrer-policy"]).toBe("no-referrer");
    const confirm = yield* owner.get("/en/monitoring/access");
    expect(confirm.text).not.toContain(token);
    // The link cookie enables the confirmation; without it, the button stays disabled.
    expect(submitButtonOf(confirm.text)).not.toMatch(/\sdisabled(?=[\s=>])/);
    const withoutLink = yield* browser(websiteUrl, ip).get("/en/monitoring/access");
    expect(submitButtonOf(withoutLink.text)).toMatch(/\sdisabled=""/);
    const other = browser(websiteUrl, ip);
    yield* other.get(`/en/monitoring/access?token=${encodeURIComponent(token)}`);
    const [first, second] = yield* Effect.all(
      [owner.post("/en/monitoring/access", {}), other.post("/en/monitoring/access", {})],
      { concurrency: 2 },
    );
    expect(Arr.sort([first.status, second.status], Order.Number)).toEqual([303, 404]);
    const [winner, opened, loser, rejected] =
      first.status === 303
        ? ([owner, first, other, second] as const)
        : ([other, second, owner, first] as const);
    expect(opened.headers["location"]).toBe("/en/monitoring");
    expect(rejected.headers["set-cookie"]).toContain("Max-Age=0");
    expect(loser.jar.has("__Host-iar_monitoring_link")).toBe(false);
    return { owner: winner, token };
  });

/** The opening tag of the confirmation button of a link page, or an empty string. */
const submitButtonOf = (html: string): string =>
  /<button[^>]*aria-describedby="monitoring-access-description"[^>]*>/.exec(html)?.[0] ?? "";

const codeOf = (html: string, id: string): string =>
  new RegExp(`id="${id}"[\\s\\S]*?<code[^>]*>([^<]*)</code>`).exec(html)?.[1] ?? "";

/** The view of a session from the internal endpoint of the API Worker. */
const viewOf = (apiUrl: string, owner: Browser, siteId: string) =>
  Effect.gen(function* () {
    const answer = yield* send(`${apiUrl}/internal/web/monitoring/view`, {
      method: "POST",
      headers: {
        ...(yield* internalHeaders),
        "x-monitoring-session-token": owner.jar.get("__Host-iar_monitoring_session") ?? "",
      },
      json: { siteId, newSite: false },
    });
    return yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(answer.text).pipe(
      Effect.orDie,
    );
  });

const field = (value: unknown, ...path: ReadonlyArray<string>): unknown =>
  Arr.reduce(path, value, (current: unknown, key: string): unknown =>
    typeof current === "object" && current !== null ? Reflect.get(current, key) : undefined,
  );

/** Waits until the view meets `ready`, at most 4 minutes. */
const waitForView = (
  apiUrl: string,
  owner: Browser,
  siteId: string,
  ready: (view: unknown) => boolean,
) =>
  viewOf(apiUrl, owner, siteId).pipe(
    Effect.filterOrFail(ready, () => "not yet"),
    Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 120 }),
    Effect.orDie,
  );

const domain = "site-901.fixture.test";
const recordName = `_isagentready.${domain}`;
const verifySite = (websiteUrl: string, fake: FakeMonitoring, owner: Browser, token: string) =>
  Effect.gen(function* () {
    const entry = yield* send(`${websiteUrl}/en/monitoring`);
    expect(entry.status).toBe(200);
    expect(entry.headers["cache-control"]).toBe("private, no-store");
    expect(entry.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(entry.headers["referrer-policy"]).toBe("no-referrer");
    expect(entry.text).toContain('action="/en/monitoring"');

    // The link works once: a second browser with the same token gets the invalid page.
    const replay = browser(websiteUrl);
    yield* replay.get(`/en/monitoring/access?token=${encodeURIComponent(token)}`);
    const replayed = yield* replay.post("/en/monitoring/access", {});
    expect(replayed.status).toBe(404);
    expect(replayed.text).toContain("monitoring-invalid-heading");
    expect(replay.jar.has("__Host-iar_monitoring_session")).toBe(false);

    const chosen = yield* owner.post("/en/monitoring", {
      _action: "select_proof_method",
      method: "dns",
    });
    expect(chosen.status).toBe(303);
    const setup = yield* owner.get("/en/monitoring");
    expect(codeOf(setup.text, "verification-record-host")).toBe(recordName);
    const challenge = codeOf(setup.text, "verification-record-value");
    expect(challenge).toMatch(/^isagentready-domain-verification=/);

    // A resolver can return NXDOMAIN for a name that has not propagated yet.
    yield* owner.post("/en/monitoring/ownership/check", {});
    expect((yield* owner.get("/en/monitoring")).text).toContain("The check could not finish");
    fake.txt.set(recordName, []);
    const missing = yield* owner.post("/en/monitoring/ownership/check", {});
    expect(missing.status).toBe(303);
    expect((yield* owner.get("/en/monitoring")).text).toContain("We cannot see the record yet");

    fake.txt.set(recordName, [challenge]);
    const checked = yield* owner.post("/en/monitoring/ownership/check", {});
    expect(checked.status).toBe(303);
    const location = checked.headers["location"] ?? "";
    expect(location).toMatch(/^\/en\/monitoring\/[0-9a-f-]{36}$/);
    // The wildcard probe asked a random sibling name.
    expect(Arr.some(fake.questions, (name) => /^_isagentready-[0-9a-f]{16}\./.test(name))).toBe(
      true,
    );
    const siteId = Str.split(location, "/").at(-1) ?? "";
    const site = yield* owner.get(location);
    expect(site.status).toBe(200);
    expect(site.headers["cache-control"]).toBe("private, no-store");
    expect(site.text).toContain("We confirmed control of this site");

    // Another browser sees the same locked page for this site and for a site that does not exist.
    const stranger = browser(websiteUrl);
    const lockedReal = yield* stranger.get(location);
    const lockedNone = yield* stranger.get("/en/monitoring/00000000-0000-4000-8000-000000000001");
    expect(lockedReal.text).toContain("legacy-access");
    const factsOf = (page: Answer, id: string) =>
      Effect.promise(() => pageFacts(Str.replaceAll(id, "ID")(page.text), websiteUrl));
    expect(yield* factsOf(lockedReal, siteId)).toEqual(
      yield* factsOf(lockedNone, "00000000-0000-4000-8000-000000000001"),
    );
    expect([lockedReal.status, lockedNone.status]).toEqual([404, 404]);
    // A post of another site does nothing.
    const forged = yield* send(`${websiteUrl}${location}`, {
      method: "POST",
      headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      form: { _action: "pause" },
    });
    expect(forged.status).toBe(403);
    return { owner, siteId };
  });

const startSchedule = (apiUrl: string, owner: Browser, siteId: string) =>
  Effect.gen(function* () {
    const sitePath = `/en/monitoring/${siteId}`;
    const started = yield* owner.post(sitePath, { _action: "start_baseline_scan" });
    expect(started.status).toBe(303);
    const ready = yield* owner.get(sitePath).pipe(
      Effect.filterOrFail(
        (page) => Str.includes('name="selected_checks"')(page.text),
        () => "no scan yet",
      ),
      Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 90 }),
      Effect.orDie,
    );
    const scanId = /name="scan" value="([0-9a-f-]{36})"/.exec(ready.text)?.[1] ?? "";
    const inputs = Arr.map(
      Arr.fromIterable(Str.matchAll(/<input[^>]*name="selected_checks"[^>]*>/g)(ready.text)),
      (match) => match[0],
    );
    const checks = Arr.map(
      Arr.filter(inputs, (input) => !Str.includes("disabled")(input)),
      (input) => /value="([^"]+)"/.exec(input)?.[1] ?? "",
    );
    expect(checks.length).toBeGreaterThan(0);
    const chosen = yield* owner.post(sitePath, {
      _action: "choose_baseline",
      scan: scanId,
      selected_checks: checks,
    });
    expect(chosen.status).toBe(303);
    const activated = yield* owner.post(sitePath, { _action: "activate", schedule: "daily" });
    expect(activated.status).toBe(303);

    const hook = yield* send(`${apiUrl}/internal/test/monitoring/sites/${siteId}/due`, {
      method: "POST",
      headers: yield* internalHeaders,
    });
    expect(hook.status).toBe(202);
    const evaluated = yield* waitForView(
      apiUrl,
      owner,
      siteId,
      (view) => typeof field(view, "view", "projection", "selectedResultAt") === "number",
    );
    expect(["on_track", "needs_attention"]).toContain(
      field(evaluated, "view", "projection", "selectedResult"),
    );
  });

/** Ends the pause of the failure that the last check counted. The check writes after its request. */
const endPause = (apiUrl: string, siteId: string) =>
  Effect.gen(function* () {
    const ended = yield* send(`${apiUrl}/internal/test/monitoring/sites/${siteId}/end-pause`, {
      method: "POST",
      headers: yield* internalHeaders,
    });
    return ended.status === 202 ? undefined : yield* Effect.fail("no counted failure");
  }).pipe(Effect.retry({ schedule: Schedule.spaced("1 second"), times: 60 }), Effect.orDie);

const loseOwnership = (apiUrl: string, owner: Browser, siteId: string, fake: FakeMonitoring) =>
  Effect.gen(function* () {
    const sitePath = `/en/monitoring/${siteId}`;
    fake.txt.set(recordName, []);
    const before = fake.emails.length;
    const failedBefore = fake.failedEmailCount();
    fake.failNextEmails(1);
    // Three counted failures end the ownership. A failure counts only after the pause of the last one.
    for (const attempt of [1, 2, 3]) {
      const count = fake.questions.length;
      const asked = yield* owner.post(sitePath, { _action: "check_site_verification" });
      expect(asked.status).toBe(303);
      yield* Effect.suspend(() =>
        fake.questions.length > count ? Effect.void : Effect.fail("no recheck"),
      ).pipe(Effect.retry({ schedule: Schedule.spaced("1 second"), times: 60 }), Effect.orDie);
      if (attempt < 3) {
        yield* endPause(apiUrl, siteId);
      }
    }
    const lost = yield* waitForView(
      apiUrl,
      owner,
      siteId,
      (view) => field(view, "view", "capability") === "reverify",
    );
    expect(field(lost, "view", "site", "status")).toBe("ownership_lost");
    const page = yield* owner.get(sitePath);
    expect(page.text).toContain("monitoring-verification-recovery");
    const paused = yield* owner.post(sitePath, { _action: "pause" });
    expect(paused.status).toBe(303);
    const after = yield* viewOf(apiUrl, owner, siteId);
    expect(field(after, "view", "site", "status")).toBe("ownership_lost");
    const alert = yield* mailTo(fake, "owner@example.com", before);
    expect(fake.failedEmailCount()).toBeGreaterThan(failedBefore);
    expect(alert.idempotencyKey).toBeDefined();
    expect(alert.html).not.toContain("<script");
  });

const recoverWorkspaceSite = (
  websiteUrl: string,
  previousOwner: Browser,
  siteId: string,
  fake: FakeMonitoring,
) =>
  Effect.gen(function* () {
    const sitePath = `/en/monitoring/${siteId}`;
    const before = fake.emails.length;
    const requested = yield* send(`${websiteUrl}/en/monitoring`, {
      method: "POST",
      headers: {
        origin: new URL(websiteUrl).origin,
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": "198.51.100.27",
      },
      form: {
        _action: "request_recovery",
        url: `https://${domain}`,
        email: "successor@example.com",
      },
    });
    expect(requested.status).toBe(200);
    expect(requested.text).toContain("monitoring-email-confirmation");
    const email = yield* mailTo(fake, "successor@example.com", before);
    const successor = browser(websiteUrl);
    const opened = yield* successor.get(
      `/en/monitoring/access?token=${encodeURIComponent(linkToken(email.text))}`,
    );
    expect(opened.headers["location"]).toBe("/en/monitoring/access");
    expect((yield* successor.post("/en/monitoring/access", {})).status).toBe(303);
    expect(
      (yield* successor.post("/en/monitoring", { _action: "select_proof_method", method: "dns" }))
        .status,
    ).toBe(303);
    const setup = yield* successor.get("/en/monitoring");
    const challenge = codeOf(setup.text, "verification-record-value");
    expect(challenge).toMatch(/^isagentready-domain-verification=/);
    expect((yield* previousOwner.get("/en/monitoring")).text).toContain(
      `id="workspace-site-${siteId}"`,
    );
    expect((yield* successor.get(sitePath)).status).toBe(404);

    fake.txt.set(recordName, [challenge]);
    const verified = yield* successor.post("/en/monitoring/ownership/check", {});
    expect(verified.headers["location"]).toBe(sitePath);
    expect((yield* successor.get(sitePath)).status).toBe(200);
    const workspace = yield* previousOwner.get("/en/monitoring");
    expect(workspace.text).toContain("workspace-sites-heading");
    expect(workspace.text).not.toContain(`id="workspace-site-${siteId}"`);
    expect((yield* previousOwner.get(sitePath)).status).toBe(404);
    return successor;
  });

const decodeJson = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text).pipe(Effect.orDie);

const stringField = (value: unknown, ...path: ReadonlyArray<string>): string => {
  const found = field(value, ...path);
  return typeof found === "string" ? found : "";
};

const context = beforeAll(
  Effect.gen(function* () {
    const gate = yield* startGate.pipe(Scope.provide(lifetime));
    const fake = yield* startFakeMonitoring.pipe(Scope.provide(lifetime));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    const access = yield* Effect.cached(
      setupBrowser(websiteUrl, fake, domain, "owner@example.com"),
    );
    const site = yield* Effect.cached(
      Effect.flatMap(access, ({ owner, token }) => verifySite(websiteUrl, fake, owner, token)),
    );
    const schedule = yield* Effect.cached(
      Effect.flatMap(site, ({ owner, siteId }) => startSchedule(apiUrl, owner, siteId)),
    );
    return { apiUrl, websiteUrl, gate, fake, access, site, schedule };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(lifetime, Exit.void)), { timeout: 300_000 });

test(
  "exchanges the link once when two browsers confirm it together",
  Effect.flatMap(context, ({ access }) => Effect.asVoid(access)),
);

test(
  "uses a fresh fragment token over a stale link cookie",
  Effect.gen(function* () {
    const { websiteUrl, fake, access } = yield* context;
    const { token: usedToken } = yield* access;
    const ip = "198.51.100.6";
    const freshToken = yield* requestSetupLink(
      websiteUrl,
      fake,
      "fragment-901.example.test",
      "fragment-owner@example.com",
      ip,
    );
    // The browser keeps the cookie of an older, used link.
    const owner = browser(websiteUrl, ip);
    yield* owner.get(`/en/monitoring/access?token=${encodeURIComponent(usedToken)}`);
    expect(owner.jar.get("__Host-iar_monitoring_link")).toContain(encodeURIComponent(usedToken));
    // The script of the page copies the fresh `#token=` fragment to the form.
    const opened = yield* owner.post("/en/monitoring/access", { access_token: freshToken });
    expect(opened.status).toBe(303);
    expect(opened.headers["location"]).toBe("/en/monitoring");
    expect(owner.jar.has("__Host-iar_monitoring_session")).toBe(true);
    expect(owner.jar.has("__Host-iar_monitoring_link")).toBe(false);
  }),
);

test(
  "proves the exact DNS record and keeps the site page private",
  Effect.flatMap(context, ({ site }) => Effect.asVoid(site)),
);

test(
  "runs and evaluates a scheduled scan through the site alarm",
  Effect.flatMap(context, ({ schedule }) => schedule),
  { timeout: 240_000 },
);

test(
  "accepts a form post of a monitoring page with the opaque origin of no-referrer",
  Effect.gen(function* () {
    const { websiteUrl, site, schedule } = yield* context;
    yield* schedule;
    const { owner, siteId } = yield* site;
    const page = yield* owner.get(`/en/monitoring/${siteId}?tab=settings`);
    // The page asks for no referrer, so Chrome sends `Origin: null` on its own posts.
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    const cookie = Arr.join(
      Arr.map([...owner.jar], ([name, value]) => `${name}=${value}`),
      "; ",
    );
    const post = (fetchSite: string) =>
      send(`${websiteUrl}/en/monitoring/${siteId}`, {
        method: "POST",
        headers: { cookie, origin: "null", "sec-fetch-site": fetchSite },
        form: { _action: "update_schedule", schedule: "daily" },
      });
    expect((yield* post("same-origin")).status).toBe(303);
    expect((yield* post("cross-site")).status).toBe(403);
  }),
);

test(
  "imports, lists and deletes a Search Console export on the settings page",
  Effect.gen(function* () {
    const { websiteUrl, site, schedule } = yield* context;
    yield* schedule;
    const { owner, siteId } = yield* site;
    const settings = `/en/monitoring/${siteId}?tab=settings`;
    const empty = yield* owner.get(settings);
    expect(empty.text).toContain('id="outcome-imports"');
    expect(empty.text).toContain('id="outcome-imports-empty"');
    const form = new FormData();
    form.append(
      "search_console_dates",
      new File(["Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n"], "Dates.csv"),
    );
    form.append(
      "search_console_filters",
      new File(["Filter,Value\nSearch type,Web\n"], "Filters.csv"),
    );
    const imported = yield* owner.upload(
      `/en/monitoring/${siteId}/outcome-imports/search-console`,
      form,
    );
    expect(imported.status).toBe(303);
    expect(imported.headers["location"]).toBe(`${settings}#outcome-imports`);
    const listed = yield* owner.get(settings);
    expect(listed.text).toMatch(/id="outcome-import-message"[^>]*role="status"/);
    expect(listed.text).toContain("Search Console export imported");
    const batchId = /id="outcome-import-([0-9a-f-]{36})"/.exec(listed.text)?.[1] ?? "";
    expect(batchId).not.toBe("");
    expect(listed.text).toContain("July 1, 2026");
    const deleted = yield* owner.post(`/en/monitoring/${siteId}`, {
      _action: "delete_outcome_import",
      batch_id: batchId,
    });
    expect(deleted.headers["location"]).toBe(`${settings}#outcome-imports`);
    const after = yield* owner.get(settings);
    expect(after.text).toContain('id="outcome-imports-empty"');
    // A stranger without the session gets the locked answer, not an import.
    const stranger = yield* browser(websiteUrl).upload(
      `/en/monitoring/${siteId}/outcome-imports/search-console`,
      form,
    );
    expect(stranger.status).toBe(303);
    expect(Arr.join(stranger.cookies, ";")).toContain("alert.access_not_verified");
  }),
  { timeout: 120_000 },
);

test(
  "answers a stalled upload without a session at the discard deadline",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const path = `/en/monitoring/${uuidV4Unsafe()}/outcome-imports/search-console`;
    const answer = yield* stalledUpload(websiteUrl, path, discardDeadlineMs + 5_000);
    expect(answer).toBe("HTTP/1.1 303 See Other");
  }),
  { timeout: 60_000 },
);

test(
  "sends the ownership alert and transfers workspace access only after a new proof",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl, gate, fake, site, schedule } = yield* context;
    yield* schedule;
    const { owner, siteId } = yield* site;
    const saved = yield* owner.post("/en/monitoring/workspace", {});
    expect(saved.status).toBe(303);

    // Recover a management token via the recovery e-mail link, then register a webhook channel.
    const beforeRecoveryMail = fake.emails.length;
    const requestedRecovery = yield* send(`${apiUrl}/api/v1/monitoring/sites/${siteId}/recovery`, {
      method: "POST",
      json: { email: "owner@example.com" },
    });
    expect(requestedRecovery.status).toBe(202);
    const recoveryMail = yield* mailTo(fake, "owner@example.com", beforeRecoveryMail);
    const recoveryToken = linkToken(recoveryMail.text);
    const recoveryBrowser = browser(websiteUrl, "198.51.100.4");
    const exchangedRecovery = yield* recoveryBrowser.get(
      `/en/monitoring/recovery?token=${encodeURIComponent(recoveryToken)}`,
    );
    expect(exchangedRecovery.status).toBe(303);
    const recovered = yield* recoveryBrowser.post("/en/monitoring/recovery", {});
    expect(recovered.status).toBe(200);
    expect(recovered.headers["set-cookie"]).toContain("Max-Age=0");
    const managementToken = /<code>(iar_mon_[^<]+)<\/code>/.exec(recovered.text)?.[1] ?? "";
    expect(managementToken).toMatch(/^iar_mon_/);
    const auth = { authorization: `Bearer ${managementToken}` };

    const privateHook = yield* send(`${apiUrl}/api/v1/monitoring/sites/${siteId}/channels`, {
      method: "POST",
      headers: auth,
      json: {
        request_id: uuidV4Unsafe(),
        kind: "webhook",
        target: "https://10.0.0.1/hook",
      },
    });
    expect(privateHook.status).toBeGreaterThanOrEqual(400);
    expect(privateHook.status).toBeLessThan(500);

    const webhookHost = "alerts-901.relay.fixture.test";
    const createdHook = yield* send(`${apiUrl}/api/v1/monitoring/sites/${siteId}/channels`, {
      method: "POST",
      headers: auth,
      json: {
        request_id: uuidV4Unsafe(),
        kind: "webhook",
        target: `https://${webhookHost}/hook`,
      },
    });
    expect(createdHook.status).toBe(201);

    yield* loseOwnership(apiUrl, owner, siteId, fake);

    const alertDelivery = yield* Effect.suspend(() =>
      Effect.flatMap(gate.relayed, (entries) =>
        Effect.fromOption(
          Arr.findFirst(
            entries,
            (entry) =>
              entry.target === `${webhookHost}/hook` && Str.includes("ownership_lost")(entry.body),
          ),
        ),
      ),
    ).pipe(Effect.retry({ schedule: Schedule.spaced("1 second"), times: 60 }), Effect.orDie);
    expect(alertDelivery.headers["x-isagentready-signature"]).toMatch(/^v1=[0-9a-f]+$/);

    const successor = yield* recoverWorkspaceSite(websiteUrl, owner, siteId, fake);
    const out = yield* successor.post("/en/monitoring/logout", {});
    expect(out.status).toBe(303);
    expect(successor.jar.has("__Host-iar_monitoring_session")).toBe(false);
  }),
  { timeout: 240_000 },
);

test(
  "verifies browser and API file proofs through the outbound runner",
  Effect.gen(function* () {
    const { apiUrl, websiteUrl, gate, fake } = yield* context;
    // Browser file-proof verification through OutboundRunnerHost.
    const fileDomain = "file-901.relay.fixture.test";
    const { owner: fileOwner } = yield* setupBrowser(
      websiteUrl,
      fake,
      fileDomain,
      "file-owner@example.com",
      "198.51.100.5",
    );
    expect(
      (yield* fileOwner.post("/en/monitoring", { _action: "select_proof_method", method: "file" }))
        .status,
    ).toBe(303);
    const setupPage = yield* fileOwner.get("/en/monitoring");
    const fileChallenge = codeOf(setupPage.text, "verification-file-content");
    expect(fileChallenge).toMatch(/^isagentready-domain-verification=/);
    // An API client claims the domain after the owner starts the setup.
    const pending = yield* send(`${apiUrl}/api/v1/monitoring/sites`, {
      method: "POST",
      json: { url: `https://${fileDomain}` },
    });
    expect(pending.status).toBe(201);
    const claim = yield* decodeJson(pending.text);
    const siteId = stringField(claim, "site", "id");
    const token = stringField(claim, "management_token");
    expect(token).toMatch(/^iar_mon_/);
    yield* gate.setProof(fileChallenge);
    const checked = yield* fileOwner.post("/en/monitoring/ownership/check", {});
    expect(checked.status).toBe(303);
    expect(checked.headers["location"]).toMatch(/^\/en\/monitoring\/[0-9a-f-]{36}$/);
    expect(checked.headers["location"]).toBe(`/en/monitoring/${siteId}`);
    expect(field(yield* viewOf(apiUrl, fileOwner, siteId), "view", "capability")).toBe("manage");
    const previous = yield* send(`${apiUrl}/api/v1/monitoring/sites/${siteId}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(previous.status).toBe(404);

    // API site verified by file proof through OutboundRunnerHost.
    const hookDomain = "hook-901.relay.fixture.test";
    const claimed = yield* send(`${apiUrl}/api/v1/monitoring/sites`, {
      method: "POST",
      json: { url: `https://${hookDomain}` },
    });
    expect(claimed.status).toBe(201);
    const claimedBody = yield* decodeJson(claimed.text);
    const hookSiteId = stringField(claimedBody, "site", "id");
    const managementToken = stringField(claimedBody, "management_token");
    const hookChallenge = stringField(claimedBody, "challenge");
    const auth = { authorization: `Bearer ${managementToken}` };
    yield* gate.setProof(hookChallenge);
    const queued = yield* send(`${apiUrl}/api/v1/monitoring/sites/${hookSiteId}/verify`, {
      method: "POST",
      headers: auth,
    });
    expect(queued.status).toBe(202);
    yield* Effect.suspend(() =>
      Effect.flatMap(
        send(`${apiUrl}/api/v1/monitoring/sites/${hookSiteId}`, { headers: auth }),
        (reply) =>
          Effect.flatMap(decodeJson(reply.text), (body) =>
            field(body, "status") === "verified" ? Effect.void : Effect.fail("pending"),
          ),
      ),
    ).pipe(Effect.retry({ schedule: Schedule.spaced("1 second"), times: 60 }), Effect.orDie);
  }),
  { timeout: 240_000 },
);
