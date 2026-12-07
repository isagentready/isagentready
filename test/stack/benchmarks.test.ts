import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { chromium } from "playwright";
import Stack from "../../alchemy.run.ts";
import { startGate } from "./support/gate.ts";
import { internalHeaders } from "./support/internal.ts";

/**
 * The benchmark research pages (`/:locale/research/state-of-agent-ready-web`
 * and `/:locale/research/state-of-agent-ready-web/:version`) in local workerd:
 * - empty state before any report is published;
 * - published latest report and versioned reports in `en` and `nl`;
 * - 404 for draft and unknown versions;
 * - lazy bar chart and interactive stage tabs in Chromium.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    yield* Test.getWhenReady(`${websiteUrl}/health`);
    return { apiUrl, websiteUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

const send = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(request);
    const html = yield* response.text;
    return { status: response.status, headers: response.headers, html };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orDie,
  );

const page = (path: string) =>
  Effect.flatMap(context, ({ websiteUrl }) => send(HttpClientRequest.get(`${websiteUrl}${path}`)));

const renderedMarkup = Str.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

const SeedResult = Schema.Struct({
  id: Schema.String,
  published_at: Schema.NullOr(Schema.Int),
});

const seedBenchmark = (payload: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const headers = yield* internalHeaders;
    const client = yield* HttpClient.HttpClient;
    const body = HttpBody.jsonUnsafe(payload);
    const response = yield* client.execute(
      HttpClientRequest.post(`${apiUrl}/internal/test/benchmarks`).pipe(
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.setBody(body),
      ),
    );
    expect(response.status).toBe(200);
    return yield* Schema.decodeUnknownEffect(SeedResult)(yield* response.json);
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);

const sampleSnapshot = (version: string): Readonly<Record<string, unknown>> => ({
  schema_version: "1",
  cohort_version: `${version}-cohort`,
  report_version: version,
  methodology_version: "2026-08-12",
  profile: "ai_search_visibility",
  analysis_version: "1",
  selection_cutoff: "2026-07-01T00:00:00Z",
  sampling: {
    selection_algorithm_version: "sha256-domain-seed-v1",
    frame_definition: { frame: "eligible_previously_submitted_public_sites" },
    frame_counts: {
      tech: { requested: 50, actual: 48, eligible: 120 },
    },
  },
  denominators: { cohort: 48, completed: 42 },
  attrition: {
    completed: 42,
    failed: 6,
    reasons: { scan_failed: 6 },
  },
  profile_scores: { bins: { "0-19": 4, "60-79": 22, "80-100": 16 } },
  stable_checkpoints: {
    "1.1": {
      denominator: 4,
      statuses: { pass: 3, partial: 0, fail: 1, skip: 0 },
      rates: { pass: 0.75, partial: 0, fail: 0.25, skip: 0 },
    },
    "4.3": {
      denominator: 4,
      statuses: { pass: 1, partial: 0, fail: 3, skip: 0 },
      rates: { pass: 0.25, partial: 0, fail: 0.75, skip: 0 },
    },
  },
  limitations: ["self_selection", "rescan_attrition", "fixed_sample_not_whole_web"],
});

test(
  "renders empty state before publication, then published latest and versioned reports in en and nl, and 404 for draft or unknown",
  Effect.gen(function* () {
    const emptyEn = yield* page("/en/research/state-of-agent-ready-web");
    expect(emptyEn.status).toBe(200);
    expect(emptyEn.html).toContain("State of the Agent-Ready Web");
    expect(emptyEn.html).toContain("Research report coming soon");
    expect(emptyEn.html).toContain('href="/en/rankings"');

    const emptyNl = yield* page("/nl/research/state-of-agent-ready-web");
    expect(emptyNl.status).toBe(200);
    expect(emptyNl.html).toContain("Staat van het agentklare web");

    const first = yield* seedBenchmark({
      version: "2026-h1-public-v1",
      cohort_version: "2026-h1-public-v1-cohort",
      methodology_version: "2026-08-12",
      profile: "ai_search_visibility",
      analysis_version: "1",
      status: "published",
      actual_window_start: 1_783_036_800_000,
      actual_window_end: 1_783_040_400_000,
      snapshot: sampleSnapshot("2026-h1-public-v1"),
    });

    yield* Effect.sleep("50 millis");

    const second = yield* seedBenchmark({
      version: "2026-h2-public-v1",
      cohort_version: "2026-h2-public-v1-cohort",
      methodology_version: "2026-08-12",
      profile: "ai_search_visibility",
      analysis_version: "1",
      status: "published",
      actual_window_start: 1_785_628_800_000,
      actual_window_end: 1_785_632_400_000,
      snapshot: sampleSnapshot("2026-h2-public-v1"),
    });
    expect(second.published_at ?? 0).toBeGreaterThan(first.published_at ?? 0);

    yield* seedBenchmark({
      version: "draft-only-v1",
      cohort_version: "draft-only-v1-cohort",
      methodology_version: "2026-08-12",
      profile: "ai_search_visibility",
      analysis_version: "1",
      status: "ready",
      actual_window_start: 1_785_628_800_000,
      actual_window_end: 1_785_632_400_000,
      snapshot: sampleSnapshot("draft-only-v1"),
    });

    const latest = yield* page("/en/research/state-of-agent-ready-web");
    expect(latest.status).toBe(200);
    const latestBody = renderedMarkup(latest.html);
    expect(latestBody).toContain("2026-h2-public-v1");
    expect(latestBody).toContain("/en/research/state-of-agent-ready-web/2026-h2-public-v1");
    expect(latestBody).toContain(
      "Failed and unavailable rescans remain in the cohort denominator.",
    );
    expect(latestBody).toContain("This fixed sample is not an estimate of the whole web.");
    expect(latestBody).not.toContain("fixed_sample_not_whole_web");
    expect(latest.html).toContain('"@type":"Report"');

    const older = yield* page("/en/research/state-of-agent-ready-web/2026-h1-public-v1");
    expect(older.status).toBe(200);
    expect(renderedMarkup(older.html)).toContain("2026-h1-public-v1");

    const nlVersioned = yield* page("/nl/research/state-of-agent-ready-web/2026-h2-public-v1");
    expect(nlVersioned.status).toBe(200);
    const nlBody = renderedMarkup(nlVersioned.html);
    expect(nlBody).toContain("Staat van het agentklare web");
    expect(nlBody).toContain("geen schatting van alle websites");
    expect(nlBody).not.toContain("fixed_sample_not_whole_web");

    const draft = yield* page("/en/research/state-of-agent-ready-web/draft-only-v1");
    expect(draft.status).toBe(404);

    const unknown = yield* page("/en/research/state-of-agent-ready-web/unknown-version");
    expect(unknown.status).toBe(404);

    const { websiteUrl } = yield* context;
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch()),
      (opened) => Effect.promise(() => opened.close()),
    );
    const tab = yield* Effect.promise(() => browser.newPage());
    const problems: Array<string> = [];
    tab.on("pageerror", (error) => problems.push(String(error)));
    tab.on("response", (response) => {
      if (response.status() >= 500) {
        problems.push(`${response.status()} ${response.url()}`);
      }
    });
    yield* Effect.promise(() =>
      tab.goto(`${websiteUrl}/en/research/state-of-agent-ready-web/2026-h2-public-v1`),
    );
    yield* Effect.promise(() => tab.locator("#benchmark-profile-distribution svg").waitFor());
    yield* Effect.promise(() => tab.locator('#research-stage-tabs [data-value="act"]').click());
    yield* Effect.promise(() =>
      tab.locator("#research-stage-tabs-panel-act").waitFor({ state: "visible" }),
    );
    const actText = yield* Effect.promise(() =>
      tab.locator('#research-stage-tabs-panel-act [data-checkpoint-row="4.3"]').textContent(),
    );
    expect(actText).toContain("AR-READ-06");
    expect(problems).toEqual([]);
  }).pipe(Effect.scoped),
  { timeout: 180_000 },
);
