/**
 * Checks that each color name in a story is a chart color name. `getColor` passes an unknown name
 * to the browser as a CSS color, and the browser paints an unknown CSS color black.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vite-plus/test";
import { chartColorNames } from "../src/charts/draw/theme.ts";

const storiesRoot = path.join(import.meta.dirname, "../stories");

/** A color literal in a story: a `color` prop or a `color` field, each with its string. */
const colorLiteral = /\bcolor(=|:\s*|=\{\s*)"([^"]*)"/g;

/**
 * A CSS color function or a hex color, which `getColor` passes to the browser unchanged. A story
 * uses no CSS color keyword: a typo of a chart color name is a keyword too, so only the closed
 * list of chart color names catches it.
 */
const cssColor =
  /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgba?|hsla?|oklch|oklab|lab|lch|color)\(.*\)|var\(--.*\))$/i;

/** The unknown color names in the source. `auto` is valid only as the prop of a score gauge. */
const unknownColors = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(colorLiteral)].flatMap(([, form = "", name = ""]) => {
    const prop = form.startsWith("=");
    const known =
      chartColorNames.includes(name) || cssColor.test(name) || (prop && name === "auto");
    return known ? [] : [name];
  });

it("reads each form of a color literal", () => {
  expect(unknownColors(`<Chart color={"api"} />`)).toEqual(["api"]);
  expect(unknownColors(`<Chart color="api" />`)).toEqual(["api"]);
  expect(unknownColors(`{ color: "api" }`)).toEqual(["api"]);
  expect(unknownColors(`{ color: "auto" }`)).toEqual(["auto"]);
  expect(unknownColors(`<ScoreGauge color="auto" />`)).toEqual([]);
  expect(unknownColors(`<ScoreGauge color={"auto"} />`)).toEqual([]);
  expect(unknownColors(`{ color: "#fff" }`)).toEqual([]);
  expect(unknownColors(`{ color: "#12345" }`)).toEqual(["#12345"]);
  expect(unknownColors(`{ color: "rebeccapurple" }`)).toEqual(["rebeccapurple"]);
  expect(unknownColors(`{ color: "rgb(0 0 0 / 5%)" }`)).toEqual([]);
  expect(unknownColors(`{ color: "protocols" }`)).toEqual([]);
});

it("gives each chart in a story a known color name", () => {
  const files = readdirSync(storiesRoot, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".tsx"),
  );
  const unknown = files.flatMap((file) =>
    unknownColors(readFileSync(path.join(storiesRoot, file), "utf8")).map(
      (name) => `${file}: ${name}`,
    ),
  );
  expect(files.length).toBeGreaterThan(0);
  expect(unknown).toEqual([]);
});
