/**
 * The blog posts use utility classes and icon classes that no source file of the app uses, for
 * example the `my-8` margin below a stat grid or the `ph-cloud-bold` icon. Tailwind writes a rule
 * only for a class that it finds in a source. This test builds the stylesheet of the web app and
 * checks that each class of each post has a rule.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";

const webRoot = path.join(import.meta.dirname, "..");
const entry = path.join(webRoot, "src/styles.css");
const contentRoot = path.join(webRoot, "content/blog");

/** Classes without a rule in both applications. The posts use them only as markers. */
const markerClasses = new Set(["not-prose"]);

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    root: webRoot,
    plugins: [tailwindcss()],
    build: { write: false, minify: false, cssMinify: false, rollupOptions: { input: entry } },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};

/** The MDX files of every locale. */
const postFiles = (): ReadonlyArray<string> =>
  readdirSync(contentRoot).flatMap((locale) =>
    readdirSync(path.join(contentRoot, locale))
      .filter((file) => file.endsWith(".mdx"))
      .map((file) => path.join(contentRoot, locale, file)),
  );

/** The classes of the `className` and `icon` attributes of a post. Code examples escape their quotes, so they do not match. */
const classesOf = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(/\b(?:className|icon)="([^"]*)"/g)].flatMap((match) =>
    (match[1] ?? "").split(/\s+/).filter((name) => name !== ""),
  );

/** The CSS selector of a class name, with the characters that Tailwind escapes. */
const selectorOf = (name: string): string => `.${name.replace(/[:/.[\]%()#,]/g, "\\$&")}`;

describe("the stylesheet of the blog posts", () => {
  let css = "";

  beforeAll(async () => {
    css = await buildCss();
  }, 120_000);

  it("has a rule for each class and icon that a post uses", () => {
    const classes = new Set(postFiles().flatMap((file) => classesOf(readFileSync(file, "utf8"))));
    expect(classes.size).toBeGreaterThan(10);
    const missing = [...classes]
      .filter((name) => !markerClasses.has(name))
      .filter(
        (name) => ![" ", ",", ":", "{"].some((end) => css.includes(`${selectorOf(name)}${end}`)),
      )
      .sort();
    expect(missing).toEqual([]);
  });

  it("gives each element of a post its classes in `className`, which React renders", () => {
    // React drops a second class attribute, so `class` on a component loses its classes.
    const offenders = postFiles().flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/<[A-Za-z][\w.]*\s[^>]*?\bclass="/g)].map(
        (match) => `${path.relative(contentRoot, file)}: ${match[0]}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
