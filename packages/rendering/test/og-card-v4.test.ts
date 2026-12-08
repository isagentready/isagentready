/**
 * The OG card of a report 4.0: the production visual language (radar, large
 * score, grade badge, category bars) on the 2027-01 scale, a card for a
 * not-measurable scan, and only glyphs that the bundled fonts have.
 */
import { describe, expect, it } from "@effect/vitest";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { beforeAll } from "vite-plus/test";
import { FONT_BASE64 } from "../src/font-data.ts";
import { ogFontBytes } from "../src/fonts.ts";
import { isPng } from "../src/keys.ts";
import {
  ARCHIVO_EXTRABOLD_ADVANCE,
  DISPLAY_FAMILY,
  DM_SANS_BOLD_ADVANCE,
  fitDomain,
  OG_FONT_FAMILY,
  OG_PIXEL_HEIGHT,
  OG_PIXEL_WIDTH,
} from "../src/og-card.ts";
import { OG_MIN_TEXT, ogCardV4, TILE_INNER_WIDTH } from "../src/og-card-v4.ts";
import { ogPng } from "../src/og-png.ts";
import { reportV4Model } from "../src/report-v4-model.ts";
import { dataUriBytes } from "./support/data-uri.ts";
import { advanceOf, missingCharacters, weightClassOf } from "./support/font-tables.ts";
import { hasHiddenCharacters, markupShape, outside, strayAngles } from "./support/markup.ts";
import {
  gradeCV4,
  hostileV4,
  incompleteV4,
  noActV4,
  perfectV4,
  notMeasurableV4,
  scoredV4,
  unavailableInterfacesV4,
} from "./support/reports-v4.ts";
import { repeated } from "./support/repeat.ts";
import { englishTexts } from "./support/texts.ts";
import type { RenderTexts } from "../src/texts.ts";

beforeAll(() => initWasm(dataUriBytes(resvgWasm)));

const fontBytes = (name: string): Uint8Array =>
  Result.getOrThrow(Base64.decode(FONT_BASE64[name] ?? ""));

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

const card = (report: Parameters<typeof reportV4Model>[0]): string =>
  ogCardV4(reportV4Model(report), englishTexts);

const unescape = (text: string): string =>
  pipe(
    text,
    Str.replaceAll("&lt;", "<"),
    Str.replaceAll("&gt;", ">"),
    Str.replaceAll("&quot;", '"'),
    Str.replaceAll("&#39;", "'"),
    Str.replaceAll("&amp;", "&"),
  );

/** The number of elements of the card that carry `data-part="<part>"`. */
const count = (svg: string, part: string): number =>
  Str.split(`data-part="${part}"`)(svg).length - 1;

/** The text of each `<text>` element with its font family (the card default when it names none). */
const textRuns = (svg: string): ReadonlyArray<{ readonly family: string; readonly text: string }> =>
  Arr.map(Arr.fromIterable(Str.matchAll(/<text([^>]*)>([\s\S]*?)<\/text>/g)(svg)), (match) => ({
    family: /font-family="([^"]+)"/.exec(match[1] ?? "")?.[1] ?? OG_FONT_FAMILY,
    text: unescape(Str.replace(/<[^>]+>/g, "")(match[2] ?? "")),
  }));

const visibleText = (svg: string): string =>
  Arr.join(
    Arr.map(textRuns(svg), (run) => run.text),
    " | ",
  );

/** The Dutch texts of every part of the card. */
const dutchCardTexts: RenderTexts = {
  ...englishTexts,
  locale: "nl",
  notAvailable: "n.v.t.",
  notMeasurable: "Niet meetbaar",
  scoreUnavailable: "Score niet beschikbaar",
  v4: {
    ...englishTexts.v4,
    stepLabel: { get_in: "Toegang", find: "Vinden", read: "Lezen", act: "Handelen" },
    accessShort: {
      access_challenge: "Botcontrole",
      access_blocked: "Toegang geweigerd",
      access_error: "Foutpagina",
      passed: "Toegankelijk",
    },
  },
};

