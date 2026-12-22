/**
 * The audit program of the container on the in-memory fixture sites: the
 * same network that the stack lane uses, with the real checkers.
 */
import { describe, expect, it } from "@effect/vitest";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import {
  PageStepWire,
  pageStepRefusal,
  PreparedWire,
  preparedRefusal,
} from "@isagentready/site-audits/engine";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { AuditRunnerAnswer } from "../src/audit/protocol.ts";
import { makeAuditRunner } from "../src/audit/runner.ts";
import { fetcherLayers } from "../src/transport/fetcherLayers.ts";

const network = fetcherLayers(true).layer;

const input = {
  url: "http://audit.fixture.test/",
  maxPages: 10,
  version: methodologyVersion,
  timeoutMillis: 600_000,
};

const valueOf = (answer: AuditRunnerAnswer): unknown =>
  answer._tag === "Done" ? answer.value : answer;

describe("the audit runner", () => {
  it.effect(
    "prepares the crawl of a fixture site and scans its pages one step at a time",
    () =>
      Effect.gen(function* () {
        const runner = yield* makeAuditRunner();
        const prepared = yield* Schema.decodeUnknownEffect(PreparedWire)(
          valueOf(yield* runner.prepare(input)),
        );
        expect(preparedRefusal(input, prepared)).toBeNull();
        if (prepared.kind !== "crawl") {
          return yield* Effect.die("expected a crawl");
        }
        expect(prepared.crawl.robotsState).toBe("available");
        let crawl = prepared.crawl;
        const pages: Array<{ readonly url: string; readonly status: string }> = [];
        for (let step = 0; step < 10; step += 1) {
          const answer = yield* runner.nextPage({ context: prepared.context, crawl });
          const next = yield* Schema.decodeUnknownEffect(PageStepWire)(valueOf(answer));
          expect(pageStepRefusal(crawl, next)).toBeNull();
          crawl = next.crawl;
          if (next.page !== null) {
            pages.push({ url: next.page.url, status: next.page.status });
          }
          if (next.done) {
            break;
          }
        }
        expect(pages).toContainEqual({
          url: "http://audit.fixture.test/private/report",
          status: "blocked",
        });
        expect(pages).toContainEqual({
          url: "http://audit.fixture.test/guide",
          status: "completed",
        });
        expect(pages).toContainEqual({
          url: "http://audit.fixture.test/contact",
          status: "completed",
        });
        // Discovery keeps the site origin: no other host and no script link.
        expect(
          Arr.every(crawl.seen, (url) => Str.startsWith("http://audit.fixture.test/")(url)),
        ).toBe(true);
      }).pipe(Effect.provide(network)),
    60_000,
  );

  it.effect("refuses an order URL that is not an audit target", () =>
    Effect.gen(function* () {
      const runner = yield* makeAuditRunner();
      const answer = yield* runner.prepare({ ...input, url: "http://audit.fixture.test/?q=1" });
      expect(answer).toEqual({ _tag: "InvalidAuditUrl" });
    }).pipe(Effect.provide(network)),
  );

  // The paced site waits on the real clock.
  it.live(
    "answers Busy to a second step while one step runs without firing work hooks for Busy",
    () =>
      Effect.gen(function* () {
        const trace: Array<string> = [];
        const runner = yield* makeAuditRunner({
          onWorkStart: Effect.sync(() => {
            trace.push("start");
          }),
          onWorkFinish: Effect.sync(() => {
            trace.push("finish");
          }),
        });
        // The home page of a paced fixture site answers after 3 seconds.
        const paced = { ...input, url: "http://paced-1.fixture.test/" };
        const both = yield* Effect.all([runner.prepare(paced), runner.prepare(paced)], {
          concurrency: 2,
        });
        expect(
          Arr.sort(
            Arr.map(both, (answer) => answer._tag),
            Order.String,
          ),
        ).toEqual(["Busy", "Done"]);
        yield* runner.finish;
        expect(trace).toEqual(["start", "finish"]);
      }).pipe(Effect.provide(network)),
    60_000,
  );
});
