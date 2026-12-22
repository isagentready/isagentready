import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { sameSite } from "../src/origin.ts";
import { trimTrailing, withoutBrackets } from "../src/text.ts";
import { parseUri } from "../src/uri.ts";

const elapsed = (run: () => void): number => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

describe("the host of a URL", () => {
  it("has no brackets and no dots at its end", () => {
    expect(trimTrailing("example.com..", ".")).toBe("example.com");
    expect(trimTrailing("...", ".")).toBe("");
    expect(trimTrailing("a..b", ".")).toBe("a..b");
    expect(withoutBrackets("[::1]")).toBe("::1");
    expect(withoutBrackets("[[::1]]")).toBe("::1");
    expect(withoutBrackets("a]b")).toBe("a]b");
    expect(parseUri("http://[::1]:80/").host).toBe("::1");
    expect(sameSite("https://example.com./", "https://docs.example.com/")).toBe(true);
  });

  // A regex such as `/\.+$/` takes quadratic time on these values.
  it("is read in linear time with a long run of brackets or dots inside", () => {
    const brackets = `a${Str.repeat("]", 300_000)}b`;
    const dots = `a${Str.repeat(".", 300_000)}b`;
    expect(
      elapsed(() => {
        expect(parseUri(`https://${brackets}/`).host).toBe(brackets);
        expect(sameSite(`https://${dots}/`, "https://a.b/")).toBe(false);
      }),
    ).toBeLessThan(5_000);
  });
});
