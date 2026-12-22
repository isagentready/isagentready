/**
 * The OG card of a report 4.0: a white panel with the brand, the domain and
 * the four steps of the agent, and a grade panel in the color of the grade band.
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
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { beforeAll } from "vite-plus/test";
import { FONT_BASE64 } from "../src/font-data.ts";
import { ogFontBytes } from "../src/fonts.ts";
import { isPng } from "../src/keys.ts";
import {
  ARCHIVO_EXTRABOLD_ADVANCE,
  DISPLAY_FAMILY,
  DM_SANS_MEDIUM_ADVANCE,
  fitDomain,
  OG_FONT_FAMILY,
  OG_HEIGHT,
  OG_MIN_TEXT,
  OG_PIXEL_HEIGHT,
  OG_PIXEL_WIDTH,
  OG_WIDTH,
  PANEL_INNER_WIDTH,
  SITE_INNER_WIDTH,
} from "../src/og-panel.ts";
import { ogCardV4 } from "../src/og-card-v4.ts";
import { ogPng } from "../src/og-png.ts";
import { gradePanelHex } from "../src/palette.ts";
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

/** The visible text of the card joined across text elements, for phrase checks across wrapped lines. */
const spokenText = (svg: string): string =>
  Arr.join(
    Arr.map(textRuns(svg), (run) => run.text),
    " ",
  );

const stepValues = (svg: string): ReadonlyArray<string> =>
  Arr.map(
    Arr.fromIterable(Str.matchAll(/data-part="step-value"[^>]*>([^<]*)<\/text>/g)(svg)),
    (match) => unescape(match[1] ?? ""),
  );

interface StepText {
  readonly x: number;
  readonly size: number;
  readonly tracking: number;
  readonly text: string;
}

interface StepGroup {
  readonly label: StepText;
  readonly value: StepText;
}

const stepText = (body: string, part: "step-label" | "step-value"): StepText => {
  const pattern = new RegExp(
    `<text data-part="${part}" x="([\\d.]+)"[^>]*font-size="([\\d.]+)"[^>]*letter-spacing="([-\\d.]+)"[^>]*>([^<]*)</text>`,
  );
  const match = pattern.exec(body);
  return {
    x: Number(match?.[1] ?? Number.NaN),
    size: Number(match?.[2] ?? Number.NaN),
    tracking: Number(match?.[3] ?? Number.NaN),
    text: unescape(match?.[4] ?? ""),
  };
};

const stepGroups = (svg: string): ReadonlyArray<StepGroup> =>
  Arr.map(Arr.fromIterable(Str.matchAll(/<g data-part="step">([\s\S]*?)<\/g>/g)(svg)), (group) => {
    const body = group[1] ?? "";
    return { label: stepText(body, "step-label"), value: stepText(body, "step-value") };
  });

