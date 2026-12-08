/**
 * The weight rule of the heading font (plan `ui-improvements-2026-12`, item 6): Archivo 800 for page
 * titles, scores and grades, 700 for the other headings, and never 900. The heading utilities set the
 * weight: `text-score` sets 800, `text-editorial-heading`, `text-display` and `text-card-title` set
 * 700. A weight utility in the same class string wins over them, so a class string with a heading
 * utility has no weight utility. The self-hosted Archivo file has only the weights 700 to 800.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ProseHeading } from "../src/atoms/prose.tsx";

const root = path.join(import.meta.dirname, "../../..");
const sourceDirs = ["packages/ui/src", "apps/web/src"].map((dir) => path.join(root, dir));

const sourceFiles = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });

/** Each string literal (double quotes or backticks) of a file, with its file and line. */
const classStrings = (): ReadonlyArray<{ readonly where: string; readonly text: string }> =>
  sourceDirs.flatMap(sourceFiles).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, index) =>
        [...line.matchAll(/"([^"]*)"|`([^`]*)`/g)].map((match) => ({
          where: `${path.relative(root, file)}:${index + 1}`,
          text: match[1] ?? match[2] ?? "",
        })),
      ),
  );

const WEIGHT =
  /(^|\s)font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)(\s|$)/;

describe("the heading weights", () => {
  const strings = classStrings();

  it("reads the class strings of the web app and the design system", () => {
    expect(
      strings.filter((entry) => /(^|\s)text-score(\s|$)/.test(entry.text)).length,
    ).toBeGreaterThan(10);
  });

  it("gives a text-score class string no weight utility, so the score and the grade stay at 800", () => {
    expect(
      strings
        .filter((entry) => /(^|\s)text-score(\s|$)/.test(entry.text) && WEIGHT.test(entry.text))
        .map((entry) => `${entry.where}: ${entry.text}`),
    ).toEqual([]);
  });

  it.each(["text-editorial-heading", "text-display", "text-card-title"])(
    "gives a %s class string no weight utility, so the heading stays at 700",
    (utility) => {
      const pattern = new RegExp(`(^|\\s)${utility}(\\s|$)`);
      expect(
        strings
          .filter((entry) => pattern.test(entry.text) && WEIGHT.test(entry.text))
          .map((entry) => `${entry.where}: ${entry.text}`),
      ).toEqual([]);
    },
  );

  // The scan above reads each string literal alone. A class that the component adds in another
  // argument, or that a post passes in, only shows in the rendered output.
  it.each(["h2", "h3"] as const)("renders an article %s without a weight utility", (level) => {
    const html = renderToStaticMarkup(<ProseHeading level={level}>A</ProseHeading>);
    const className = /class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(className).toContain("text-editorial-heading");
    expect(className).not.toMatch(WEIGHT);
  });

  it("gives no ProseHeading of a blog post a className or a spread, so a post cannot set a weight", () => {
    const content = path.join(root, "apps/web/content");
    const files = readdirSync(content, { recursive: true, encoding: "utf8" }).filter((file) =>
      file.endsWith(".mdx"),
    );
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.flatMap((file) =>
        [...readFileSync(path.join(content, file), "utf8").matchAll(/<ProseHeading\b[^>]*>/g)]
          .map((match) => match[0])
          // Any className or spread can carry a weight, in any MDX attribute form.
          .filter((tag) => /\bclassName\b|\{\s*\.\.\./.test(tag))
          .map((tag) => `${file}: ${tag}`),
      ),
    ).toEqual([]);
  });

  it("uses no weight 900 for the heading font", () => {
    expect(
      strings
        .filter(
          (entry) =>
            /(^|\s)font-black(\s|$)/.test(entry.text) &&
            /(^|\s)font-display(\s|$)/.test(entry.text),
        )
        .map((entry) => `${entry.where}: ${entry.text}`),
    ).toEqual([]);
  });
});
