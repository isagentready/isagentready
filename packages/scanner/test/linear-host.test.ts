import { describe, expect, it } from "@effect/vitest";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";
import * as Str from "effect/String";
import { sameSite } from "../src/origin.ts";
import { trimTrailing, withoutBrackets } from "../src/text.ts";
import { parseUri } from "../src/uri.ts";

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
  it(
    "is read in linear time with a long run of brackets or dots inside",
    scalingTestOptions,
    () => {
      const inside = (character: string) => (size: number) => `a${Str.repeat(character, size)}b`;
      const site = (host: string) => sameSite(parseUri(`https://${host}/`), "https://a.b/");
      expectLinearTime(20_000, inside("]"), (host) => parseUri(`https://${host}/`));
      expectLinearTime(20_000, inside("]"), site);
      expectLinearTime(20_000, inside("."), site);
    },
  );
});
