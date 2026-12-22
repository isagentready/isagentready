/**
 * The requests of one audit run to the audited site. A site-level resource
 * (robots.txt, a sitemap, llms.txt, a well-known file) is fetched once per
 * run, not once per page; a crawl page is fetched for its own step.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import type { Checker } from "@isagentready/scanner/checker";
import { Fetcher } from "@isagentready/scanner/fetcher";
import { defaultCheckers } from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { ownerHash } from "../src/Access.ts";
import { localAuditEngine } from "../src/AuditEngine.ts";
import { auditStep, claimAuditRun, memoryReportStore, type StepOutcome } from "../src/Runs.ts";
import { auditLayer, firstAttempt } from "./support/layers.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const text = (body: string) => ({ body, contentType: "text/plain" });

/** A site of five pages with the site-level resources that the checkers read. */
const routes: Routes = {
  "https://example.com/": html(
    '<a href="/one">one</a> <a href="/two">two</a> <a href="/three">three</a> <a href="/four">four</a>',
  ),
  "https://example.com/one": html('<a href="/">home</a>'),
  "https://example.com/two": html('<a href="/">home</a>'),
  "https://example.com/three": html('<a href="/">home</a>'),
  "https://example.com/four": html('<a href="/">home</a>'),
  "https://example.com/robots.txt": text(
    "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n",
  ),
  "https://example.com/sitemap.xml": {
    body: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/one</loc></url></urlset>',
    contentType: "application/xml",
  },
  "https://example.com/llms.txt": text("# Example\n"),
};

const siteLevel = [
  "https://example.com/robots.txt",
  "https://example.com/llms.txt",
  "https://example.com/.well-known/agents.json",
  "https://example.com/sitemap.xml",
];

/** A checker that reads the site-level resources on each page, as the real checkers do. */
const siteChecker: Checker = {
  category: "discovery",
  check: (input) =>
    Effect.gen(function* () {
      const fetcher = yield* Fetcher;
      yield* Effect.ignore(fetcher.fetchText(siteLevel[0] ?? ""));
      yield* Effect.ignore(fetcher.fetchText(siteLevel[1] ?? ""));
      yield* Effect.ignore(fetcher.fetchJson(siteLevel[2] ?? ""));
      yield* Effect.ignore(fetcher.fetchText(siteLevel[3] ?? ""));
      yield* Effect.ignore(fetcher.fetchPage("https://example.com/"));
      const fake = fakeCheckers[0];
      return yield* fake === undefined ? Effect.die("no fake checker") : fake.check(input);
    }),
};

const purchase = Effect.gen(function* () {
  const audits = yield* SiteAudits;
  const order = yield* audits.createOrder({
    url: "https://example.com/",
    ownerHash: yield* ownerHash(Str.repeat("q", 48)),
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

/** Runs one audit to its end with the given checkers, and counts the requests per URL. */
const auditRequests = (checkers: ReadonlyArray<Checker>) =>
  Effect.gen(function* () {
    const network = makeNetwork(routes);
    const layer = Layer.mergeAll(
      auditLayer(),
      memoryReportStore,
      localAuditEngine({ checkers, trainingExposure: fakeTraining }).pipe(
        Layer.provide(network.layer),
      ),
    );
    const outcome = yield* Effect.gen(function* () {
      const runId = yield* purchase;
      yield* claimAuditRun(runId, 1, 0);
      for (let step = 0; step < 20; step += 1) {
        const result: StepOutcome = yield* auditStep(firstAttempt(runId));
        if (result.kind !== "continue") {
          return result;
        }
      }
      return { kind: "stop", reason: "too_many_steps" } as const;
    }).pipe(Effect.provide(layer));
    const counts = new Map<string, number>();
    for (const url of network.requests) {
      counts.set(url, (counts.get(url) ?? 0) + 1);
    }
    return { outcome, counts, total: network.requests.length };
  });

const pageUrls: ReadonlySet<string> = new Set([
  "https://example.com/",
  "https://example.com/one",
  "https://example.com/two",
  "https://example.com/three",
  "https://example.com/four",
]);

describe("the requests of one audit run", () => {
  it.effect("fetches each site-level resource once, and each crawl page for its own step", () =>
    Effect.gen(function* () {
      const { outcome, counts } = yield* auditRequests([siteChecker, ...fakeCheckers.slice(1)]);
      expect(outcome).toEqual({ kind: "finished", status: "completed" });
      for (const url of siteLevel) {
        expect([url, counts.get(url) ?? 0]).toEqual([url, 1]);
      }
      // The first page: the first step reads it once, and its page step once more.
      expect(counts.get("https://example.com/")).toBe(2);
      for (const page of ["one", "two", "three", "four"]) {
        expect(counts.get(`https://example.com/${page}`)).toBe(1);
      }
    }),
  );

  it.effect("keeps every site-level URL of the real checkers to one request per run", () =>
    Effect.gen(function* () {
      const { outcome, counts, total } = yield* auditRequests(defaultCheckers);
      expect(outcome.kind).toBe("finished");
      const repeated = Arr.filter(
        [...counts.entries()],
        ([url, count]) => count > (url === "https://example.com/" ? 2 : 1) && !pageUrls.has(url),
      );
      // Measured on 2026-12-02: 187 requests before the run cache, 56 with it, for 49 URLs.
      expect([total, counts.size]).toEqual([56, 49]);
      expect(repeated).toEqual([]);
    }),
  );
});