const cases = [
  ["scored", scoredV4],
  ["grade C", gradeCV4],
  ["not measurable", notMeasurableV4],
  ["incomplete", incompleteV4],
] as const;

describe("ogCardV4", () => {
  it("shows the Agent interfaces score and its name on the card of WebMCP Audit", () => {
    const report = scoredV4();
    const interfaces = Option.getOrUndefined(
      Arr.findFirst(report.categories, (category) => category.id === "agent_interfaces"),
    );
    expect(report.overall_score).toBe(96);
    expect(interfaces?.percentage).toBe(75);
    const svg = ogCardV4(reportV4Model(report, "webmcpaudit"), englishTexts);
    const runs = Arr.map(textRuns(svg), (run) => run.text);
    expect(runs).toContain("75");
    expect(runs).not.toContain("96");
    expect(runs).toContain(interfaces?.grade);
    expect(runs).toContain("Agent interfaces");
    expect(count(svg, "headline-label")).toBe(1);
    expect(count(card(report), "headline-label")).toBe(0);
  });

  it("shows no score on the card of WebMCP Audit when Agent interfaces has none", () => {
    const svg = ogCardV4(reportV4Model(unavailableInterfacesV4(), "webmcpaudit"), englishTexts);
    expect(count(svg, "score")).toBe(0);
    expect(visibleText(svg)).toContain("Not scored");
    const notApplicable = ogCardV4(reportV4Model(gradeCV4(), "webmcpaudit"), englishTexts);
    expect(count(notApplicable, "score")).toBe(0);
    expect(visibleText(notApplicable)).toContain("Not applicable");
    expect(visibleText(notApplicable)).not.toContain("Score unavailable");
  });

  it("shows the domain, the score, the grade and the four journey tiles of a scored scan", () => {
    const svg = card(scoredV4());
    const runs = Arr.map(textRuns(svg), (run) => run.text);
    expect(runs).toContain("EXAMPLE.COM");
    expect(runs).toContain("96");
    expect(runs).toContain("/100");
    expect(
      Arr.filter(textRuns(svg), (run) => run.family === DISPLAY_FAMILY && run.text === "A"),
    ).toHaveLength(1);
    expect(count(svg, "step")).toBe(4);
    expect(
      Arr.filter(runs, (text) => ["Get in", "Find", "Read", "Act"].includes(text)),
    ).toHaveLength(4);
    expect(runs).toContain("100 · 75");
    expect(svg).not.toContain("radar");
  });

  it("shows both values of Act in full when both categories score 100", () => {
    expect(Arr.map(textRuns(card(perfectV4())), (run) => run.text)).toContain("100 · 100");
  });

  it("shows n/a for Act when neither category applies", () => {
    const runs = Arr.map(textRuns(card(noActV4())), (run) => run.text);
    expect(runs).toContain("n/a");
  });

  it("shows one value for Act when Agent interfaces does not apply", () => {
    const runs = Arr.map(textRuns(card(gradeCV4())), (run) => run.text);
    expect(runs).toContain("68");
    expect(runs).toContain("100");
    expect(runs).not.toContain("100 · 75");
  });

  it("holds no small text: no eyebrow, no subtitle, no category name", () => {
    const text = visibleText(card(scoredV4()));
    for (const small of [
      "HEADLINE SCORE",
      "STEP",
      "Access and discovery",
      "out of 100",
      "Weight",
    ]) {
      expect(text).not.toContain(small);
    }
  });

  it("colors a grade C score orange and a grade A score green, on the 2027-01 bands", () => {
    expect(card(gradeCV4())).toMatch(/data-part="score"[^>]*fill="#FBBF24"/);
    expect(card(scoredV4())).toMatch(/data-part="score"[^>]*fill="#2DD4A8"/);
  });

  it("shows a not-measurable scan with the domain, the heading and one reason line", () => {
    const svg = card(notMeasurableV4());
    const runs = Arr.map(textRuns(svg), (run) => run.text);
    expect(runs).toEqual(["EXAMPLE.COM", "Not measurable", "Bot challenge", "IsAgentReady.com"]);
    expect(svg).not.toContain('data-part="score"');
    expect(svg).not.toContain('data-part="step"');
  });

  it("shows an incomplete scan without a score and a grade", () => {
    const svg = card(incompleteV4());
    expect(visibleText(svg)).toContain("Score unavailable");
    expect(svg).not.toContain('data-part="score"');
    expect(svg).not.toContain('data-part="grade"');
    expect(Arr.map(textRuns(svg), (run) => run.text)).toContain("–");
  });

  it.each([
    ["en", englishTexts],
    ["nl", dutchCardTexts],
  ] as const)("fits each step label and value inside its tile in %s", (_locale, texts) => {
    const archivo = fontBytes("Archivo-ExtraBold.ttf");
    for (const report of [scoredV4, gradeCV4, incompleteV4, perfectV4, noActV4]) {
      const svg = ogCardV4(reportV4Model(report()), texts);
      const parts = Arr.fromIterable(
        Str.matchAll(
          /<text data-part="step-(?:label|value)"[^>]*font-size="(\d+)"[^>]*>([^<]*)<\/text>/g,
        )(svg),
      );
      expect(parts.length).toBe(7);
      for (const part of parts) {
        const size = Number(part[1]);
        const width = Arr.reduce(
          Arr.fromIterable(unescape(part[2] ?? "")),
          0,
          (total, character) => total + (advanceOf(archivo, character) ?? 1) * size,
        );
        expect({ text: part[2], fits: width <= TILE_INNER_WIDTH }).toEqual({
          text: part[2],
          fits: true,
        });
        // Review finding: fitText cut "100 · 100" to "100 · 1…", and a cut text always fits.
        expect(part[2]).not.toContain("…");
      }
    }
  });

  // Owner rule: a social platform shows the card at about 500 pixels wide.
  it.each(
    Arr.flatMap(cases, ([name, report]) => [
      [name, "en", report, englishTexts] as const,
      [name, "nl", report, dutchCardTexts] as const,
    ]),
  )(
    "keeps every text of the %s card in %s at 4 %% of the card height or more",
    (_name, _locale, report, texts) => {
      const svg = ogCardV4(reportV4Model(report()), texts);
      const sizes = Arr.map(
        Arr.fromIterable(Str.matchAll(/<text[^>]*font-size="([\d.]+)"/g)(svg)),
        (match) => Number(match[1]),
      );
      expect(sizes.length).toBe(textRuns(svg).length);
      expect(Arr.filter(sizes, (size) => size < OG_MIN_TEXT)).toEqual([]);
      expect(OG_MIN_TEXT).toBe(26);
    },
  );

  it.each(
    Arr.flatMap(cases, ([name, report]) => [
      [name, "en", report, englishTexts] as const,
      [name, "nl", report, dutchCardTexts] as const,
    ]),
  )(
    "draws each character of the %s card in %s with a glyph of its font",
    (_name, _locale, report, texts) => {
      const files: Readonly<Record<string, ReadonlyArray<string>>> = {
        [OG_FONT_FAMILY]: ["DMSans-Medium.ttf", "DMSans-Bold.ttf"],
        [DISPLAY_FAMILY]: ["Archivo-ExtraBold.ttf"],
      };
      for (const run of textRuns(ogCardV4(reportV4Model(report()), texts))) {
        for (const file of files[run.family] ?? ["missing family"]) {
          expect({ run: run.text, missing: missingCharacters(fontBytes(file), run.text) }).toEqual({
            run: run.text,
            missing: [],
          });
        }
      }
    },
  );

  // Review finding: the step labels asked for 800, the weight of the large parts.
  it.each(cases)(
    "draws the large parts of the %s card in Archivo 800 and the smaller headings in Archivo 700",
    (_name, report) => {
      const svg = card(report());
      const weightOf = (part: string): string | undefined =>
        new RegExp(`<text data-part="${part}"[^>]*font-weight="(\\d+)"`).exec(svg)?.[1];
      const loaded = Arr.filterMap(["Archivo-Bold.ttf", "Archivo-ExtraBold.ttf"], (file) =>
        Result.fromNullishOr(weightClassOf(fontBytes(file)), () => file),
      );
      expect(Arr.sort(loaded, Order.Number)).toEqual([700, 800]);
      const archivoWeights = Arr.map(
        Arr.fromIterable(
          Str.matchAll(/<text[^>]*font-family="Archivo"[^>]*font-weight="(\d+)"/g)(svg),
        ),
        (match) => Number(match[1]),
      );
      expect(archivoWeights.length).toBeGreaterThan(0);
      expect(Arr.filter(archivoWeights, (weight) => !loaded.includes(weight))).toEqual([]);
      if (Str.includes('data-part="step-label"')(svg)) {
        expect(weightOf("step-label")).toBe("700");
      }
      if (Str.includes('data-part="score"')(svg)) {
        expect(weightOf("score")).toBe("800");
      }
    },
  );

  it.each(cases)("escapes hostile text in the %s card", (_name, report) => {
    const svg = card(hostileV4(report()));
    const shape = markupShape(svg);
    expect(outside(shape.tags, ALLOWED_TAGS)).toEqual([]);
    expect(shape.references).toEqual([]);
    expect(Arr.filter(shape.attributes, (name) => Str.startsWith("on")(name))).toEqual([]);
    expect(strayAngles(svg)).toBe(0);
    expect(hasHiddenCharacters(svg)).toBe(false);
  });

  it("is deterministic", () => {
    expect(card(scoredV4())).toBe(card(scoredV4()));
  });

  // Review finding: "Score niet beschikbaar" at a fixed 54 px ran past the card.
  it.each([
    ["incomplete", incompleteV4, 400],
    ["not measurable", notMeasurableV4, 584],
  ] as const)("fits a long %s heading inside its space", (_name, report, space) => {
    const texts = {
      ...englishTexts,
      scoreUnavailable: "Score niet beschikbaar",
      notMeasurable: "Niet meetbaar, toegang geweigerd",
    };
    const svg = ogCardV4(reportV4Model(report()), texts);
    const archivo = fontBytes("Archivo-ExtraBold.ttf");
    const heading = Arr.findFirst(
      Arr.fromIterable(
        Str.matchAll(/<text data-part="outcome"[^>]*font-size="(\d+)"[^>]*>([^<]*)<\/text>/g)(svg),
      ),
      () => true,
    );
    expect(heading._tag).toBe("Some");
    if (heading._tag === "Some") {
      const size = Number(heading.value[1]);
      const width = Arr.reduce(
        Arr.fromIterable(unescape(heading.value[2] ?? "")),
        0,
        (total, character) => total + (advanceOf(archivo, character) ?? 1) * size,
      );
      expect(width).toBeLessThanOrEqual(space);
    }
  });
});

