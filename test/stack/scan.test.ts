import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import Stack from "../../alchemy.run.ts";
import { scanProgressUrl } from "../../packages/scan-progress/src/client.ts";
import { startGate } from "./support/gate.ts";
import {
  cancelScan,
  getScan,
  postJson,
  postScan,
  recordProgress,
  request,
  waitForResult,
} from "./support/scanClient.ts";

/**
 * The scan pipeline from the API call to the stored document and the
 * progress messages, in local workerd and Docker. Each scan goes to a local
 * fixture site inside the scan runner container (`*.fixture.test`).
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const budget = ConfigProvider.fromUnknown({ PAGE_SCANS_PER_DAY: "1" });
    const { apiUrl, websiteUrl } = yield* deploy(Stack).pipe(
      Effect.provide(ConfigProvider.layerAdd(budget, { asPrimary: true })),
    );
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl, websiteUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.ensuring(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

const stringField = (body: Readonly<Record<string, unknown>>, key: string): string => {
  const value = body[key];
  expect(typeof value).toBe("string");
  return typeof value === "string" ? value : "";
};

test(
  "the Worker answers and the phase 0 proof endpoints are gone",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    expect((yield* request("GET", `${apiUrl}/health`)).body).toEqual({ status: "ok" });
    expect((yield* request("POST", `${apiUrl}/probes`)).status).toBe(404);
    expect((yield* request("GET", `${apiUrl}/egress`)).status).toBe(404);
    expect((yield* request("GET", `${apiUrl}/probe-runs`)).status).toBe(404);
  }),
);

test(
  "a scan of a fixture site runs from the API call to the stored report and the progress",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const created = yield* postScan(apiUrl, "http://ready.fixture.test/some/page?x=1");
    expect(created.status).toBe(202);
    expect(created.headers["retry-after"]).toBe("5");
    expect(created.body).toMatchObject({
      domain: "ready.fixture.test",
      status: "pending",
      poll_url: "/api/v1/scan/ready.fixture.test",
      retry_after: 5,
    });
    const scanId = stringField(created.body, "id");
    expect(stringField(created.body, "cancel_token")).toMatch(/^[0-9a-f]{64}$/);

    const progress = yield* recordProgress(apiUrl, scanId);
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last).toMatchObject({ scan_id: scanId, phase: "completed", percent: 100, error: null });
    const messages = Arr.map(progress.states, (state) => state.message);
    expect(messages).toContain("Fetching page...");
    // Each state has a higher sequence than the state before it.
    const sequences = Arr.map(progress.states, (state) => state.sequence);
    expect(sequences).toEqual(Arr.sort(sequences, (a: number, b: number) => (a < b ? -1 : 1)));

    const result = yield* waitForResult(apiUrl, "ready.fixture.test");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      id: scanId,
      domain: "ready.fixture.test",
      status: "completed",
      methodology_version: "2027-01",
    });
    // Every category is available, so the scan has a score and a grade.
    expect(result.body["overall_score"]).toBeTypeOf("number");
    expect(String(result.body["letter_grade"])).toMatch(/^(A|B|C|D|F)$/);
    const categories = result.body["categories"];
    expect(Arr.isArray(categories) ? categories.length : 0).toBe(5);

    // Inside the cooldown, a new request returns the stored report and creates nothing.
    const again = yield* postScan(apiUrl, "ready.fixture.test");
    expect(again.status).toBe(200);
    expect(again.body["id"]).toBe(scanId);
    expect(again.body["cancel_token"]).toBeUndefined();
  }),
);

test(
  "a site that does not resolve fails the scan with the Elixir message",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const created = yield* postScan(apiUrl, "missing.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last).toMatchObject({
      phase: "failed",
      error: "Domain not found. Check if the URL is correct.",
    });
    expect((yield* getScan(apiUrl, "missing.fixture.test")).status).toBe(404);
  }),
);

test(
  "a scan that runs past the deadline is stopped from outside and fails",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const created = yield* postScan(apiUrl, "slow.fixture.test");
    expect(created.status).toBe(202);
    const progress = yield* recordProgress(apiUrl, stringField(created.body, "id"));
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last).toMatchObject({
      phase: "failed",
      error: "The scan took too long and was stopped. Try again later.",
    });
  }),
);

test(
  "two scan requests for one site at the same time create one scan",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const [first, second] = yield* Effect.all(
      [postScan(apiUrl, "twin.fixture.test"), postScan(apiUrl, "https://www.twin.fixture.test")],
      { concurrency: 2 },
    );
    expect([first.status, second.status]).toEqual([202, 202]);
    expect(first.body["id"]).toBe(second.body["id"]);
    const tokens = Arr.filter(
      [first.body["cancel_token"], second.body["cancel_token"]],
      (token) => token !== undefined,
    );
    expect(tokens).toHaveLength(1);
    const result = yield* waitForResult(apiUrl, "twin.fixture.test");
    expect(result.status).toBe(200);
  }),
);

test(
  "only the cancel token of the scan cancels it, and the progress shows the cancel",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const created = yield* postScan(apiUrl, "slow.fixture.test");
    expect(created.status).toBe(202);
    const scanId = stringField(created.body, "id");
    const token = stringField(created.body, "cancel_token");
    const progress = yield* recordProgress(apiUrl, scanId);

    expect((yield* cancelScan(apiUrl, scanId, Str.repeat(64)("0"))).status).toBe(401);
    expect((yield* cancelScan(apiUrl, scanId, "")).status).toBe(401);
    const canceled = yield* cancelScan(apiUrl, scanId, token);
    expect(canceled.status).toBe(200);
    expect(canceled.body).toEqual({ id: scanId, status: "canceled" });
    expect((yield* cancelScan(apiUrl, scanId, token)).status).toBe(409);

    const last = yield* progress.finished;
    yield* progress.close;
    expect(last.phase).toBe("canceled");
    expect((yield* getScan(apiUrl, "slow.fixture.test")).status).toBe(404);

    // The cancel freed the only slot of the scanner queue. Without the release,
    // the next scan would wait for the lease of the canceled scan (108 s).
    const [took, phase] = yield* Effect.timed(
      Effect.gen(function* () {
        const next = yield* postScan(apiUrl, "site-803.fixture.test");
        const nextProgress = yield* recordProgress(apiUrl, stringField(next.body, "id"));
        const nextLast = yield* nextProgress.finished;
        yield* nextProgress.close;
        return nextLast.phase;
      }),
    );
    expect(phase).toBe("completed");
    expect(Duration.toMillis(took)).toBeLessThan(60_000);
  }),
);

test(
  "more scans than scanner slots wait in the queue with their position, and each completes",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const domains = ["paced-1.fixture.test", "paced-2.fixture.test", "paced-3.fixture.test"];
    const created = yield* Effect.forEach(domains, (domain) => postScan(apiUrl, domain), {
      concurrency: "unbounded",
    });
    expect(Arr.map(created, (response) => response.status)).toEqual([202, 202, 202]);
    const recorders = yield* Effect.forEach(
      created,
      (response) => recordProgress(apiUrl, stringField(response.body, "id")),
      { concurrency: "unbounded" },
    );
    const lasts = yield* Effect.forEach(recorders, (recorder) => recorder.finished, {
      concurrency: "unbounded",
    });
    yield* Effect.forEach(recorders, (recorder) => recorder.close);
    expect(Arr.map(lasts, (state) => state.phase)).toEqual(["completed", "completed", "completed"]);
    // One slot: one scan runs, the second waits at position 1 and the third at position 2.
    const positions = Arr.flatMap(recorders, (recorder) =>
      Arr.flatMap(recorder.states, (state) =>
        state.phase === "queued" && state.queue_position !== null ? [state.queue_position] : [],
      ),
    );
    expect(positions).toContain(1);
    expect(positions).toContain(2);
    const queued = Arr.findFirst(
      Arr.flatMap(recorders, (recorder) => recorder.states),
      (state) => state.queue_position === 2,
    );
    expect(queued._tag === "Some" && queued.value.message).toBe("Queued, position 2");
  }),
);

/** Opens a WebSocket and tells whether the server accepted it. */
const socketOpens = (url: string): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => {
      socket.close();
      resume(Effect.succeed(true));
    });
    socket.addEventListener("error", () => resume(Effect.succeed(false)));
  });

