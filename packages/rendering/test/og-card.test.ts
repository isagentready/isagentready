import { describe, expect, it } from "@effect/vitest";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import { beforeAll } from "vite-plus/test";
import { ogFontBytes } from "../src/fonts.ts";
import { isPng } from "../src/keys.ts";
import { ogCardSvg, ogModel } from "../src/og-card.ts";
import { OG_PIXEL_HEIGHT, OG_PIXEL_WIDTH } from "../src/og-panel.ts";
import { ogPng } from "../src/og-png.ts";
import { hasHiddenCharacters, markupShape, outside, strayAngles } from "./support/markup.ts";
import {
  completeCurrentScan,
  HOSTILE_VALUES,
  hostileReport,
  reportScan,
  v3,
} from "./support/reports.ts";
import { dataUriBytes } from "./support/data-uri.ts";
import { englishTexts } from "./support/texts.ts";

const fonts = ogFontBytes();

beforeAll(() => initWasm(dataUriBytes(resvgWasm)));

const ALLOWED_TAGS = [
  "svg",
  "defs",
  "radialgradient",
  "lineargradient",
  "stop",
  "ellipse",
  "path",
  "rect",
  "g",
  "polygon",
  "line",
  "circle",
  "text",
  "tspan",
];

/** The width and height of a PNG from its IHDR chunk. */
const pngSize = (png: Uint8Array): { readonly width: number; readonly height: number } => {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

describe("ogModel", () => {
  it("reads the domain, the score, the grade and the date", () => {
    const report = v3(completeCurrentScan(), "example.com");
    expect(ogModel(report)).toEqual({
      domain: "example.com",
      result: { score: 100, grade: "A+" },
      scannedAt: report.scanned_at,
      headlineCategory: null,
    });
  });

  it("has no score when the grade is missing", () => {
    const model = ogModel({ ...v3(reportScan()), letter_grade: null });
    expect(model.result).toBeNull();
  });
});

/** The texts of the card, in order. */
const textsOf = (svg: string): ReadonlyArray<string> =>
  Arr.map(
    Arr.fromIterable(Str.matchAll(/<text[^>]*>([^<]*)<\/text>/g)(svg)),
    (match) => match[1] ?? "",
  );

describe("ogCardSvg", () => {
  const report = {
    ...v3(completeCurrentScan(), "example.com"),
    scanned_at: "2026-11-02T10:00:00Z",
  };

  it("shows the date and the method of an older report next to its grade", () => {
    const svg = ogCardSvg(ogModel(report, { score: 64, grade: "C" }), englishTexts);
    expect(textsOf(svg)).toEqual([
      "IsAgentReady.com",
      "example.com",
      "Older report of November 2, 2026.",
      "Its score uses the earlier method.",
      "Grade C",
      "64",
      "out of 100",
    ]);
    expect(svg).toContain('height="630" fill="#8A5306"');
  });

  it("keeps the longest Dutch date and the note on two lines", () => {
    const svg = ogCardSvg(ogModel({ ...report, scanned_at: "2026-09-28T10:00:00Z" }), {
      ...englishTexts,
      locale: "nl",
      ogCard: {
        ...englishTexts.ogCard,
        olderReport: (date) => `Ouder rapport van ${date}.`,
        earlierMethod: "De score gebruikt de vorige methode.",
      },
    });
    expect(textsOf(svg)).toEqual(
      expect.arrayContaining([
        "Ouder rapport van 28 september 2026.",
        "De score gebruikt de vorige methode.",
      ]),
    );
  });

  it("leaves the date out when the report has none", () => {
    const svg = ogCardSvg(ogModel({ ...report, scanned_at: null }), englishTexts);
    expect(textsOf(svg)).toContain("Its score uses the earlier method.");
    expect(svg).not.toContain("Older report of");
  });

  it("names the category on the card of WebMCP Audit", () => {
    const svg = ogCardSvg(
      ogModel(report, { score: 81, grade: "B", category: "Agent protocols" }),
      englishTexts,
    );
    expect(textsOf(svg)).toEqual(
      expect.arrayContaining(["WebMCP Audit", "81", "Agent protocols,", "out of 100"]),
    );
  });

  it("shows no score and no note on the method without a score", () => {
    const svg = ogCardSvg(ogModel(report, { score: null, grade: null }), englishTexts);
    expect(textsOf(svg)).toEqual([
      "IsAgentReady.com",
      "example.com",
      "Older report of November 2, 2026.",
      "No grade",
      "Score",
      "unavailable",
    ]);
    expect(svg).toContain('height="630" fill="#525660"');
  });

  it("is deterministic and references nothing", () => {
    const model = ogModel(v3(completeCurrentScan(), "example.com"));
    const svg = ogCardSvg(model, englishTexts);
    expect(svg).toBe(ogCardSvg(model, englishTexts));
    expect(markupShape(svg).references).toEqual([]);
    expect(outside(markupShape(svg).tags, ALLOWED_TAGS)).toEqual([]);
  });

  it.each(Arr.map(HOSTILE_VALUES, (value) => [Str.slice(0, 40)(value), value] as const))(
    "escapes the hostile domain %s",
    (_label, value) => {
      const svg = ogCardSvg(ogModel({ ...hostileReport(), domain: value }), englishTexts);
      const shape = markupShape(svg);
      expect(outside(shape.tags, ALLOWED_TAGS)).toEqual([]);
      expect(shape.references).toEqual([]);
      expect(Arr.filter(shape.attributes, (name) => Str.startsWith("on")(name))).toEqual([]);
      expect(strayAngles(svg)).toBe(0);
      expect(hasHiddenCharacters(svg)).toBe(false);
    },
  );
});

describe("ogPng", () => {
  it.effect("renders a PNG of 2400 by 1260 pixels, the density of production", () =>
    Effect.gen(function* () {
      const svg = ogCardSvg(ogModel(v3(completeCurrentScan(), "example.com")), englishTexts);
      const png = yield* ogPng(svg, fonts);
      expect(isPng(png)).toBe(true);
      expect(pngSize(png)).toEqual({ width: OG_PIXEL_WIDTH, height: OG_PIXEL_HEIGHT });
    }),
  );

  // Twelve rasterizations of about 0.1 s each, up to 0.5 s on a loaded machine (measured):
  // more than the default 5 s of Vitest. The budget is the run time, not an assertion.
  it.effect(
    "renders each hostile domain without a failure",
    () =>
      Effect.gen(function* () {
        for (const value of HOSTILE_VALUES) {
          const svg = ogCardSvg(ogModel({ ...hostileReport(), domain: value }), englishTexts);
          expect(isPng(yield* ogPng(svg, fonts))).toBe(true);
        }
      }),
    30_000,
  );

  it.effect("fails with a typed error on SVG that does not parse", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(ogPng("<svg", fonts));
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