/** The Dutch texts of every part of the card. */
const dutchCardTexts: RenderTexts = {
  ...englishTexts,
  locale: "nl",
  notAvailable: "n.v.t.",
  notMeasurable: "Niet meetbaar",
  scoreUnavailable: "Score niet beschikbaar",
  ogCard: {
    ...englishTexts.ogCard,
    yes: "Ja",
    no: "Nee",
    unknown: "Onbekend",
    noGrade: "Geen cijfer",
    scanUnfinished: "De scan is niet afgerond",
  },
  v4: {
    ...englishTexts.v4,
    stepLabel: { get_in: "Toegang", find: "Vinden", read: "Lezen", act: "Handelen" },
    accessShort: {
      access_challenge: "Botcontrole",
      access_blocked: "Toegang geweigerd",
      access_error: "Niet leesbaar",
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
  it("draws the Grade Panel split card with the brand, domain and four journey steps", () => {
    const svg = card(scoredV4());
    const runs = Arr.map(textRuns(svg), (run) => run.text);
    expect(svg).toContain(`width="${OG_WIDTH}" height="${OG_HEIGHT}"`);
    expect(svg).toContain(
      `<rect data-part="left-panel" x="0" y="0" width="${OG_WIDTH - 420}" height="${OG_HEIGHT}" fill="#FFFFFF"/>`,
    );
    expect(svg).toContain(
      `<rect data-part="grade-panel" x="${OG_WIDTH - 420}" y="0" width="420" height="${OG_HEIGHT}" fill="#08695B"/>`,
    );
    expect(runs).toContain("IsAgentReady.com");
    expect(runs).toContain("example.com");
    expect(runs).toEqual(expect.arrayContaining(["Get in", "Find", "Read", "Act"]));
    expect(runs).toContain("Yes");
    expect(stepValues(svg)).toEqual(["Yes", "100", "100", "75"]);
    expect(runs).toContain("Grade A");
    expect(runs).toContain("96");
    expect(runs).toContain("out of 100");
    expect(count(svg, "step")).toBe(4);
    expect(count(svg, "score")).toBe(1);
    expect(count(svg, "grade-label")).toBe(1);
    expect(svg).not.toContain("radar");
  });

  it("shows the Agent interfaces score and its name on the card of WebMCP Audit", () => {
    const report = scoredV4();
    const interfaces = Option.getOrUndefined(
      Arr.findFirst(report.categories, (category) => category.id === "agent_interfaces"),
    );
    expect(report.overall_score).toBe(96);
    expect(interfaces?.percentage).toBe(75);
    const model = reportV4Model(report, "webmcpaudit");
    expect(model.outcome._tag).toBe("Scored");
    const svg = ogCardV4(model, englishTexts);
    const runs = Arr.map(textRuns(svg), (run) => run.text);
    expect(runs).toContain("WebMCP Audit");
    expect(runs).not.toContain("IsAgentReady.com");
    expect(runs).toContain("75");
    expect(runs).not.toContain("96");
    expect(model.outcome._tag === "Scored" ? model.outcome.grade : "").toBe("B");
    expect(runs).toContain("Grade B");
    expect(spokenText(svg)).toContain("Agent interfaces, out of 100");
    expect(count(svg, "caption")).toBe(2);
    expect(svg).toContain('fill="#08695B"');
  });

  it("shows no score and no grade on the card of WebMCP Audit when Agent interfaces has none", () => {
    const unavailable = ogCardV4(
      reportV4Model(unavailableInterfacesV4(), "webmcpaudit"),
      englishTexts,
    );
    expect(unavailable).toContain('fill="#525660"');
    expect(spokenText(unavailable)).toContain("No grade");
    expect(spokenText(unavailable)).toContain("Not scored");
    expect(spokenText(unavailable)).toContain("Agent interfaces");
    expect(count(unavailable, "score")).toBe(0);
    expect(count(unavailable, "grade-label")).toBe(1);
    const notApplicable = ogCardV4(reportV4Model(gradeCV4(), "webmcpaudit"), englishTexts);
    expect(notApplicable).toContain('fill="#525660"');
    expect(spokenText(notApplicable)).toContain("Not applicable");
    expect(spokenText(notApplicable)).toContain("Agent interfaces");
    expect(count(notApplicable, "score")).toBe(0);
  });

  it("shows the lowest score of the categories of Act, in the tone of that score", () => {
    expect(stepValues(card(perfectV4()))[3]).toBe("100");
    const report = scoredV4();
    const low = ogCardV4(
      reportV4Model({
        ...report,
        categories: Arr.map(report.categories, (category) =>
          category.id === "interaction" ? { ...category, percentage: 12 } : category,
        ),
      }),
      englishTexts,
    );
    expect(stepValues(low)[3]).toBe("12");
    expect(low).toMatch(/fill="#B02A2A"[^>]*>12<\/text>/);
  });

  it("shows n/a for Act when neither category applies", () => {
    expect(stepValues(card(noActV4()))[3]).toBe("n/a");
  });

  it("shows one value for Act when Agent interfaces does not apply", () => {
    expect(stepValues(card(gradeCV4()))[3]).toMatch(/^\d+$/);
  });

  it("uses the grade panel colors of the four tone bands", () => {
    expect(gradePanelHex).toEqual({
      high: "#08695B",
      mid: "#8A5306",
      low: "#B02A2A",
      none: "#525660",
    });
    expect(card(scoredV4())).toContain('fill="#08695B"');
    const mid = card(gradeCV4());
    expect(mid).toContain('fill="#8A5306"');
    expect(spokenText(mid)).toContain("Grade C");
    const lowD = ogCardV4(
      reportV4Model({ ...scoredV4(), overall_score: 52, letter_grade: "D" }),
      englishTexts,
    );
    expect(lowD).toContain('fill="#B02A2A"');
    expect(spokenText(lowD)).toContain("Grade D");
    const lowF = ogCardV4(
      reportV4Model({ ...scoredV4(), overall_score: 30, letter_grade: "F" }),
      englishTexts,
    );
    expect(lowF).toContain('fill="#B02A2A"');
    expect(spokenText(lowF)).toContain("Grade F");
    expect(lowF).toContain(
      `<rect data-part="grade-panel" x="${OG_WIDTH - 420}" y="0" width="420" height="${OG_HEIGHT}" fill="#B02A2A"/>`,
    );
  });

  it("shows an incomplete scan with the neutral panel, no grade and no score", () => {
    const svg = card(incompleteV4());
    expect(svg).toContain('fill="#525660"');
    expect(spokenText(svg)).toContain("No grade");
    expect(spokenText(svg)).toContain("Score unavailable");
    expect(spokenText(svg)).toContain("The scan did not finish");
    expect(stepValues(svg)).toContain("Unknown");
    expect(stepValues(svg)).not.toContain("–");
    expect(count(svg, "score")).toBe(0);
    expect(count(svg, "outcome")).toBe(2);
  });

  it("shows a blocked scan with the neutral panel, no grade and the access reason", () => {
    const svg = card(notMeasurableV4());
    expect(svg).toContain('fill="#525660"');
    expect(spokenText(svg)).toContain("No grade");
    expect(spokenText(svg)).toContain("Not measurable");
    expect(spokenText(svg)).not.toContain("Score unavailable");
    expect(spokenText(svg)).toContain("Bot challenge");
    expect(stepValues(svg)[0]).toBe("No");
    expect(count(svg, "score")).toBe(0);
    expect(count(svg, "step")).toBe(4);
  });

  it("puts the domain and the score on one baseline, and the steps and the caption on one", () => {
    const svg = card(scoredV4());
    const baselineOf = (part: string): string | undefined =>
      new RegExp(`data-part="${part}" x="[\\d.]+" y="([\\d.]+)"`).exec(svg)?.[1];
    expect(baselineOf("domain")).toBeDefined();
    expect(baselineOf("domain")).toBe(baselineOf("score"));
    expect(baselineOf("step-value")).toBeDefined();
    expect(baselineOf("step-value")).toBe(baselineOf("caption"));
  });

  it("holds no small text: no eyebrow, no subtitle, no category name", () => {
    const text = spokenText(card(scoredV4()));
    for (const small of ["HEADLINE SCORE", "STEP", "Access and discovery", "Weight"]) {
      expect(text).not.toContain(small);
    }
  });

  it.each([
    ["en", englishTexts],
    ["nl", dutchCardTexts],
  ] as const)("fits each step label and value inside its column in %s", (_locale, texts) => {
    const archivo = fontBytes("Archivo-ExtraBold.ttf");
    const dmsans = fontBytes("DMSans-Medium.ttf");
    for (const report of [scoredV4, gradeCV4, incompleteV4, perfectV4, noActV4]) {
      const svg = ogCardV4(reportV4Model(report()), texts);
      const groups = stepGroups(svg);
      expect(groups).toHaveLength(4);
      const widths = Arr.map(groups, (group) => ({
        x: group.label.x,
        width: Math.max(
          Arr.reduce(
            Arr.fromIterable(group.label.text),
            0,
            (total, character) =>
              total + (advanceOf(dmsans, character) ?? 1) * group.label.size + group.label.tracking,
          ),
          Arr.reduce(
            Arr.fromIterable(group.value.text),
            0,
            (total, character) =>
              total +
              (advanceOf(archivo, character) ?? 1) * group.value.size +
              group.value.tracking,
          ),
        ),
      }));
      expect(Arr.every(groups, (group) => group.label.size >= OG_MIN_TEXT)).toBe(true);
      expect(Arr.every(groups, (group) => group.value.size >= OG_MIN_TEXT)).toBe(true);
      expect(Arr.every(groups, (group) => group.value.text.length > 0)).toBe(true);
      expect(Arr.every(groups, (group) => !Str.includes("…")(group.value.text))).toBe(true);
      const last = widths[widths.length - 1];
      expect(last === undefined ? Number.NaN : last.x + last.width).toBeLessThanOrEqual(
        OG_WIDTH - 420,
      );
      for (let index = 1; index < widths.length; index++) {
        const previous = widths[index - 1];
        const current = widths[index];
        if (previous !== undefined && current !== undefined) {
          expect(current.x).toBeGreaterThanOrEqual(previous.x + previous.width);
        }
      }
    }
  });

  it.each([
    ["en", englishTexts],
    ["nl", dutchCardTexts],
  ] as const)("wraps the outcome inside the grade panel in %s", (_locale, texts) => {
    const archivo = fontBytes("Archivo-ExtraBold.ttf");
    for (const [report, heading] of [
      [incompleteV4, texts.scoreUnavailable],
      [notMeasurableV4, texts.notMeasurable],
    ] as const) {
      const svg = ogCardV4(reportV4Model(report()), texts);
      const outcomes = Arr.map(
        Arr.fromIterable(
          Str.matchAll(
            /<text data-part="outcome" x="832" y="[\d.]+"[^>]*font-size="(\d+)"[^>]*>([^<]*)<\/text>/g,
          )(svg),
        ),
        (match) => ({ size: Number(match[1]), text: unescape(match[2] ?? "") }),
      );
      expect(outcomes.length).toBeGreaterThan(1);
      expect(
        Arr.join(
          Arr.map(outcomes, (outcome) => outcome.text),
          " ",
        ),
      ).toBe(heading);
      for (const outcome of outcomes) {
        expect(outcome.size).toBeGreaterThanOrEqual(OG_MIN_TEXT);
        expect(outcome.text).not.toContain("…");
        const width = Arr.reduce(
          Arr.fromIterable(outcome.text),
          0,
          (total, character) => total + (advanceOf(archivo, character) ?? 1) * outcome.size,
        );
        expect(width).toBeLessThanOrEqual(PANEL_INNER_WIDTH);
      }
    }
  });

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

  it.each(cases)(
    "draws the large parts of the %s card in Archivo 800 and the step labels in DM Sans 500",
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
      expect(weightOf("step-label")).toBe("500");
      expect(weightOf("grade-label")).toBe("800");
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
});

describe("the advance tables", () => {
  it.each([
    ["Archivo-ExtraBold.ttf", ARCHIVO_EXTRABOLD_ADVANCE],
    ["DMSans-Medium.ttf", DM_SANS_MEDIUM_ADVANCE],
  ] as const)("hold the advance widths of %s", (file, table) => {
    const bytes = fontBytes(file);
    const characters = Record.keys(table);
    expect(characters.length).toBeGreaterThan(60);
    for (const character of characters) {
      expect({ character, advance: table[character] }).toEqual({
        character,
        advance: advanceOf(bytes, character),
      });
    }
  });
});

describe("fitDomain", () => {
  const widthOf = (text: string, size: number): number =>
    Arr.reduce(
      Arr.fromIterable(text),
      0,
      (total, character) =>
        total + ((advanceOf(fontBytes("Archivo-ExtraBold.ttf"), character) ?? 1) - 0.025) * size,
    );

  it("keeps a short domain on one line at the largest size", () => {
    expect(fitDomain("fallow.tools")).toEqual({ size: 104, lines: ["fallow.tools"] });
  });

  it("breaks a long domain after a hyphen or a dot", () => {
    expect(fitDomain("catalogus.internationaal-voorbeeld.example.org")).toEqual({
      size: 52,
      lines: ["catalogus.internationaal-", "voorbeeld.example.org"],
    });
  });

  it.each([`${repeated("sub.", 50)}example.com`, `${repeated("w", 160)}.com`, repeated("w", 160)])(
    "cuts the start of %s and keeps the end",
    (domain) => {
      const fitted = fitDomain(domain);
      const text = Arr.join(fitted.lines, "");
      expect(fitted.size).toBe(44);
      expect(fitted.lines.length).toBeLessThanOrEqual(2);
      expect(Str.startsWith("…")(text)).toBe(true);
      expect(Str.endsWith(Str.slice(1)(text))(domain)).toBe(true);
      expect(text.length).toBeGreaterThan(10);
      for (const line of fitted.lines) {
        expect(widthOf(line, fitted.size)).toBeLessThanOrEqual(SITE_INNER_WIDTH);
      }
    },
  );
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
