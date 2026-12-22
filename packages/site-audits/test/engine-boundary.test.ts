/**
 * The boundary between the Worker and the audit runner: the wire schemas,
 * the bound checks of a runner answer, and the skip of a page that stops
 * the runner.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { ownerHash } from "../src/Access.ts";
import {
  AuditEngine,
  localAuditEngine,
  PageStepWire,
  pageStepRefusal,
  PreparedWire,
  preparedRefusal,
} from "../src/AuditEngine.ts";
import type { CrawlState } from "../src/Crawler.ts";
import { type PageStep, skipNextPage } from "../src/Engine.ts";
import { auditStep, claimAuditRun, memoryReportStore, skipAuditPage } from "../src/Runs.ts";
import { auditLayer, firstAttempt } from "./support/layers.ts";
import { fakeCheckers, fakeTraining, makeNetwork } from "./support/network.ts";

const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const routes = {
  "https://example.com/": html('<a href="/one">one</a><a href="/two">two</a>'),
  "https://example.com/one": html("<p>one</p>"),
  "https://example.com/two": html("<p>two</p>"),
  "https://blocked.example/robots.txt": {
    body: "User-agent: *\nDisallow: /",
    contentType: "text/plain",
  },
};

const layer = Layer.mergeAll(
  auditLayer(),
  memoryReportStore,
  localAuditEngine(scanOptions).pipe(Layer.provideMerge(makeNetwork(routes).layer)),
);

const crawl: CrawlState = {
  target: "https://example.com/",
  limit: 10,
  discoveredLimit: 50,
  queue: ["https://example.com/one"],
  seen: ["https://example.com/", "https://example.com/one"],
  rules: [],
  robotsState: "missing",
  reasons: [],
  truncated: false,
  scanned: 1,
  failed: 0,
  blocked: 0,
  sitemapCount: 0,
  excluded: 0,
};

const purchase = Effect.gen(function* () {
  const audits = yield* SiteAudits;
  const order = yield* audits.createOrder({
    url: "https://example.com/",
    ownerHash: yield* ownerHash(Str.repeat("b", 48)),
    plan: "standard",
    amountCents: 3900,
    currency: "eur",
    maxPages: 100,
  });
  yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/1");
  const event = yield* audits.applyEvent({
    kind: "paid",
    eventId: `evt_${order.id}`,
    checkoutId: `cs_${order.id}`,
    paymentIntentId: `pi_${order.id}`,
  });
  return Option.getOrThrow(event.run).id;
});

const Json = Schema.fromJsonString(Schema.Unknown);

/** The value after the JSON text that crosses the RPC boundary, decoded with `schema`. */
const jsonRoundTrip = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown,
) =>
  Effect.flatMap(
    Effect.flatMap(Schema.encodeEffect(Json)(value), Schema.decodeEffect(Json)),
    Schema.decodeUnknownEffect(schema),
  );

