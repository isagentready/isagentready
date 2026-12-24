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
import { LetterGrade } from "../src/atoms/letter-grade.tsx";
import { legacyScoreBands } from "../src/lib/helpers.tsx";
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

type Range = readonly [number, number];

/**
 * A comment, a regular expression or a literal in source text. A string in double or single quotes
 * ends at its line, so a quote in JSX text does not pair with a quote on another line. A template
 * literal can continue over more lines. Its `${}` expressions are holes: their code, comments and
 * literals are not part of the template.
 */
type Lexeme = {
  readonly kind: "comment" | "pattern" | "string" | "template";
  readonly index: number;
  readonly end: number;
  /** False for a string that the line end stops, or a comment or template that the file end stops. */
  readonly closed: boolean;
  /** The `${}` expressions of a template, from the `$` to after the `}`. */
  readonly holes: ReadonlyArray<Range>;
};

/**
 * A comment starts after a space, a line end, an opening bracket, a comma or a semicolon. Then
 * `https://` in JSX text does not start a comment.
 */
const COMMENT_AFTER = /[\s{([,;]/;
/**
 * A regular expression starts after one of these characters, with optional spaces between. A colon
 * is not in the list, so `Price: /month/` in JSX text is no regular expression.
 */
const PATTERN_AFTER = /[(,=[!&|?{;]/;
/** A single quote after a letter or a digit is an apostrophe in JSX text, as in `don't`. */
const APOSTROPHE_AFTER = /\w/;

/**
 * Reads the comment or literal at `index` into `found`, after the lexemes in its holes. Returns its
 * end, or undefined when `index` is code.
 */
const readLexeme = (text: string, index: number, found: Array<Lexeme>): number | undefined => {
  const lexeme = commentAt(text, index) ?? patternAt(text, index) ?? literalAt(text, index, found);
  if (lexeme === undefined) {
    return undefined;
  }
  found.push(lexeme);
  return lexeme.end;
};

/** The comment that starts at `index`, or undefined. */
const commentAt = (text: string, index: number): Lexeme | undefined => {
  if (index > 0 && !COMMENT_AFTER.test(text.charAt(index - 1))) {
    return undefined;
  }
  const pair = text.slice(index, index + 2);
  if (pair === "//") {
    return comment(index, text.indexOf("\n", index), text.length, 0);
  }
  return pair === "/*" ? comment(index, text.indexOf("*/", index + 2), text.length, 2) : undefined;
};

/**
 * The regular expression that starts at `index` and closes on its line, or undefined. A `/` in a
 * character class does not close it, so `/[/*]/` holds no comment mark.
 */
const patternAt = (text: string, index: number): Lexeme | undefined => {
  const next = text.charAt(index + 1);
  if (text.charAt(index) !== "/" || next === "/" || next === "*") {
    return undefined;
  }
  const before = /(\S)[ \t]*$/.exec(text.slice(Math.max(0, index - 40), index))?.[1] ?? "";
  const end = PATTERN_AFTER.test(before) ? patternEnd(text, index + 1) : undefined;
  return end === undefined ? undefined : { kind: "pattern", index, end, closed: true, holes: [] };
};

/** The index after the `/` that closes a regular expression on its line, or undefined. */
const patternEnd = (text: string, from: number): number | undefined => {
  let inClass = false;
  for (let at = from; at < text.length && text.charAt(at) !== "\n"; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") {
      at += 1;
    } else if (char === "/" && !inClass) {
      return at + 1;
    } else if (char === "[" || char === "]") {
      inClass = char === "[";
    }
  }
  return undefined;
};

/**
 * The string or template that starts at `index`, or undefined. The lexemes in its holes go into
 * `found`. A single quote opens a string only when the string closes on its line, so an apostrophe
 * as in `'90s` stays JSX text.
 */
const literalAt = (text: string, index: number, found: Array<Lexeme>): Lexeme | undefined => {
  const quote = text.charAt(index);
  if (quote === "`") {
    return readTemplate(text, index, found);
  }
  if (quote === '"') {
    return quoted(text, index, stringEnd(text, index + 1, quote), []);
  }
  const string =
    quote === "'" && !APOSTROPHE_AFTER.test(text.charAt(index - 1))
      ? quoted(text, index, stringEnd(text, index + 1, quote), [])
      : undefined;
  return string?.closed === true ? string : undefined;
};

/** A comment that ends at `close` plus the length of its end mark, or at the file end. */
const comment = (index: number, close: number, length: number, mark: number): Lexeme => ({
  kind: "comment",
  index,
  end: close === -1 ? length : close + mark,
  closed: mark === 0 || close !== -1,
  holes: [],
});

const quoted = (text: string, index: number, end: number, holes: ReadonlyArray<Range>): Lexeme => {
  const quote = text.charAt(index);
  return {
    kind: quote === "`" ? "template" : "string",
    index,
    end,
    closed: end > index + 1 && text.charAt(end - 1) === quote,
    holes,
  };
};

/** The index after the closing quote, or the index of the line end for an open string. */
const stringEnd = (text: string, from: number, quote: string): number => {
  for (let index = from; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\\") {
      index += 1;
    } else if (char === quote) {
      return index + 1;
    } else if (char === "\n") {
      return index;
    }
  }
  return text.length;
};

/** The template that starts at `index`. The lexemes in its holes go into `found`. */
const readTemplate = (text: string, index: number, found: Array<Lexeme>): Lexeme => {
  const holes: Array<Range> = [];
  for (let at = index + 1; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") {
      at += 1;
    } else if (char === "`") {
      return quoted(text, index, at + 1, holes);
    } else if (text.startsWith("${", at)) {
      const end = readExpression(text, at + 2, found);
      holes.push([at, end]);
      at = end - 1;
    }
  }
  return quoted(text, index, text.length, holes);
};

/** The index after the brace that closes a `${}` expression. Braces in its comments and literals do not count. */
const readExpression = (text: string, from: number, found: Array<Lexeme>): number => {
  let depth = 1;
  for (let index = from; index < text.length; index += 1) {
    const end = readLexeme(text, index, found);
    if (end === undefined) {
      depth += DEPTH[text.charAt(index)] ?? 0;
      if (depth === 0) {
        return index + 1;
      }
    } else {
      index = end - 1;
    }
  }
  return text.length;
};

/** The comments and literals of a file, also those in the holes of a template, by index. */
const lexemes = (text: string): ReadonlyArray<Lexeme> => {
  const found: Array<Lexeme> = [];
  for (let index = 0; index < text.length; index += 1) {
    index = (readLexeme(text, index, found) ?? index + 1) - 1;
  }
  return found.toSorted((a, b) => a.index - b.index);
};

/** The parts of a closed literal between its quotes and outside its holes. */
const staticRanges = (lexeme: Lexeme): ReadonlyArray<Range> => {
  const bounds = [lexeme.index + 1, ...lexeme.holes.flat(), lexeme.end - 1];
  return bounds.flatMap((from, at) =>
    at % 2 === 0 ? [[from, bounds[at + 1] ?? from] as const] : [],
  );
};

/** `text` with `fill` over each range. The ranges count from `offset` in the file. */
const blank = (text: string, ranges: ReadonlyArray<Range>, offset = 0, fill = " "): string => {
  const parts: Array<string> = [];
  let from = 0;
  for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const to = end - offset;
    const at = Math.max(from, start - offset);
    if (to > at) {
      parts.push(text.slice(from, at), fill.repeat(to - at));
      from = to;
    }
  }
  return [...parts, text.slice(from)].join("");
};

const isLiteral = (lexeme: Lexeme): boolean =>
  (lexeme.kind === "string" || lexeme.kind === "template") && lexeme.closed;

/** The text that a template glues to each side of a hole: the class characters up to a space or a quote. */
type Glue = { readonly hole: Range; readonly before: string; readonly after: string };

/** The content of a template with spaces for its holes. */
const staticContent = (text: string, template: Lexeme): string =>
  blank(text.slice(template.index + 1, template.end - 1), template.holes, template.index + 1);

const gluesOf = (text: string, template: Lexeme): ReadonlyArray<Glue> => {
  const content = staticContent(text, template);
  const offset = template.index + 1;
  return template.holes.map((hole) => ({
    hole,
    before: /[^\s"'`]*$/.exec(content.slice(0, hole[0] - offset))?.[0] ?? "",
    after: /^[^\s"'`]*/.exec(content.slice(hole[1] - offset))?.[0] ?? "",
  }));
};

/**
 * The content of a template. A hole becomes spaces. When a class continues after the hole, the
 * hole ends in a `$`, so `${variant}font-bold` is not the class `font-bold`.
 */
const templateText = (text: string, template: Lexeme): string =>
  blank(
    staticContent(text, template),
    gluesOf(text, template)
      .filter((glue) => glue.after !== "")
      .map((glue) => [glue.hole[1] - 1, glue.hole[1]] as const),
    template.index + 1,
    "$",
  );

/**
 * The closed string and template literals of a file, with their content. A literal in a hole is a
 * literal of its own, with the class text that the template glues to the hole, so
 * `hover:${"font-bold"}` reads as `hover:font-bold`.
 */
const stringLiterals = (text: string): ReadonlyArray<Lexeme & { readonly text: string }> => {
  const found = lexemes(text);
  const glues = found
    .filter((lexeme) => lexeme.kind === "template")
    .flatMap((template) => gluesOf(text, template));
  return found.filter(isLiteral).map((lexeme) => {
    const glue = glues.filter(({ hole }) => hole[0] < lexeme.index && lexeme.end <= hole[1]).at(-1);
    const content =
      lexeme.kind === "template"
        ? templateText(text, lexeme)
        : text.slice(lexeme.index + 1, lexeme.end - 1);
    return { ...lexeme, text: `${glue?.before ?? ""}${content}${glue?.after ?? ""}` };
  });
};

/**
 * The text with spaces for each comment and for the content of each literal, so a bracket or a
 * quote in them does not count. The code in the holes of a template stays. Each index stays the same.
 */
const withoutStrings = (text: string): string =>
  blank(
    text,
    lexemes(text).flatMap((lexeme) =>
      isLiteral(lexeme) ? staticRanges(lexeme) : [[lexeme.index, lexeme.end] as const],
    ),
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

/**
 * The ranges of the `className` attributes and the `cx()` calls of a file, and of its templates with
 * holes, by start.
 */
const classExpressions = (
  text: string,
): { readonly calls: ReadonlyArray<Range>; readonly templates: ReadonlyArray<Range> } => {
  const code = withoutStrings(text);
  const calls = [...code.matchAll(/className=(["{])|\bcx\(/g)].map((match) => {
    const open = match.index + match[0].length - 1;
    return match[1] === '"'
      ? ([match.index, code.indexOf('"', open + 1) + 1] as const)
      : ([match.index, closingIndex(code, open)] as const);
  });
  const templates = lexemes(text)
    .filter((lexeme) => lexeme.kind === "template" && lexeme.holes.length > 0)
    .map((lexeme) => [lexeme.index, lexeme.end] as const);
  return { calls, templates };
};

/**
 * The start of the class set of the literal at `index`: the outermost `className` or `cx()` around
 * it, else the outermost template around it, else the literal itself. A template gets the literals
 * of its holes, but a `cx()` call in a hole keeps its own set.
 */
const setStart = (
  { calls, templates }: ReturnType<typeof classExpressions>,
  index: number,
): number => {
  const around = ([from, to]: Range): boolean => from <= index && index < to;
  return calls.find(around)?.[0] ?? templates.find(around)?.[0] ?? index;
};

/** `focus:font-display` and `sm:font-bold` set the same property as `font-display` and `font-bold`. */
const withoutVariants = (classes: string): string =>
  classes
    .split(/\s+/)
    .map((token) => token.slice(token.lastIndexOf(":") + 1))
    .join(" ");

/**
 * When a literal applies: in each render, in some renders, or as one branch of a `?:` expression.
 * The two branches of one expression share `ternary`, and each render has exactly one of them.
 */
type Presence =
  | { readonly kind: "always" }
  | { readonly kind: "optional" }
  | { readonly kind: "branch"; readonly ternary: number };
type ClassLiteral = { readonly text: string; readonly presence: Presence };
type ClassSet = {
  readonly where: string;
  /** All literals, without variant prefixes. */
  readonly text: string;
  readonly literals: ReadonlyArray<ClassLiteral>;
};

/** The code that the operator checks read around a literal. A comment in it is spaces. */
const WINDOW = 200;

/** A literal after `&&`, `||`, `??`, `?` or `:` applies only in some renders. */
const isConditional = (code: string, index: number): boolean =>
  /(&&|\|\||\?|:)\s*$/.test(code.slice(Math.max(0, index - WINDOW), index));

/** A literal before or after `===`, `!==`, `==` or `!=` is a value to compare, not a class. */
const isCompared = (code: string, literal: Range): boolean =>
  /[=!]==?\s*$/.test(code.slice(Math.max(0, literal[0] - WINDOW), literal[0])) ||
  /^\s*[=!]==?/.test(code.slice(literal[1], literal[1] + WINDOW));

/**
 * The index of the bracket that encloses `index`, or -1 when `stop` matches a character between
 * them at the same depth. Brackets in comments and literals are spaces in `code`.
 */
const opener = (code: string, index: number, stop: RegExp): number => {
  let depth = 0;
  for (let at = index - 1; at >= 0; at -= 1) {
    const char = code.charAt(at);
    if (")]}".includes(char)) {
      depth += 1;
    } else if ("([{".includes(char)) {
      if (depth === 0) {
        return at;
      }
      depth -= 1;
    } else if (depth === 0 && stop.test(char)) {
      return -1;
    }
  }
  return -1;
};

/** A hole with a space, a line end or a backtick on each side. Glued text belongs to its classes. */
const isLoose = (text: string, [from, to]: Range): boolean =>
  /[\s`]/.test(text.charAt(from - 1)) && /[\s`]/.test(text.charAt(to));

type Hole = { readonly hole: Range; readonly template: Range };

/** The operators before a value that make it conditional or join it to other text. */
const JOINED = /[?:&|+]/;

/**
 * True when the code from `index` to `end` is in each render of its class set: it is a whole
 * argument of a `cx()` call, the whole value of a `className`, or the whole loose hole of a
 * template. The `cx()` call or the template must also be in each render, or be a class set of its
 * own outside each bracket. `stop` lists the operators before `index` that make the code
 * conditional.
 */
const isInEachRender = (
  text: string,
  code: string,
  holes: ReadonlyMap<number, Hole>,
  [index, end]: Range,
  stop: RegExp,
): boolean => {
  const open = opener(code, index, stop);
  const before = code.slice(Math.max(0, open - WINDOW), open);
  const after = code.slice(end);
  const hole = holes.get(open - 1);
  const call = /\bcx\s*$/.exec(before);
  const outer = (range: Range): boolean =>
    opener(code, range[0], /(?!)/) === -1 || isInEachRender(text, code, holes, range, JOINED);
  if (hole !== undefined) {
    return /^\s*\}/.test(after) && isLoose(text, hole.hole) && outer(hole.template);
  }
  if (code.charAt(open) === "(" && call !== null) {
    return /^\s*[,)]/.test(after) && outer([open - call[0].length, closingIndex(code, open)]);
  }
  return code.charAt(open) === "{" && before.endsWith("className=") && /^\s*\}/.test(after);
};

/**
 * The `?:` expressions in each render of their class set whose two branches are each one literal,
 * as the start of the first branch by the start of each branch. Each render has exactly one branch.
 * A branch with more code than its literal, as in `"a" + size`, stays optional.
 */
const ternaries = (
  text: string,
  code: string,
  literals: ReadonlyArray<Range>,
): ReadonlyMap<number, number> => {
  const ends = new Map(literals);
  const holes = new Map(
    lexemes(text).flatMap((lexeme) =>
      lexeme.holes.map(
        (hole) => [hole[0], { hole, template: [lexeme.index, lexeme.end] as const }] as const,
      ),
    ),
  );
  const pairs = new Map<number, number>();
  for (const [index, end] of literals) {
    const colon = /^\s*:\s*/.exec(code.slice(end))?.[0].length ?? 0;
    const secondEnd = colon > 0 ? ends.get(end + colon) : undefined;
    const question = /(?<![?.])\?\s*$/.exec(code.slice(Math.max(0, index - WINDOW), index));
    if (
      secondEnd !== undefined &&
      question !== null &&
      isInEachRender(text, code, holes, [index - question[0].length, secondEnd], /[?:]/)
    ) {
      pairs.set(index, index).set(end + colon, index);
    }
  }
  return pairs;
};

/**
 * The class sets of the source files, with their file and line. The string literals of one
 * `className` attribute, `cx()` call or template with holes form one set, because the element gets
 * them. A string literal outside such an expression forms a set alone. A compared value is no class.
 */
const classSetsOf = (text: string, name: string): ReadonlyArray<ClassSet> => {
  const code = withoutStrings(text);
  const expressions = classExpressions(text);
  const sets = new Map<number, Array<ClassLiteral>>();
  const matches = stringLiterals(text).filter(
    (literal) => !isCompared(code, [literal.index, literal.end]),
  );
  const branches = ternaries(
    text,
    code,
    matches.map((match) => [match.index, match.end] as const),
  );
  for (const match of matches) {
    const start = setStart(expressions, match.index);
    const ternary = branches.get(match.index);
    const presence: Presence =
      start === match.index || !isConditional(code, match.index)
        ? { kind: "always" }
        : ternary === undefined
          ? { kind: "optional" }
          : { kind: "branch", ternary };
    const literal = { text: match.text, presence };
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

/** A class that `archivoFaults` reads: the Archivo family, a weight, or a heading utility. */
const isWeightClass = (classes: string): boolean =>
  tokens(classes).some(
    ({ utility }) =>
      utility === "font-display" || OTHER_WEIGHT.test(utility) || isArchivoWeight(utility),
  );

/**
 * The renders of a class set. Each render has the literals that always apply and one branch of
 * each `?:` expression. Each combination of branches is checked alone and with each optional
 * literal. Two optional literals can exclude each other, so no render combines them. A `?:`
 * expression without a weight class does not change the result of `archivoFaults`, so the scan
 * adds only its first branch.
 */
const renders = (set: ClassSet): ReadonlyArray<string> => {
  const base: Array<string> = [];
  const optional: Array<string> = [];
  const branches = new Map<number, Array<string>>();
  for (const { text, presence } of set.literals) {
    if (presence.kind === "always") {
      base.push(text);
    } else if (presence.kind === "optional") {
      optional.push(text);
    } else {
      branches.set(presence.ternary, [...(branches.get(presence.ternary) ?? []), text]);
    }
  }
  return [...branches.values()]
    .map((options) => (options.some(isWeightClass) ? options : options.slice(0, 1)))
    .reduce<ReadonlyArray<ReadonlyArray<string>>>(
      (combined, options) => combined.flatMap((render) => options.map((text) => [...render, text])),
      [base],
    )
    .flatMap((render) => [render, ...optional.map((text) => [...render, text])])
    .map((render) => render.join(" "));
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

  it.each([
    ["a static score", undefined],
    ["an animated score", 0],
  ])("gives the suffix of %s no Archivo weight outside 700 to 800", (_name, animateFrom) => {
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(
        <LetterGrade score={78} bands={legacyScoreBands} suffix="/100" animateFrom={animateFrom} />,
      ),
      "text/html",
    );
    const suffix = [...doc.querySelectorAll(".text-score span")].find(
      (span) => span.textContent === "/100",
    );
    // Without a weight, the suffix inherits 800 from text-score. The suffix asks for 700.
    expect(suffix?.classList.contains("font-bold")).toBe(true);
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
    ["<p className={`font-display\n  font-semibold`} />", "600 on the next line of a template"],
    [
      '<p className={`font-display ${open ? "font-bold" : ""}\n  font-semibold`} />',
      "600 after an expression in a template over two lines",
    ],
    [
      '<p className={`font-display font-bold ${open ? "font-semibold" : ""}`} />',
      "600 in the expression of a template",
    ],
    [
      '// A `tick in a comment.\nconst a = `x`;\n<p className="font-display font-semibold" />',
      "600 after a backtick in a line comment",
    ],
    [
      '/* A `tick and a "quote. */\n<p className="font-display font-semibold" />',
      "600 after a backtick in a block comment",
    ],
    ["/* ` */ const cls = `font-display font-semibold`;", "600 after one backtick in a comment"],
    [
      'const slash = /[/*]/;\nconst cls = "font-display font-semibold";',
      "600 after a comment mark in a regular expression",
    ],
    [
      "const tick = '`';\nconst cls = \"font-display font-semibold\";",
      "600 after a backtick in a single-quoted string",
    ],
    [
      '<p>https://example.com <b className="font-display font-semibold" /></p>',
      "600 after a URL in JSX text",
    ],
    [
      '<p className={`font-display ${weight === "font-bold" ? "underline" : ""}`} />',
      "no weight, and 700 only in a comparison",
    ],
    [
      '<p className={`font-display ${active ? "hover:" : "focus:"}font-bold`} />',
      "700 only with a variant from the expression",
    ],
    [
      'const cls = `font-display font-bold ${open ? "font-semibold" : ""}`;',
      "600 in the expression of a template outside a className",
    ],
    [
      'const flags = [/* ` */ 1];\nconst heading = <p className="font-display font-semibold" />;',
      "600 after a backtick in a comment after a bracket",
    ],
    [
      '<p>Look at \'90s design: <b className="font-display font-semibold" /></p>',
      "600 after an apostrophe at the start of a word",
    ],
    [
      '<p className={`font-display ${weight === /* input */ "font-bold" ? "underline" : ""}`} />',
      "no weight, and 700 only in a comparison after a comment",
    ],
    ['<p className={`font-display hover:${"font-bold"}`} />', "700 only on hover from a hole"],
    [
      '<p className={cx("font-display", open ? "font-bold" : "font-semibold")} />',
      "600 in one branch of a condition",
    ],
    [
      '<p className={cx("font-display", open ? "font-bold" : weight)} />',
      "700 in one branch and code in the other",
    ],
    ['<p className={cx("font-display", weight ?? "font-bold")} />', "700 only without a weight"],
    [
      '<p className={cx("font-display", open ? "font-bold" : "font-extrabold" + size)} />',
      "a branch that continues after its literal",
    ],
    [
      '<p className={cx(open && "font-display", wide && "font-semibold")} />',
      "600 from a second condition",
    ],
    [
      '<p className={cx("font-display", a ? "" : b ? "font-bold" : "font-extrabold")} />',
      "no weight in the first branch of an outer condition",
    ],
    [
      '<p className={cx("font-display", enabled && (open ? "font-bold" : "font-extrabold"))} />',
      "a condition in an optional group",
    ],
    [
      '<p className={cx("font-display", weight ?? (open ? "font-bold" : "font-extrabold"))} />',
      "a condition after ??",
    ],
    [
      '<p className={cx("font-display", config?.choose(open ? "font-bold" : "font-extrabold"))} />',
      "a condition in the call of another function",
    ],
    [
      '<p className={cx("font-display", enabled && `${open ? "font-bold" : "font-extrabold"}`)} />',
      "a condition in an optional template",
    ],
    [
      '<p className={cx("font-display", (bold ? "font-bold" : "font-extrabold") + "-label")} />',
      "a condition with a suffix",
    ],
    [
      '<p className={`font-display ${active ? "hover:" : "focus:"}${bold ? "font-bold" : "font-extrabold"}`} />',
      "a condition glued to a variant from another hole",
    ],
    [
      '<p className={cx("font-display", enabled && cx(open ? "font-bold" : "font-extrabold"))} />',
      "a condition in an optional cx call",
    ],
    [
      '<p className={cx("font-display", `${open ? "font-bold" : "font-extrabold"}` + "-label")} />',
      "a condition in a template with a suffix",
    ],
    [
      '<p className={cx("font-display", "hover:" + `${open ? "font-bold" : "font-extrabold"}`)} />',
      "a condition in a template with a variant prefix",
    ],
    [
      '<p className={`font-display ${open ? "font-bold" : "font-extrabold", label}`} />',
      "a condition before a comma in a hole",
    ],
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
    ["<p className={`font-display\n  font-bold`} />", "700 on the next line of a template"],
    [
      '<p className={`font-display font-bold ${open ? "text-sm" : `text-${size}`}`} />',
      "700 with a template in the expression of a template",
    ],
    [
      '<p className={`font-display font-bold ${weight === "font-semibold" ? "underline" : ""}`} />',
      "700, and 600 only in a comparison",
    ],
    [
      'const html = `<h2 class="${cx("font-display", "font-bold")}">Hi</h2><p class="${cx("font-body", "font-normal")}">Body</p>`;',
      "two cx calls in one template",
    ],
    [
      '<p className={`font-display font-bold${active ? " underline" : ""}`} />',
      "700 before a hole that adds a class",
    ],
    [
      '<p className={cx(\n  // The `cx` call ends at the last )}, not here.\n  "font-display",\n  "font-bold",\n)} />',
      "700 after a bracket and a backtick in a comment",
    ],
    [
      '<p className={cx("font-display", open ? "font-bold" : "font-extrabold")} />',
      "a valid weight in each branch of a condition",
    ],
    [
      '<p className={`font-display ${open ? "font-bold" : "font-extrabold"}`} />',
      "a valid weight in each branch of a condition in a template",
    ],
    [
      '<p className={cx(\n  "font-display",\n  open\n    ? "font-bold text-sm"\n    : "font-extrabold",\n  wide && "underline",\n)} />',
      "a valid weight in each branch over more lines",
    ],
    [
      '<p className={cx(open && "font-display font-bold", !open && "font-normal")} />',
      "two optional literals that apply in other renders",
    ],
  ])("accepts %s (%s)", (source) => {
    expect(faults(source)).toEqual([]);
  });

  it("checks one render per optional literal, not each combination", () => {
    const flags = Array.from({ length: 16 }, (_, at) => `flag${at} && "font-bold"`).join(", ");
    const [set] = classSetsOf(`<p className={cx("font-display", ${flags})} />`, "case");
    expect(set === undefined ? [] : renders(set)).toHaveLength(17);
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
