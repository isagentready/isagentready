/**
 * Deliberate difference 13: the fix and verify texts of the checkpoint
 * catalog follow the data files of `priv/methodology`. The Elixir reference
 * holds the texts of the catalog at the time of the port. Each pair below is
 * a text of the reference and the current text of the data file. The test
 * puts the current text into the expected outputs: in a JSON value, in the
 * escaped text of the Markdown export, and in a code block of that export.
 * The inputs (the stored scans) stay as they are.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { isFields } from "../../src/values.ts";

/** The catalog texts that changed after the port: `[reference text, current text]`. */
const catalogTextUpdates: ReadonlyArray<readonly [string, string]> = [
  // ia.ai-crawler-directives, standards review of 2026-12-22.
  [
    "Find the rules in robots.txt that block AI user agents such as GPTBot, ClaudeBot and PerplexityBot.",
    "Find the rules in robots.txt that block AI search and user agents such as OAI-SearchBot, Claude-SearchBot, PerplexityBot and ChatGPT-User. A training opt-out for GPTBot or ClaudeBot does not affect this checkpoint.",
  ],
  [
    "User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /",
    "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Claude-SearchBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /",
  ],
  [
    "No Disallow: / rule applies to GPTBot, ClaudeBot or the * group",
    "No Disallow: / rule applies to OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Amazonbot or the * group",
  ],
  // The reference of checkpoint 1.2: the old OpenAI page returns 404.
  ["OpenAI GPTBot documentation", "OpenAI crawlers and user agents"],
  ["https://platform.openai.com/docs/bots/gptbot", "https://developers.openai.com/api/docs/bots"],
  // ia.robots-txt: Googlebot-Extended is not a crawler name.
  [
    "robots.txt is the universal standard for telling crawlers what they can access. AI crawlers like GPTBot, ClaudeBot and Googlebot-Extended check this file first before crawling your site.",
    "robots.txt is the universal standard for telling crawlers what they can access. AI crawlers like GPTBot, ClaudeBot and OAI-SearchBot check this file first before crawling your site.",
  ],
  // ia.meta-robots: no vendor documents a noai directive.
  [
    "Meta robots tags and X-Robots-Tag headers control per-page indexing. Restrictive directives like noindex or noai prevent AI systems from using your content.",
    "Meta robots tags and X-Robots-Tag headers control per-page indexing. Restrictive directives like noindex or nosnippet can keep your content out of search results and AI answers.",
  ],
];

/** The tokens that `escape/1` of `src/markdown.ts` escapes, in its order. */
const markdownTokens = ["\\", "`", "*", "_", "[", "]", "(", ")", "#", "<", ">", "|"];

const escaped = (text: string): string =>
  Arr.reduce(markdownTokens, text, (out, token) => Str.replaceAll(token, `\\${token}`)(out));

/** The lines of a code block of a fix step in the Markdown export. */
const codeLines = (code: string): string =>
  Arr.join(
    Arr.map(Str.split(code, "\n"), (line) => `       ${line}\n`),
    "",
  );

const updatedText = (text: string): string => {
  const whole = Arr.findFirst(catalogTextUpdates, ([from]) => from === text);
  if (whole._tag === "Some") {
    return whole.value[1];
  }
  return Arr.reduce(catalogTextUpdates, text, (out, [from, to]) =>
    Str.replaceAll(codeLines(from), codeLines(to))(Str.replaceAll(escaped(from), escaped(to))(out)),
  );
};

/** The keys that hold inputs of the oracle. Their texts stay as they are. */
const inputKeys: ReadonlySet<string> = new Set(["input", "left", "right"]);

/** The reference with the current catalog texts in each expected output. */
export const withCatalogUpdates = (value: unknown): unknown => {
  if (typeof value === "string") {
    return updatedText(value);
  }
  if (Arr.isArray(value)) {
    return Arr.map(value, withCatalogUpdates);
  }
  if (!isFields(value)) {
    return value;
  }
  return Rec.fromEntries(
    Arr.map(Rec.toEntries(value), ([key, item]) =>
      inputKeys.has(key) ? ([key, item] as const) : ([key, withCatalogUpdates(item)] as const),
    ),
  );
};
