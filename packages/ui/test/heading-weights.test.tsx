// @vitest-environment happy-dom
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
import { ScoreComposition } from "../src/features/score-composition.tsx";
import { compositionText, scoredComposition } from "../stories/next/fixtures.ts";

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

/** The text with spaces for the content of each string literal, so a bracket in a string does not count. */
const withoutStrings = (text: string): string =>
  text.replace(
    /"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g,
    (literal) => `"${" ".repeat(literal.length - 2)}"`,
  );

const DEPTH: Readonly<Record<string, number>> = { "(": 1, "{": 1, ")": -1, "}": -1 };

/** The index after the bracket that closes the bracket at `open`. */
const closingIndex = (code: string, open: number): number => {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    depth += DEPTH[code.charAt(index)] ?? 0;
    if (depth === 0) {
      return index + 1;
    }
  }
  return code.length;
};

/** The ranges of the `className` attributes and the `cx()` calls of a file. */
const classExpressions = (text: string): ReadonlyArray<readonly [number, number]> => {
  const code = withoutStrings(text);
  return [...code.matchAll(/className=(["{])|\bcx\(/g)].map((match) => {
    const open = match.index + match[0].length - 1;
    return match[1] === '"'
      ? ([match.index, code.indexOf('"', open + 1) + 1] as const)
      : ([match.index, closingIndex(code, open)] as const);
  });
};

/** `focus:font-display` and `sm:font-bold` set the same property as `font-display` and `font-bold`. */
const withoutVariants = (classes: string): string =>
  classes
    .split(/\s+/)
    .map((token) => token.slice(token.lastIndexOf(":") + 1))
    .join(" ");

type ClassLiteral = { readonly text: string; readonly conditional: boolean };
type ClassSet = {
  readonly where: string;
  /** All literals, without variant prefixes. */
  readonly text: string;
  readonly literals: ReadonlyArray<ClassLiteral>;
};

/** A literal after `&&`, `||`, `??`, `?` or `:` applies only in some renders. */
const isConditional = (code: string, index: number): boolean =>
  /(&&|\|\||\?|:)\s*$/.test(code.slice(Math.max(0, index - 8), index));

/**
 * The class sets of the source files, with their file and line. The string literals (double quotes
 * or backticks) of one `className` attribute or `cx()` call form one set, because the element gets
 * them. A string literal outside such an expression forms a set alone.
 */
const classSetsOf = (text: string, name: string): ReadonlyArray<ClassSet> => {
  const code = withoutStrings(text);
  const expressions = classExpressions(text);
  const sets = new Map<number, Array<ClassLiteral>>();
  for (const match of text.matchAll(/"([^"\n]*)"|`([^`\n]*)`/g)) {
    const start =
      expressions.find(([from, to]) => from <= match.index && match.index < to)?.[0] ?? match.index;
    const literal = {
      text: match[1] ?? match[2] ?? "",
      conditional: start !== match.index && isConditional(code, match.index),
    };
    sets.set(start, [...(sets.get(start) ?? []), literal]);
  }
  return [...sets].map(([start, literals]) => ({
    where: `${name}:${text.slice(0, start).split("\n").length}`,
    text: withoutVariants(literals.map((literal) => literal.text).join(" ")),
    literals,
  }));
};

const classStrings = (): ReadonlyArray<ClassSet> =>
  sourceDirs
    .flatMap(sourceFiles)
    .flatMap((file) => classSetsOf(readFileSync(file, "utf8"), path.relative(root, file)));

/** The font family of each family utility: `font-<name>` from `@theme` and each `@utility` that sets a family. */
const familyUtilities = ((): ReadonlyMap<string, string> => {
  const css = readFileSync(path.join(root, "packages/ui/src/styles/app.css"), "utf8");
  return new Map([
    ...[...css.matchAll(/^\s*--font-([a-z]+):/gm)].map(
      (match) => [`font-${match[1]}`, match[1] ?? ""] as const,
    ),
    ...[...css.matchAll(/@utility ([a-z-]+) \{[^}]*?font-family: var\(--font-([a-z]+)\)/g)].map(
      (match) => [match[1] ?? "", match[2] ?? ""] as const,
    ),
  ]);
})();

/** Each class of a class string as its variant prefix (`sm:hover`, or empty) and its utility. */
const tokens = (
  classes: string,
): ReadonlyArray<{ readonly variant: string; readonly utility: string }> =>
  classes
    .split(/\s+/)
    .filter((token) => token !== "")
    .map((token) => ({
      variant: token.slice(0, Math.max(0, token.lastIndexOf(":"))),
      utility: token.slice(token.lastIndexOf(":") + 1),
    }));

const WEIGHT =
  /(^|\s)font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)(\s|$)/;
/** A weight that the Archivo file does not have. */
const OTHER_WEIGHT = /^font-(thin|extralight|light|normal|medium|semibold|black)$/;
/** The Archivo utilities that set a weight: font-bold, font-extrabold and the heading utilities. */
const isArchivoWeight = (utility: string): boolean =>
  utility === "font-bold" ||
  utility === "font-extrabold" ||
  (familyUtilities.get(utility) === "display" && utility !== "font-display");

/**
 * The faults of one class string in Archivo: a weight that the file does not have, at any variant,
 * or a `font-display` at a variant without a 700 or 800 weight at the same variant or at no variant.
 */
