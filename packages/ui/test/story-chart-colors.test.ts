/**
 * Checks that each color name in a story is a chart color name. `getColor` passes an unknown name
 * to the browser as a CSS color, and the browser paints an unknown CSS color black.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vite-plus/test";
import { chartColorNames } from "../src/charts/draw/theme.ts";

const storiesRoot = path.join(import.meta.dirname, "../stories");

/** `auto` gives a score gauge the color of its score band. */
const allowed = new Set([...chartColorNames, "auto"]);

it("gives each chart in a story a known color name", () => {
  const files = readdirSync(storiesRoot, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".tsx"),
  );
  const unknown = files.flatMap((file) =>
    [...readFileSync(path.join(storiesRoot, file), "utf8").matchAll(/\bcolor(?:: |=)"([^"]*)"/g)]
      .map((match) => match[1] ?? "")
      .filter((name) => !allowed.has(name))
      .map((name) => `${file}: ${name}`),
  );
  expect(files.length).toBeGreaterThan(0);
  expect(unknown).toEqual([]);
});
