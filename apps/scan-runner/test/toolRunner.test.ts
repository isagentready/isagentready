import { describe, expect, it } from "@effect/vitest";
import { outboundTransportLayer } from "@isagentready/outbound-transport";
import { nodeHttpClientLayer, nodeTcpProbeLayer } from "@isagentready/outbound-transport/node";
import { fetcherLayer } from "@isagentready/scanner/fetcher";
import type { ToolRunOutcome, ToolRunRequest } from "@isagentready/tools/wire";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  fixtureResolverLayer,
  loopback,
  privateHost,
  startFixtureServer,
} from "../src/fixtures/fixtureSites.ts";
import { scannerTransportLayer } from "../src/scan/transportAdapter.ts";
import { makeToolRunner } from "../src/tools/toolRunner.ts";
import { fetcherLayers } from "../src/transport/fetcherLayers.ts";

const caller = { sessionId: "session-1", clientIp: "198.51.100.7" };

// Real TCP on the test machine, with the fixture resolver.
const tcpTransport = outboundTransportLayer.pipe(
  Layer.provide(Layer.mergeAll(nodeHttpClientLayer, fixtureResolverLayer, nodeTcpProbeLayer)),
);
const tcpLayer = fetcherLayer().pipe(
  Layer.provide(scannerTransportLayer({ trustedAddresses: [loopback] })),
  Layer.provideMerge(tcpTransport),
);

const runOn = (port: number, request: (base: string) => ToolRunRequest) =>
  Effect.flatMap(makeToolRunner(), (runner) =>
    runner.run(request(`http://tools.fixture.test:${port}`)),
  ).pipe(Effect.provide(tcpLayer));

const failureOf = (outcome: ToolRunOutcome): unknown =>
  outcome._tag === "Failed" ? outcome.failure : outcome._tag;

describe("makeToolRunner", () => {
  it.live("tests the robots.txt of a fixture site", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const outcome = yield* runOn(port, (base) => ({
          _tag: "RobotsFetch",
          caller,
          url: `${base}/private/page`,
          path: null,
        }));
        expect(outcome._tag).toBe("Robots");
        if (outcome._tag === "Robots") {
          expect(outcome.result.found).toBe(true);
          expect(outcome.result.path).toBe("/private/page");
          expect(outcome.result.target?.host).toBe("tools.fixture.test");
          const gpt = Arr.findFirst(
            outcome.result.verdicts,
            (verdict) => verdict.agent === "GPTBot",
          );
          expect(Option.getOrNull(gpt)).toEqual({
            agent: "GPTBot",
            group: "GPTBot",
            access: "disallow",
            rule: { directive: "disallow", pattern: "/private" },
          });
          expect(outcome.stats.rss_bytes).toBeGreaterThan(0);
        }
      }),
    ),
  );

  // In memory, so the sitemap URL of robots.txt has the origin of the site (no test port).
  it.live("drafts an llms.txt from the home page and the sitemap", () =>
    Effect.gen(function* () {
      const runner = yield* makeToolRunner();
      const outcome = yield* runner.run({
        _tag: "LlmsDraft",
        caller,
        url: "http://tools.fixture.test",
        pagesLabel: "Pages",
      });
      expect(outcome._tag).toBe("Llms");
      if (outcome._tag === "Llms") {
        expect(outcome.result.fields.name).toBe("Tools Fixture Shop");
        expect(outcome.result.fields.summary).toBe("A local fixture site for the free tools.");
        expect(outcome.result.sitemapUrl).toBe("http://tools.fixture.test/sitemap.xml");
        // The sitemap lists three pages; the draft leaves out the home page.
        expect(outcome.result.linkCount).toBe(2);
        expect(outcome.result.existing).toBeNull();
      }
    }).pipe(Effect.provide(fetcherLayers(true).layer)),
  );

  it.live("validates the JSON-LD of a fixture page", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const outcome = yield* runOn(port, (base) => ({
          _tag: "StructuredDataFetch",
          caller,
          url: base,
        }));
        expect(outcome._tag).toBe("StructuredData");
        if (outcome._tag === "StructuredData") {
          const statuses = Arr.map(outcome.result.report.blocks, (block) => block.status);
          expect(statuses).toEqual(["ok", "ok", "invalid_json"]);
          expect(outcome.result.report.types).toEqual(["Organization", "Product"]);
        }
      }),
    ),
  );

  it.live("gives each failure of the site as a value", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const run = (request: ToolRunRequest) =>
          Effect.map(
            Effect.flatMap(makeToolRunner(), (runner) => runner.run(request)),
            failureOf,
          ).pipe(Effect.provide(tcpLayer));
        const robots = (host: string) =>
          run({ _tag: "RobotsFetch", caller, url: `http://${host}:${port}`, path: null });
        expect(yield* robots("status.fixture.test")).toEqual({
          _tag: "RobotsServerError",
          status: 503,
        });
        // The address policy refuses the private address before a connection.
        expect(yield* robots(privateHost)).toEqual({ _tag: "Unreachable" });
        // A body over 2 MB is a fetch error, as the Elixir fetcher reported it.
        expect(yield* robots("large.fixture.test")).toEqual({ _tag: "Unreachable" });
        expect(yield* robots("missing.fixture.test")).toEqual({ _tag: "Unreachable" });
        expect(
          yield* run({ _tag: "StructuredDataFetch", caller, url: `http://localhost:${port}/` }),
        ).toEqual({ _tag: "InvalidTarget" });
        expect(
          yield* run({
            _tag: "StructuredDataFetch",
            caller,
            url: `http://status.fixture.test:${port}/feed`,
          }),
        ).toEqual({ _tag: "NotHtml" });
      }),
    ),
  );

  it.live("answers Busy to a second run while one runs without firing work hooks for Busy", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const port = yield* startFixtureServer(0);
        const trace: Array<string> = [];
        const runner = yield* makeToolRunner({
          onWorkStart: Effect.sync(() => {
            trace.push("start");
          }),
          onWorkFinish: Effect.sync(() => {
            trace.push("finish");
          }),
        });
        const first = yield* Effect.forkChild(
          runner.run({
            _tag: "StructuredDataFetch",
            caller,
            url: `http://slow.fixture.test:${port}/`,
          }),
        );
        yield* Effect.sleep("200 millis");
        const second = yield* runner.run({
          _tag: "RobotsFetch",
          caller,
          url: `http://tools.fixture.test:${port}`,
          path: null,
        });
        expect(second).toEqual({ _tag: "Busy" });
        expect(trace).toEqual(["start"]);
        yield* Fiber.interrupt(first);
        yield* runner.finish;
        expect(trace).toEqual(["start", "finish"]);
      }).pipe(Effect.provide(tcpLayer)),
    ),
  );

  it.live("runs a tool on the in-memory fixture sites of the stack lane", () =>
    Effect.gen(function* () {
      const runner = yield* makeToolRunner();
      const outcome = yield* runner.run({
        _tag: "RobotsFetch",
        caller,
        url: "hostile.fixture.test",
        path: "/",
      });
      expect(outcome._tag).toBe("Robots");
      const refused = yield* runner.run({
        _tag: "RobotsFetch",
        caller,
        url: privateHost,
        path: null,
      });
      expect(failureOf(refused)).toEqual({ _tag: "Unreachable" });
    }).pipe(Effect.provide(fetcherLayers(true).layer)),
  );
});
