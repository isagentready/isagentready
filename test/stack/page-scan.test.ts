import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import Stack from "../../alchemy.run.ts";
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
 * The pipeline of a page scan, from the start to the stored document, in local
 * workerd and Docker, through the public endpoints. The lane sets
 * `PAGE_SCANS_ENABLED`.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    return { apiUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.ensuring(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

const stringField = (body: Readonly<Record<string, unknown>>, key: string): string => {
  const value = body[key];
  expect(typeof value).toBe("string");
  return typeof value === "string" ? value : "";
};

const startPageScan = (apiUrl: string, url: string) =>
  Effect.gen(function* () {
    const created = yield* postJson(`${apiUrl}/api/v2/page-scans`, { url });
    expect(created).toMatchObject({ status: 202, body: { status: "pending" } });
    return {
      id: stringField(created.body, "id"),
      token: stringField(created.body, "cancel_token"),
    };
  });

/** The last progress state of a page scan, and its public answer. */
const pageScanEnd = (apiUrl: string, id: string) =>
  Effect.gen(function* () {
    const progress = yield* recordProgress(apiUrl, id);
    const last = yield* progress.finished;
    yield* progress.close;
    const { body, status } = yield* request("GET", `${apiUrl}/api/v2/page-scans/${id}`);
    expect(status).toBe(200);
    return { last, body };
  });

test(
  "a page scan runs to a stored page document, and its host has no site scan and no ranking",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const { id } = yield* startPageScan(apiUrl, "http://docs.fixture.test/docs/start?token=x");
    const { body, last } = yield* pageScanEnd(apiUrl, id);
    expect(last).toMatchObject({ phase: "completed", error: null });
    expect(body).toMatchObject({
      schema_version: "page-1",
      id,
      status: "completed",
      target: {
        url: "http://docs.fixture.test/docs/start",
        domain: "docs.fixture.test",
        path: "/docs/start",
      },
      outcome: { status: "scored" },
      page_score: null,
      site: null,
    });
    const query = `url=${encodeURIComponent("http://docs.fixture.test/docs/start")}`;
    const newest = yield* request("GET", `${apiUrl}/api/v2/page-scans/latest?${query}`);
    expect(newest).toMatchObject({ status: 200, body: { id } });
    const recent = yield* postJson(`${apiUrl}/api/v2/page-scans`, {
      url: "http://docs.fixture.test/docs/start",
    });
    expect(recent).toMatchObject({ status: 200, body: { id, status: "completed" } });
    expect((yield* getScan(apiUrl, "docs.fixture.test")).status).toBe(404);
    const rankings = yield* request("GET", `${apiUrl}/api/v2/rankings?search=docs.fixture.test`);
    expect(rankings).toMatchObject({ status: 200, body: { total: 0 } });
  }),
);

test(
  "a blocked page completes without a page score",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const { id } = yield* startPageScan(apiUrl, "http://docs.fixture.test/docs/blocked");
    const { body } = yield* pageScanEnd(apiUrl, id);
    expect(body).toMatchObject({
      status: "completed",
      outcome: { status: "not_measurable" },
      page_score: null,
    });
  }),
);

test(
  "a page of a host that does not resolve fails",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const { id } = yield* startPageScan(apiUrl, "http://missing.fixture.test/docs");
    const { body, last } = yield* pageScanEnd(apiUrl, id);
    expect(last).toMatchObject({
      phase: "failed",
      error: "Domain not found. Check if the URL is correct.",
    });
    expect(body).toMatchObject({
      status: "failed",
      message: "Domain not found. Check if the URL is correct.",
    });
  }),
);

test(
  "a page scan that runs past the deadline is stopped from outside and fails",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const { id } = yield* startPageScan(apiUrl, "http://docs.fixture.test/docs/slow");
    const { last } = yield* pageScanEnd(apiUrl, id);
    expect(last).toMatchObject({
      phase: "failed",
      error: "The scan took too long and was stopped. Try again later.",
    });
  }),
);

test(
  "the public cancel endpoint cancels a page scan with its token",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const { id, token } = yield* startPageScan(apiUrl, "http://slow.fixture.test/");
    expect((yield* cancelScan(apiUrl, id, "")).status).toBe(401);
    const canceled = yield* cancelScan(apiUrl, id, token);
    expect(canceled).toMatchObject({ status: 200, body: { id, status: "canceled" } });
    expect((yield* cancelScan(apiUrl, id, token)).status).toBe(409);
    const { body, last } = yield* pageScanEnd(apiUrl, id);
    expect(last.phase).toBe("canceled");
    expect(body).toMatchObject({ id, status: "canceled" });
  }),
);

test(
  "a site scan and a page scan of one website at the same time both complete",
  Effect.gen(function* () {
    const { apiUrl } = yield* context;
    const [site, page] = yield* Effect.all(
      [
        postScan(apiUrl, "http://site-901.fixture.test/"),
        startPageScan(apiUrl, "http://site-901.fixture.test/"),
      ],
      { concurrency: 2 },
    );
    expect(site.status).toBe(202);
    const [result, end] = yield* Effect.all(
      [waitForResult(apiUrl, "site-901.fixture.test"), pageScanEnd(apiUrl, page.id)],
      { concurrency: 2 },
    );
    expect(result).toMatchObject({ status: 200, body: { id: site.body["id"] } });
    expect(result.body["overall_score"]).toBeTypeOf("number");
    expect(end.body).toMatchObject({ status: "completed", outcome: { status: "scored" } });
  }),
);