test(
  "the progress socket refuses an unknown scan and a request without an upgrade",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const unknown = "00000000-0000-4000-8000-000000000000";
    expect(yield* socketOpens(scanProgressUrl(apiUrl, unknown))).toBe(false);
    expect((yield* request("GET", `${apiUrl}/api/v1/scans/${unknown}/progress`)).status).toBe(426);
  }),
);

test(
  "the web app reads the API Worker through the service binding",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const response = yield* Test.getWhenReady(`${websiteUrl}/health/detailed`);
    expect(response.status).toBe(200);
    expect(yield* response.json).toEqual({ status: "ok" });
  }),
);

test(
  "the web app answers the URL rules of Phoenix",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const status = (method: "GET" | "POST", path: string) =>
      Effect.map(request(method, `${websiteUrl}${path}`, { accept: "text/html" }), (r) => r.status);
    expect(yield* status("POST", "/en/about")).toBe(404);
    expect(yield* status("GET", "/en/blog?page=999")).toBe(404);
    expect(yield* status("GET", "/en/blog?tag=true")).toBe(200);
    expect(yield* status("GET", "/en/no-such-page")).toBe(404);
    const article = yield* Test.getWhenReady(
      `${websiteUrl}/en/blog/what-is-webmcp-and-why-your-website-needs-it`,
    );
    const html = yield* article.text;
    expect(html).toContain("WebMCP (Web Model Context Protocol) is a browser API");
    expect(html).not.toContain("<template");
  }),
);

test(
  "the web app renders a page on the server with the browser headers",
  Effect.gen(function* () {
    const { websiteUrl } = yield* context;
    const response = yield* Test.getWhenReady(`${websiteUrl}/en/`);
    expect(response.status).toBe(200);
    const html = yield* response.text;
    expect(html).toContain('<main id="main-content"');
    expect(response.headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-/);
    expect(response.headers["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
  }),
);

test(
  "the daily page budget covers all hosts and leaves the first result available",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const endpoint = `${apiUrl}/api/v2/page-scans`;
    const url = "http://docs.fixture.test/docs/budget";
    const first = yield* postJson(endpoint, { url });
    expect(first.status).toBe(202);
    const denied = yield* postJson(endpoint, { url: "http://other.fixture.test/page" });
    expect(denied).toMatchObject({ status: 429, body: { reason: "page_scan_budget" } });
    expect(denied.headers["ratelimit-limit"]).toBe("1");
    expect(denied.headers["ratelimit-policy"]).toBe('"daily";q=1;w=86400');
    expect(denied.headers["ratelimit"]).toBe(`"daily";r=0;t=${denied.headers["retry-after"]}`);
    expect(Number(denied.headers["retry-after"])).toBeGreaterThan(0);
    expect(denied.body["retry_after"]).toBe(Number(denied.headers["retry-after"]));
    const progress = yield* recordProgress(apiUrl, stringField(first.body, "id"));
    const last = yield* progress.finished;
    yield* progress.close;
    expect(last.phase).toBe("completed");
    expect(yield* postJson(endpoint, { url })).toMatchObject({
      status: 200,
      body: { id: first.body["id"] },
    });
  }),
);