describe("the wire of the audit runner", () => {
  it.effect("decodes a prepared crawl and a page step after a JSON round trip", () =>
    Effect.gen(function* () {
      const engine = yield* AuditEngine;
      const input = {
        url: "https://example.com/",
        maxPages: 10,
        version: "2026-10-30",
        timeoutMillis: 60_000,
      };
      const prepared = yield* engine.prepare(input);
      expect(yield* jsonRoundTrip(PreparedWire, prepared)).toEqual(prepared);
      expect(preparedRefusal(input, prepared)).toBeNull();
      if (prepared.kind !== "crawl") {
        return yield* Effect.die("expected a crawl");
      }
      const step = yield* engine.nextPage({ context: prepared.context, crawl: prepared.crawl });
      expect(yield* jsonRoundTrip(PageStepWire, step)).toEqual(step);
      expect(pageStepRefusal(prepared.crawl, step)).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("decodes the failed report of an audit that cannot start", () =>
    Effect.gen(function* () {
      const input = {
        url: "https://blocked.example/",
        maxPages: 10,
        version: "2026-10-30",
        timeoutMillis: 60_000,
      };
      const prepared = yield* (yield* AuditEngine).prepare(input);
      expect(prepared.kind).toBe("failed");
      expect(yield* jsonRoundTrip(PreparedWire, prepared)).toEqual(prepared);
      expect(preparedRefusal(input, prepared)).toBeNull();
    }).pipe(Effect.provide(layer)),
  );
});

describe("the bound checks of a runner answer", () => {
  const input = {
    url: "https://example.com/",
    maxPages: 10,
    version: "2026-10-30",
    timeoutMillis: 60_000,
  };
  const context = {
    requested: input.url,
    target: crawl.target,
    version: input.version,
    deadline: 1,
    limit: 10,
  };
  const fresh: CrawlState = { ...crawl, scanned: 0, queue: crawl.seen };

  it("refuses a first step that raises the page limit or starts with pages", () => {
    expect(preparedRefusal(input, { kind: "crawl", context, crawl: fresh })).toBeNull();
    expect(
      preparedRefusal(input, {
        kind: "crawl",
        context: { ...context, limit: 5000 },
        crawl: { ...fresh, limit: 5000, discoveredLimit: 25_000 },
      }),
    ).toBe("crawl_out_of_bounds");
    expect(
      preparedRefusal(input, { kind: "crawl", context, crawl: { ...fresh, scanned: 1 } }),
    ).toBe("crawl_out_of_bounds");
    expect(
      preparedRefusal(input, {
        kind: "crawl",
        context,
        crawl: { ...fresh, seen: [...fresh.seen, "http://127.0.0.1/admin"] },
      }),
    ).toBe("crawl_out_of_bounds");
  });

  it("refuses a page step that changes a bound, drops a URL or counts two pages", () => {
    const valid = skipNextPage(crawl, "page_timeout");
    expect(pageStepRefusal(crawl, valid)).toBeNull();
    const changed = (patch: Partial<CrawlState>, page = valid.page): PageStep => ({
      ...valid,
      page,
      crawl: { ...valid.crawl, ...patch },
    });
    expect(pageStepRefusal(crawl, changed({ limit: 500 }))).toBe("page_step_out_of_bounds");
    expect(pageStepRefusal(crawl, changed({ seen: ["https://example.com/other"] }))).toBe(
      "page_step_out_of_bounds",
    );
    expect(pageStepRefusal(crawl, changed({ failed: 2 }))).toBe("page_step_out_of_bounds");
    expect(pageStepRefusal(crawl, changed({ robotsState: "unavailable" }))).toBe(
      "page_step_out_of_bounds",
    );
    const ruled = { ...crawl, rules: [["disallow", "/private/"] as const] };
    const skipped = skipNextPage(ruled, "page_timeout");
    expect(pageStepRefusal(ruled, skipped)).toBeNull();
    expect(
      pageStepRefusal(ruled, { ...skipped, crawl: { ...skipped.crawl, rules: [["allow", "/"]] } }),
    ).toBe("page_step_out_of_bounds");
    expect(
      pageStepRefusal(
        crawl,
        changed({}, valid.page === null ? null : { ...valid.page, url: "https://example.com/x" }),
      ),
    ).toBe("page_step_out_of_bounds");
    expect(
      pageStepRefusal(
        crawl,
        changed({ seen: [...crawl.seen, `https://example.com/${Str.repeat("a", 2100)}`] }),
      ),
    ).toBe("page_step_out_of_bounds");
  });
});

describe("a page that stops the runner", () => {
  it.effect("is recorded as failed, and the crawl continues", () =>
    Effect.gen(function* () {
      const id = yield* purchase;
      yield* claimAuditRun(id, 1, 0);
      expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "continue" });
      expect(yield* skipAuditPage(firstAttempt(id), "runner_stopped")).toEqual({
        kind: "continue",
      });
      const pages = yield* (yield* SiteAudits).crawlPages(id, 0);
      expect(pages[0]).toMatchObject({
        url: "https://example.com/",
        status: "failed",
        error: "runner_stopped",
      });
      // The skipped page was the only known URL, so the crawl ends without a scanned page.
      expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "finished", status: "failed" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails the run when the first step stops the runner", () =>
    Effect.gen(function* () {
      const id = yield* purchase;
      yield* claimAuditRun(id, 1, 0);
      expect(yield* skipAuditPage(firstAttempt(id), "runner_stopped")).toEqual({
        kind: "finished",
        status: "failed",
      });
      const run = Option.getOrThrow(yield* (yield* SiteAudits).getRunWithOrder(id)).run;
      expect(run.status).toBe("failed");
    }).pipe(Effect.provide(layer)),
  );
});
