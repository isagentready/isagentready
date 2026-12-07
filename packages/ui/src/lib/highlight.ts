/**
 * Syntax highlighting with the token classes of Makeup (the Pygments short names), so the code
 * block keeps the theme of `.code-block` in the styles. Each language has a small lexer: a list
 * of rules that the lexer tries in order at each position.
 */

type Token = {
  readonly kind: string | null;
  readonly text: string;
  readonly group?: number;
};

export type HighlightLanguage =
  | "elixir"
  | "heex"
  | "html"
  | "json"
  | "javascript"
  | "typescript"
  | "python"
  | "yaml"
  | "plain";

type Rule = readonly [kind: string, pattern: RegExp];

const sticky = (rules: ReadonlyArray<readonly [string, string]>): ReadonlyArray<Rule> =>
  rules.map(([kind, source]) => [kind, new RegExp(source, "y")] as const);

const whitespace: readonly [string, string] = ["w", String.raw`\s+`];

const jsonRules = sticky([
  whitespace,
  ["nt", String.raw`"(?:[^"\\]|\\.)*"(?=\s*:)`],
  ["s2", String.raw`"(?:[^"\\]|\\.)*"`],
  ["m", String.raw`-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?`],
  ["kc", String.raw`\b(?:true|false|null)\b`],
  ["p", String.raw`[{}\[\],:]`],
]);

/** HTML outside a tag: comments, doctypes, tag starts and text. */
const htmlTextRules = sticky([
  ["c", String.raw`<!--[\s\S]*?-->`],
  ["cp", String.raw`<![^>]*>`],
  ["p", String.raw`<\/?`],
  ["s", String.raw`[^<]+`],
]);

/** HTML inside a tag: the name, the attributes and the end of the tag. */
const htmlTagRules = sticky([
  whitespace,
  ["p", String.raw`\/?>`],
  ["nf", String.raw`(?<=<\/?)\.[\w.]+`],
  ["ss", String.raw`(?<=<\/?):\w+`],
  ["nt", String.raw`(?<=<\/?)[\w-]+`],
  ["na", String.raw`[\w:.@?-]+`],
  ["o", String.raw`=`],
  ["s", String.raw`"[^"]*"|'[^'\s]*'?|[^\s>]+`],
]);

/**
 * Makeup marks the white space after a doctype or a self-closing tag as white space, not text.
 */
const htmlText = (raw: Token, previous: Token | undefined): Token => {
  const afterVoid = previous?.kind === "cp" || previous?.text === "/>";
  return raw.kind === "s" && afterVoid && raw.text.trim() === "" ? { ...raw, kind: "w" } : raw;
};

/** Splits HTML into tokens. Each tag start and its end form one delimiter pair. */
const highlightHtml = (code: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = [];
  let inTag = false;
  let groups = 0;
  for (let position = 0; position < code.length;) {
    const token = htmlText(
      nextToken(inTag ? htmlTagRules : htmlTextRules, code, position),
      tokens.at(-1),
    );
    const delimiter = token.kind === "p";
    groups += delimiter && !inTag ? 1 : 0;
    tokens.push(delimiter ? { ...token, group: groups } : token);
    inTag = delimiter ? !inTag : inTag;
    position += token.text.length;
  }
  return tokens;
};

