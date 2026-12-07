import { describe, expect, it } from "@effect/vitest";
import { repeated } from "./support/repeat.ts";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import { beforeAll } from "vite-plus/test";
import { ogFontBytes } from "../src/fonts.ts";
import { isPng } from "../src/keys.ts";
import {
  fitDomain,
  OG_BACKGROUND,
  OG_PIXEL_HEIGHT,
  OG_PIXEL_WIDTH,
  ogCardSvg,
  ogModel,
} from "../src/og-card.ts";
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
  it("reads the score, the grade and the five categories", () => {
    const report = v3(completeCurrentScan(), "example.com");
    const model = ogModel(report);
    expect(model).toMatchObject({ domain: "example.com", score: 100, grade: "A+" });
    for (const category of report.categories) {
      expect(Reflect.get(model.categories, category.id)).toBe(category.percentage);
    }
  });

  it("has no score when the grade is missing", () => {
    const model = ogModel({ ...v3(reportScan()), letter_grade: null });
    expect(model.score).toBeNull();
    expect(model.grade).toBeNull();
  });
});

describe("fitDomain", () => {
  it("keeps a short domain at the largest size", () => {
    expect(fitDomain("example.com")).toEqual({ text: "EXAMPLE.COM", size: 38 });
  });

  it("shrinks a longer domain", () => {
    expect(fitDomain("a-rather-long-subdomain.example-company.co.uk").size).toBeLessThan(38);
  });

  it("cuts a domain that does not fit at the smallest size", () => {
    const fitted = fitDomain(`${repeated("w", 240)}.com`);
    expect(fitted.size).toBe(22);
    expect(Str.endsWith("…")(fitted.text)).toBe(true);
    expect(fitted.text.length).toBeLessThan(40);
  });
});

describe("ogCardSvg", () => {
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

describe("the card background", () => {
  // resvg shades each pixel of a gradient or a pattern. A field over the whole
  // card at 2400 by 1260 pixels took most of the render time (measured: 360 ms
  // of CPU against 91 ms with ellipses and one grid path).
  it("shades only the area of each color field, and draws the grid as one path", () => {
    expect(OG_BACKGROUND).not.toContain("<pattern");
    expect(OG_BACKGROUND).not.toMatch(/<rect[^>]*fill="url\(#mesh-/);
    expect(Str.split("<ellipse")(OG_BACKGROUND).length - 1).toBe(3);
  });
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
