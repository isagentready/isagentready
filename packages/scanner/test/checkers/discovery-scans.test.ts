// Scanner helpers of the discovery checker, against the Elixir regexes they
// replace. Each table row holds the answer of Elixir 1.20.5 for the input.
import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { legacyContentSignal } from "../../src/checkers/discovery/content-usage.ts";
import { tagTextContains } from "../../src/checkers/discovery/markup-scan.ts";
import { hasMarkdownLink, isObviousErrorDocument } from "../../src/checkers/discovery/text.ts";
import { checkMetaRobots } from "../../src/checkers/discovery/page-signals.ts";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";

// [input, `~r/\[[^\]]+\]\([^)]+\)/`]
const markdownLinkRows: ReadonlyArray<readonly [string, boolean]> = [
  ["][a]([a]( )](", true],
  [")([a](())[a a", true],
  [" []\n[]\n[a]( ()[\n](", true],
  ["[][a](]()\n[\n\n[](][]", true],
  [" [a]((()] \n]()", true],
  ["()[][a]([a](])()[[a]([a](a()", true],
  ["[[a](([]aaa((a()[a](", true],
  [" [a]([][a[]()", true],
  ["] [a](())", true],
  ["[a]([a]([])[a](][a]()))[[a](", true],
  ["[a]([[][a](()", true],
  ["[a]([\n[a](()[a](\n[a](", true],
  ["()[a) ](]\n)[a](", true],
  ["] [])[a](() [](", true],
  ["[a](](](()\n()[]\n() ", true],
  ["[a](a(", false],
  ["])\n]", false],
  ["](][]))[) ))", false],
  ["[])[)[", false],
  ["()]", false],
  ["\n", false],
  ["](()[", false],
  ["] ()[a](](", false],
  ["[a]([][a](([[a](", false],
  ["[]", false],
  ["a", false],
  ["[]][] ] ", false],
  [")[]()\n", false],
  ["[a](", false],
  ["[ )[]() ()]()", false],
];

// [input, the legacy `Content-Signal` regex of `legacy_content_signal?/1`]
const signalRows: ReadonlyArray<readonly [string, boolean]> = [
  ["content-signal:search=yes,,content-signal:\n", true],
  ["content-signal:\nsearch=yes,\ncontent-signal:, foo bar", true],
  ["content-signal:ai-input=yes\n\n=,", true],
  ["Content-Signal:xai-train=maybe ,search=yes,search=no", true],
  [
    "Content-Signal: search=no, x=foo barContent-Signal:content-signal:\tai-train=yesContent-Signal:",
    true,
  ],
  ["content-signal:search=yes,\r=xsearch=no\r", true],
  [
    "Content-Signal:\n\nsearch=yes, ai-train=maybeContent-Signal:content-signal:ai-input=yescontent-signal:",
    true,
  ],
  ["Content-Signal:x\r,ai-input=yes ,  \n\r", true],
  ["Content-Signal:\n\n\tsearch=no", true],
  ["content-signal:search=no\nsearch=yes,", true],
  ["Content-Signal:ai-input=yes,foo barxsearch=yes,\tai-train=maybe", true],
  ["Content-Signal:search=yes,\n\ncontent-signal:,  search=yes,ai-input=yes", true],
  ["content-signal:content-signal:content-signal:,search=yes,\r\n", true],
  ["Content-Signal:foo bar\n\n\nContent-Signal:\t,ai-input=yes\t\n\t\t", true],
  ["content-signal:ai-input=yes\nContent-Signal:", true],
  ["ai-train=maybe\n, \nsearch=no,  search=yes,=Content-Signal:\r", false],
  ["\rai-train=yesai-train=yessearch=nosearch=yes,\rai-train=maybe", false],
  [" \r\t, content-signal:\n\n\r=\n\nai-input=yes=content-signal:", false],
  ["foo barai-train=yes", false],
  ["\nsearch=yes,,ai-train=yes ", false],
  ["ai-train=maybeai-input=yesfoo barxcontent-signal:\n\rfoo barfoo barai-train=yes", false],
  [",Content-Signal:=", false],
  [",,Content-Signal:", false],
  ["\n\nai-train=yes \r", false],
  ["ai-input=yes\t,xsearch=yes,ai-train=maybeai-input=yessearch=no\r=\t", false],
  ["ai-train=maybeai-input=yescontent-signal:foo bar", false],
  ["search=nosearch=no", false],
  ["ai-train=maybe, , search=nox\t\txai-train=yes", false],
  ["search=yes,ai-train=maybe=, \t, , ", false],
  ["ai-train=maybe\t, \t\t , search=yes,Content-Signal:\n\nsearch=nox", false],
];

// [input, the soft-404 title or h1 pattern, `obvious_error_document?/1`]
const errorPageRows: ReadonlyArray<readonly [string, boolean, boolean]> = [
  ["<title>Docs</title>", false, false],
  ["<title>404</title>", true, true],
  ["<h1 class=x>Not Found</h1>", true, false],
  ["<title>ok</title><title>error</title>", false, true],
  ["<title<title>404</title>", true, true],
  ["<title>404", false, false],
  ["<title>404</b>", true, false],
  ["<x><h1>404</x>", true, false],
  ["<TITLE>NOT FOUND</TITLE>", true, true],
  ["<h1>a</h1><h1>b 404 c</h1>", true, false],
  ["  error: x", false, true],
  ["errors", false, false],
  ["404page", false, false],
  [" Not Found.", false, true],
  ['<title x=">">404</title>', true, true],
];

describe("scans of fetched bodies", () => {
  it.each(markdownLinkRows)("finds a Markdown link in %j as Elixir does", (input, expected) => {
    expect(hasMarkdownLink(input)).toBe(expected);
  });

  it.each(signalRows)("finds a legacy Content-Signal in %j as Elixir does", (input, expected) => {
    expect(legacyContentSignal(input)).toBe(expected);
  });

  it.each(errorPageRows)(
    "reads the error page signs of %j as Elixir does",
    (input, title, error) => {
      expect(tagTextContains(input, ["title", "h1"], ["404", "not found"], "")).toBe(title);
      expect(isObviousErrorDocument(input)).toBe(error);
    },
  );

  /**
   * `make(size)` builds an input that grows with `size`; the full size is 16
   * times `size`. The test builds each input before the measurement, so the
   * time ratio holds only the time of `read`, not the time to build and copy
   * a string of 2 MB.
   */
  const linear = (
    name: string,
    size: number,
    make: (size: number) => string,
    read: (input: string) => unknown,
  ): void => {
    it(
      `reads ${name} in linear time`,
      () => {
        expectLinearTime(size, make, read);
      },
      heavyTestTimeout,
    );
  };

  linear(
    "many meta tags without a closing sign",
    2_500,
    (size) => `${Str.repeat("<meta ", size)}>`,
    (html) => checkMetaRobots(html, {}),
  );
  linear(
    "many meta tags with a sign in a value",
    1_250,
    (size) => Str.repeat('<meta content="a>" ', size),
    (html) => checkMetaRobots(html, {}),
  );
  linear(
    "many link openings without a closing parenthesis",
    25_000,
    (size) => `#\n${Str.repeat("[a](", size)}`,
    hasMarkdownLink,
  );
  linear(
    "many Content-Signal lines without a comma",
    16_000,
    (size) => Str.repeat("content-signal:x\n", size),
    legacyContentSignal,
  );
});
