/**
 * The semantics checker on hostile pages: each page shape runs at size n and
 * at size 16n, with the time check of `lib/test-support/src/scaling.ts` (the CPU time of
 * the thread, the fastest of several runs, bound 100; linear gives 16 to 40,
 * quadratic about 256). The Elixir checker took up to 55 seconds on a
 * recorded page of 840 KB, because it built all element contexts again for
 * each visited element.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { repeat } from "../support/text.ts";

const expectLinear = (size: number, page: (size: number) => string): void =>
  expectLinearTime(size, page, checkSemantics);

const many = (size: number, part: (index: number) => string): string =>
  Arr.join(Arr.makeBy(size, part), "");

describe("the semantics checker scales linearly", () => {
  it(
    "links with nested text",
    () =>
      expectLinear(200, (size) =>
        many(size, (index) => `<a href="/p${index}"><span><b>Page ${index}</b></span></a>`),
      ),
    heavyTestTimeout,
  );

  it(
    "links that reference one large element with aria-labelledby",
    () =>
      expectLinear(
        200,
        (size) =>
          `<section id="t"><button aria-labelledby="u">b</button>${repeat("word ", size * 5)}</section><span id="u">U</span>` +
          many(size, (index) => `<a href="/x" id="l${index}" aria-labelledby="t">x</a>`) +
          `<span aria-labelledby="${Arr.join(
            Arr.makeBy(size, (index) => `l${index}`),
            " ",
          )}">r</span>`,
      ),
    heavyTestTimeout,
  );

  it(
    "a chain of aria-labelledby references",
    () =>
      expectLinear(
        200,
        (size) =>
          `<main>${many(size, (index) => `<button id="c${index}" aria-labelledby="c${index + 1}">b${index}</button>`)}${many(50, (index) => `<nav id="n${index}" aria-labelledby="c0 n${(index + 1) % 50}">x</nav>`)}</main>`,
      ),
    heavyTestTimeout,
  );

  it(
    "nested landmarks",
    () =>
      expectLinear(
        200,
        (size) => `${repeat("<nav><section>", size)}text${repeat("</section></nav>", size)}`,
      ),
    heavyTestTimeout,
  );

  it(
    "nested labels with form controls",
    () =>
      expectLinear(
        200,
        (size) => `${repeat("<label>a", size)}<input type=text>${repeat("</label>", size)}`,
      ),
    heavyTestTimeout,
  );

  it(
    "form fields with explicit labels",
    () =>
      expectLinear(200, (size) =>
        many(
          size,
          (index) =>
            `<label for="f${index}">Field</label><input id="f${index}" name="f${index}" autocomplete="email">`,
        ),
      ),
    heavyTestTimeout,
  );

  it(
    "headings and images",
    () =>
      expectLinear(200, (size) =>
        many(size, (index) => `<h2>Heading ${index}</h2><img src="${index}.png" alt="a">`),
      ),
    heavyTestTimeout,
  );

  it(
    "open tags without an end (raw page scans)",
    () =>
      expectLinear(500, (size) =>
        repeat(
          '<div onclick="x" <a href=1 <div aria-hidden="true" <button <title <x-y aria-expanded="',
          size,
        ),
      ),
    heavyTestTimeout,
  );
});

describe("the semantics checker on repeated references", () => {
  it(
    "aria-labelledby that repeats one id many times",
    () => {
      const size = 32_000;
      const entry = checkSemantics(
        `<header>H</header><main>M</main><div id="t">${repeat("x", size)}</div><nav aria-labelledby="${repeat("t ", size)}">nav</nav><nav aria-label="Other">n</nav>`,
      ).checkpoints;
      expect(entry).toHaveLength(14);
    },
    heavyTestTimeout,
  );

  it(
    "many aria-labelledby words on an element with many attributes",
    () =>
      expectLinear(
        250,
        (size) =>
          `<nav aria-labelledby="${repeat("a ", size)}" ${Arr.join(
            Arr.makeBy(size, (index) => `x${index}`),
            " ",
          )}>text</nav>`,
      ),
    heavyTestTimeout,
  );

  it(
    "many landmarks with one large label",
    () =>
      expectLinear(
        125,
        (size) =>
          `<div id="big">${repeat("word ", size)}</div>${repeat('<nav aria-labelledby="big">x</nav>', size)}`,
      ),
    heavyTestTimeout,
  );

  it(
    "many named elements in one link, each labelled by one large element",
    () => {
      const size = 20_000;
      const entry = checkSemantics(
        `<div id="t">${repeat("word ", size)}</div><a href="/x">${repeat('<button aria-labelledby="t">b</button>', size)}</a>`,
      ).checkpoints;
      expect(entry).toHaveLength(14);
    },
    heavyTestTimeout,
  );
});

describe("the semantics checker on deep input", () => {
  it(
    "checks a page with 100,000 nested elements",
    () => {
      const result = checkSemantics(
        `<html lang="en"><body>${repeat("<div><nav><label>", 33_334)}<a href="/x" aria-label="Read more">x</a><input type="text"></body></html>`,
      );
      expect(result.checkpoints).toHaveLength(14);
    },
    heavyTestTimeout,
  );
});
