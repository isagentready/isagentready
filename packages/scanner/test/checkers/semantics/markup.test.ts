import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Str from "effect/String";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";
import { makeMarkup } from "../../../src/checkers/semantics/markup.ts";

describe("makeMarkup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("finds nextGreater and nextQuote across monotonic, backward, and missing queries", () => {
    const html = `<html lang="en"><div data-x='1'>text</div>`;
    const markup = makeMarkup(html);
    expect(markup.nextGreater(-5)).toBe(15);
    expect(markup.nextGreater(0)).toBe(15);
    expect(markup.nextGreater(15)).toBe(15);
    expect(markup.nextGreater(16)).toBe(31);
    expect(markup.nextGreater(32)).toBe(41);
    expect(markup.nextGreater(42)).toBe(-1);
    // Backward query still finds the earlier delimiter.
    expect(markup.nextGreater(5)).toBe(15);

    expect(markup.nextQuote(-1)).toBe(11);
    expect(markup.nextQuote(11)).toBe(11);
    expect(markup.nextQuote(12)).toBe(14);
    expect(markup.nextQuote(15)).toBe(28);
    expect(markup.nextQuote(29)).toBe(30);
    expect(markup.nextQuote(31)).toBe(-1);
    expect(markup.nextQuote(12)).toBe(14);

    const empty = makeMarkup("");
    expect(empty.nextGreater(0)).toBe(-1);
    expect(empty.nextQuote(0)).toBe(-1);
  });

  it("does not allocate Int32Array position tables on forward-only scans", () => {
    const html = `<html lang="en">${Str.repeat("<p>hello</p>", 100)}</html>`;
    const int32Spy = vi.spyOn(globalThis, "Int32Array");
    const markup = makeMarkup(html);
    expect(markup.nextGreater(0)).toBe(15);
    expect(markup.nextQuote(0)).toBe(11);
    expect(int32Spy).not.toHaveBeenCalled();
  });

  it("bounds repeated descending misses with at most two regex searches", () => {
    const markup = makeMarkup(Str.repeat("plain ", 20));
    const execSpy = vi.spyOn(RegExp.prototype, "exec");
    for (let index = 100; index >= 0; index -= 5) {
      expect(markup.nextQuote(index)).toBe(-1);
    }
    expect(execSpy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("answers descending misses for both quotes and closing brackets", () => {
    const html = Str.repeat("a", 64);
    const markup = makeMarkup(html);
    for (let index = html.length - 1; index >= 0; index -= 1) {
      expect(markup.nextQuote(index)).toBe(-1);
      expect(markup.nextGreater(index)).toBe(-1);
    }
  });

  it(
    "answers descending misses and dense multi-pass lookups in linear time",
    scalingTestOptions,
    () => {
      expectLinearTime(
        2_000,
        (size) => Str.repeat("a", size),
        (html) => {
          const markup = makeMarkup(html);
          for (let index = html.length - 1; index >= 0; index -= 1) {
            markup.nextQuote(index);
            markup.nextGreater(index);
          }
        },
      );
      expectLinearTime(
        2_000,
        (size) => Str.repeat('<a href="x">', size),
        (html) => {
          const markup = makeMarkup(html);
          // First pass forward, second pass forward from 0 (reversing at pass boundary), third pass reverse.
          for (let index = 0; index < html.length; index += 1) {
            markup.nextGreater(index);
            markup.nextQuote(index);
          }
          for (let index = 0; index < html.length; index += 1) {
            markup.nextGreater(index);
            markup.nextQuote(index);
          }
          for (let index = html.length - 1; index >= 0; index -= 1) {
            markup.nextGreater(index);
            markup.nextQuote(index);
          }
        },
      );
    },
  );
});