describe("the advance tables of fitDomain", () => {
  it.each([
    ["Archivo-ExtraBold.ttf", ARCHIVO_EXTRABOLD_ADVANCE],
    ["DMSans-Bold.ttf", DM_SANS_BOLD_ADVANCE],
  ] as const)("hold the advance widths of %s", (file, table) => {
    const bytes = fontBytes(file);
    const characters =
      file === "Archivo-ExtraBold.ttf"
        ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzëéïöü0123456789.,-_ ·–/"
        : "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_ ";
    for (const character of characters) {
      expect({ character, advance: table[character] }).toEqual({
        character,
        advance: advanceOf(bytes, character),
      });
    }
  });

  it("fits a domain in Archivo", () => {
    expect(fitDomain("fallow.tools", "archivo")).toEqual({ text: "FALLOW.TOOLS", size: 38 });
    expect(fitDomain(`${repeated("w", 240)}.com`, "archivo").text).toMatch(/…$/);
  });
});

describe("ogPng of a report 4.0", () => {
  it.effect.each(cases)(
    "renders the %s card at 2400 by 1260 pixels",
    ([, report]) =>
      Effect.gen(function* () {
        const png = yield* ogPng(card(report()), ogFontBytes());
        expect(isPng(png)).toBe(true);
        const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
        expect({ width: view.getUint32(16), height: view.getUint32(20) }).toEqual({
          width: OG_PIXEL_WIDTH,
          height: OG_PIXEL_HEIGHT,
        });
      }),
    30_000,
  );
});
