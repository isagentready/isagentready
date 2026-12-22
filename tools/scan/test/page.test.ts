/** `pnpm scan --page`: the page score of one URL, on the replay of the fixture site. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { TransportError } from "@isagentready/outbound-transport/errors";
import { nodeOutboundTransportLayer } from "@isagentready/outbound-transport/node";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import type { PageScanResult } from "@isagentready/scanner/scanner";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { scanCommand } from "../src/command.ts";
import { pageSummaryLines } from "../src/summary.ts";
import { runFixtureScan } from "./support/fixture-scan.ts";

const PageResult = Schema.fromJsonString(
  Schema.Struct({
    target: Schema.Literal("page"),
    score: Schema.Struct({
      page_score: Schema.NullOr(Schema.Finite),
      outcome: Schema.Struct({ status: Schema.String }),
    }),
    categories: Schema.Array(
      Schema.Struct({ checkpoints: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    ),
  }),
);
const decodeResult = Schema.decodeUnknownEffect(PageResult);

const printed = Effect.map(TestConsole.logLines, (lines) => Arr.join(Arr.map(lines, String), "\n"));

const result = (outcome: PageScanResult["score"]["outcome"]): PageScanResult => ({
  target: "page",
  url: "https://example.com/docs",
  final_url: "https://example.com/docs/?code=private#part",
  methodology_version: "2027-01",
  score: {
    methodology_version: "2027-01",
    outcome,
    page_score: null,
    categories: [],
    checkpoints: [],
    diagnostics: [],
    surfaces: ["website"],
  },
  categories: [],
  training_exposure: null,
  waf_info: { detected: false },
});

describe("pnpm scan --page", () => {
  it.effect(
    "prints the page score and the categories of the page, without a grade",
    () =>
      Effect.gen(function* () {
        yield* runFixtureScan(["--page"]);
        const text = yield* printed;
        expect(text).toMatch(/^Page score: \d+\n/);
        expect(text).toMatch(/^Category access_discovery: \d+%$/m);
        expect(text).toMatch(/^Category readable_content: \d+%$/m);
        expect(text).not.toContain("agent_interfaces");
        expect(text).not.toContain("Overall");
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "gives the page result with --json and --out, with page checkpoints only",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const out = path.join(yield* fs.makeTempDirectoryScoped(), "page.json");
        yield* runFixtureScan(["--page", "--json"]);
        yield* runFixtureScan(["--page", "--out", out]);
        const pageIds = Arr.flatMap(version202701.checkpoints, ({ id, scope }) =>
          scope === "page" ? [id] : [],
        );
        const [json = ""] = yield* TestConsole.logLines;
        for (const text of [json, yield* fs.readFileString(out)]) {
          const page = yield* decodeResult(text);
          expect(page.score.outcome.status).toBe("scored");
          const ids = Arr.flatMap(page.categories, ({ checkpoints }) =>
            Arr.map(checkpoints, ({ id }) => id),
          );
          expect(ids.length).toBeGreaterThan(0);
          expect(Arr.difference(ids, pageIds)).toStrictEqual([]);
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect("refuses a grade, and a methodology without a page score", () =>
    Effect.gen(function* () {
      expect(yield* runFixtureScan(["--page", "--min-grade", "F"]).pipe(Effect.flip)).toMatchObject(
        {
          message: "A page score has no grade, so --page does not accept --min-grade.",
        },
      );
      expect(
        yield* runFixtureScan(["--page", "--methodology", "2026-10-30"]).pipe(Effect.flip),
      ).toMatchObject({
        message: expect.stringMatching(/^Methodology 2026-10-30 has no page score\.$/),
      });
      expect(yield* printed).toBe("");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("prints the URL of a failed scan without its query", () =>
    Effect.gen(function* () {
      const failing = Layer.effect(
        OutboundTransport,
        Effect.map(OutboundTransport, (transport) =>
          OutboundTransport.of({
            ...transport,
            validateUrl: () => Effect.void,
            request: () => Effect.fail(new TransportError({ reason: "nxdomain" })),
          }),
        ),
      ).pipe(Layer.provide(nodeOutboundTransportLayer));
      const failure = yield* Command.runWith(scanCommand(failing), { version: "1.0.0" })([
        "https://example.invalid/docs?code=private#part",
        "--page",
      ]).pipe(Effect.flip);
      expect(failure).toMatchObject({
        message: "Scan failed for https://example.invalid/docs: {:fetch_failed, nxdomain}",
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("prints the outcome with its reason when the page has no score, and the final URL without its query", () => {
    expect(
      pageSummaryLines(result({ status: "not_measurable", reason: "access_error" })),
    ).toStrictEqual([
      "Page score: not_measurable (access_error)",
      "Redirected to https://example.com/docs/",
    ]);
  });
});