const javascriptRules = sticky([
  whitespace,
  ["c1", String.raw`\/\/[^\n]*`],
  ["cm", String.raw`\/\*[\s\S]*?\*\/`],
  ["s2", String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60`],
  [
    "kd",
    String.raw`\b(?:const|let|var|function|class|async|await|export|import|from|return|new|if|else|for|of|in|while|typeof|interface|type)\b`,
  ],
  ["kc", String.raw`\b(?:true|false|null|undefined|this)\b`],
  ["m", String.raw`\d+(?:\.\d+)?`],
  ["nf", String.raw`[A-Za-z_$][\w$]*(?=\()`],
  ["n", String.raw`[A-Za-z_$][\w$]*`],
  ["o", String.raw`=>|[=+\-*/%!<>&|?:]+`],
  ["p", String.raw`[{}()\[\];,.]`],
]);

const elixirRules = sticky([
  whitespace,
  ["c1", String.raw`#[^\n]*`],
  ["sx", String.raw`~[a-zA-Z]\([^)]*\)[a-z]*`],
  ["s", String.raw`"(?:[^"\\]|\\.)*"`],
  ["ni", String.raw`&\d+`],
  ["ss", String.raw`:[a-z_][\w?!]*`],
  ["na", String.raw`@[a-z_]\w*`],
  ["kd", String.raw`\b(?:defmodule|defp|def|defmacro)\b`],
  ["kn", String.raw`\b(?:alias|import|require|use)\b`],
  ["ss", String.raw`[a-z_][\w?!]*(?=:\s)`],
  ["ow", String.raw`\b(?:when|and|or|not|in)\b`],
  ["k", String.raw`\b(?:do|end|fn|with|case|cond|if|else|unless)\b`],
  ["no", String.raw`\b(?:true|false|nil)\b`],
  ["nc", String.raw`[A-Z]\w*(?:\.[A-Z]\w*)*`],
  ["mi", String.raw`\d[\d_]*`],
  ["c", String.raw`_\w*`],
  ["n", String.raw`[a-z_][\w?!]*`],
  ["p", String.raw`%\{`],
  ["o", String.raw`\|>|->|<-|=>|<>|>=|<=|[=+\-*/<>!&|^%.]`],
  ["p", String.raw`[{}()\[\],:]`],
]);

const lexers: Readonly<Partial<Record<HighlightLanguage, ReadonlyArray<Rule>>>> = {
  json: jsonRules,
  javascript: javascriptRules,
  typescript: javascriptRules,
  elixir: elixirRules,
};

const nextToken = (rules: ReadonlyArray<Rule>, code: string, position: number): Token => {
  for (const [kind, pattern] of rules) {
    pattern.lastIndex = position;
    const match = pattern.exec(code);
    if (match !== null && match[0] !== "") {
      return { kind: kind === "" ? null : kind, text: match[0] };
    }
  }
  return { kind: "err", text: code.charAt(position) };
};

const opening = new Set(["(", "[", "{", "%{", "do", "fn"]);
const closing: Readonly<Record<string, ReadonlyArray<string>>> = {
  ")": ["("],
  "]": ["["],
  "}": ["{", "%{"],
  end: ["do", "fn"],
};

/** A name after `def` or `defp` becomes a function name. */
const functionName = (token: Token, previous: Token | undefined): Token =>
  token.kind === "n" && previous?.kind === "kd" && previous.text !== "defmodule"
    ? { ...token, kind: "nf" }
    : token;

type Pairs = {
  readonly stack: Array<{ readonly text: string; readonly group: number }>;
  groups: number;
};

/** The token with the pair number of its delimiter, when it opens or closes a pair. */
const paired = (token: Token, pairs: Pairs): Token => {
  if (opening.has(token.text)) {
    pairs.groups += 1;
    pairs.stack.push({ text: token.text, group: pairs.groups });
    return { ...token, group: pairs.groups };
  }
  const top = pairs.stack.at(-1);
  if (top !== undefined && (closing[token.text] ?? []).includes(top.text)) {
    pairs.stack.pop();
    return { ...token, group: top.group };
  }
  return token;
};

/**
 * Adds the pair number of matching delimiters (`(` and `)`, `do` and `end`), as Makeup does
 * with `data-group-id`. A name after `def` or `defp` becomes a function name.
 */
const annotate = (tokens: ReadonlyArray<Token>): ReadonlyArray<Token> => {
  const pairs: Pairs = { stack: [], groups: 0 };
  let previous: Token | undefined;
  return tokens.map((token) => {
    const named = functionName(token, previous);
    previous = token.kind === "w" ? previous : named;
    return token.kind === "p" || token.kind === "k" ? paired(named, pairs) : named;
  });
};

/** Splits code into tokens. A language without a lexer gives one plain token. */
export const highlight = (code: string, language: HighlightLanguage): ReadonlyArray<Token> => {
  if (language === "html" || language === "heex") {
    return highlightHtml(code);
  }
  const rules = lexers[language];
  if (rules === undefined) {
    return [{ kind: null, text: code }];
  }
  const tokens: Array<Token> = [];
  for (let position = 0; position < code.length;) {
    const token = nextToken(rules, code, position);
    tokens.push(token);
    position += token.text.length;
  }
  return language === "elixir" ? annotate(tokens) : tokens;
};