const archivoFaults = (classes: string): boolean => {
  const all = tokens(classes);
  const displays = all.filter((token) => token.utility === "font-display");
  return (
    displays.length > 0 &&
    (all.some((token) => OTHER_WEIGHT.test(token.utility)) ||
      displays.some(
        (display) =>
          !all.some(
            (token) =>
              isArchivoWeight(token.utility) &&
              (token.variant === "" || token.variant === display.variant),
          ),
      ))
  );
};

/** The renders of a class set: the unconditional literals, alone and with each conditional literal. */
const renders = (set: ClassSet): ReadonlyArray<string> => {
  const base = set.literals
    .filter((literal) => !literal.conditional)
    .map((literal) => literal.text);
  const conditional = set.literals.filter((literal) => literal.conditional);
  return [base.join(" "), ...conditional.map((literal) => [...base, literal.text].join(" "))];
};

/** The family of the nearest element (the element itself first) that has a family utility. */
const familyOf = (element: Element): string | undefined =>
  [element, ...ancestors(element)]
    .map((node) =>
      tokens(node.className)
        .map((token) => familyUtilities.get(token.utility))
        .find((family) => family !== undefined),
    )
    .find((family) => family !== undefined);

/** The class names of each element in Archivo that asks for another weight, at any variant. */
const archivoWeightViolations = (doc: Document): ReadonlyArray<string> =>
  [...doc.querySelectorAll("[class]")]
    .filter((element) =>
      tokens(element.className).some((token) => OTHER_WEIGHT.test(token.utility)),
    )
    .filter((element) => familyOf(element) === "display")
    .map((element) => element.className);

const ancestors = (element: Element): ReadonlyArray<Element> =>
  element.parentElement === null
    ? []
    : [element.parentElement, ...ancestors(element.parentElement)];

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

  // A font-display class string without a weight inherits 400, and `font-semibold` asks for 600.
  // The Archivo file has no such weight, so the browser draws a weight that the class does not ask for.
  it("gives a font-display class string a heading utility, font-bold or font-extrabold, and no other weight", () => {
    expect(familyUtilities.get("text-score")).toBe("display");
    expect(familyUtilities.get("text-technical")).toBe("mono");
    expect(
      strings.flatMap((entry) =>
        renders(entry)
          .filter(archivoFaults)
          .map((classes) => `${entry.where}: ${classes}`),
      ),
    ).toEqual([]);
  });

  // A child of a heading utility inherits Archivo, so a weight utility on the child must be 700 or 800.
  it("gives a child of a score no Archivo weight outside 700 to 800", () => {
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(<ScoreComposition groups={scoredComposition} {...compositionText} />),
      "text/html",
    );
    expect(doc.querySelectorAll(".text-score").length).toBeGreaterThan(0);
    expect(archivoWeightViolations(doc)).toEqual([]);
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

// The checks above pass on clean source. These cases show that they reject a fault and accept a
// valid class set.
describe("the Archivo weight checks", () => {
  const faults = (source: string): ReadonlyArray<string> =>
    classSetsOf(source, "case").flatMap((set) => renders(set).filter(archivoFaults));

  it.each([
    ['<p className="font-display text-xl" />', "no weight"],
    ['<p className="font-display font-semibold" />', "weight 600"],
    ['<p className="font-display sm:font-bold" />', "700 only from sm"],
    ['<p className="focus:font-display focus:font-semibold" />', "weight 600 on focus"],
    ['<p className={cx(\n  "font-display",\n  "font-semibold",\n)} />', "600 on another line"],
    ['<p className={cx("font-display", open && "font-bold")} />', "700 only when open"],
    ['<p className={cx(open ? "font-display font-semibold" : "font-body")} />', "600 in a branch"],
  ])("rejects %s (%s)", (source) => {
    expect(faults(source)).not.toEqual([]);
  });

  it.each([
    ['<p className="font-display font-bold" />', "700"],
    ['<p className="text-display" />', "a heading utility"],
    ['<p className={cx("font-display", "font-bold text-sm")} />', "700 in another argument"],
    ['<p className="focus:font-display focus:font-bold" />', "700 on focus"],
    [
      '<p className={cx(open ? "font-display font-bold" : "font-body font-normal")} />',
      "400 only in the body font",
    ],
  ])("accepts %s (%s)", (source) => {
    expect(faults(source)).toEqual([]);
  });

  const violations = (html: string): ReadonlyArray<string> =>
    archivoWeightViolations(new DOMParser().parseFromString(html, "text/html"));

  it.each([
    ['<span class="text-score"><span class="font-normal">/100</span></span>', "400"],
    ['<span class="text-score"><span class="font-medium">/100</span></span>', "500"],
    [
      '<span class="text-score"><span class="font-bold sm:font-normal">/100</span></span>',
      "400 from sm",
    ],
  ])("rejects the child weight in %s (%s)", (html) => {
    expect(violations(html)).not.toEqual([]);
  });

  it.each([
    ['<span class="text-score"><span class="font-bold">/100</span></span>', "700"],
    [
      '<span class="text-score"><span class="text-technical font-normal">/100</span></span>',
      "mono",
    ],
    ['<span class="text-score"><span class="font-body font-medium">/100</span></span>', "body"],
  ])("accepts the child weight in %s (%s)", (html) => {
    expect(violations(html)).toEqual([]);
  });
});
