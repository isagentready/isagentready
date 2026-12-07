/**
 * The body scans must stay linear: a synchronous regex blocks the event
 * loop, so the checker budget cannot stop it. Each input below takes
 * quadratic time with the regex of the Elixir scanner.
 */
import { describe, expect, it } from "@effect/vitest";
import { trim } from "../src/elixir.ts";
import { parseRobotsRecord, visibleText } from "../src/helpers.ts";
import { jsonLdScripts } from "../src/html-metadata.ts";
import { detectWaf } from "../src/waf.ts";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { repeat } from "./support/text.ts";

describe("linear body scans", () => {
  it(
    "removes scripts and tags without an end tag in linear time",
    () => {
      expectLinearTime(12_500, (size) => repeat("<script x", size), visibleText);
      expectLinearTime(12_500, (size) => repeat("<a", size), visibleText);
    },
    heavyTestTimeout,
  );

  it(
    "finds JSON-LD scripts in linear time",
    () => {
      expectLinearTime(
        6_250,
        (size) => repeat(`<script type="application/ld+json">{}`, size),
        jsonLdScripts,
      );
      expectLinearTime(6_250, (size) => `${repeat("<script ", size)}>`, jsonLdScripts);
      // Many tags without the type attribute, each with its own `>`.
      expectLinearTime(12_500, (size) => repeat("<script a>x", size), jsonLdScripts);
    },
    heavyTestTimeout,
  );

  it(
    "checks the challenge titles in linear time",
    () => {
      expectLinearTime(
        12_500,
        (size) => ({ status: 200, headers: {}, body: `${repeat("<title ", size)}>` }),
        detectWaf,
      );
    },
    heavyTestTimeout,
  );

  it(
    "trims and reads a robots record with a long inner space run in linear time",
    () => {
      const line = (size: number): string => `Disallow: /a${repeat(" ", size)}b`;
      expectLinearTime(25_000, line, trim);
      expectLinearTime(25_000, line, parseRobotsRecord);
      expect(parseRobotsRecord("Allow: /x \r")).toEqual({
        kind: "record",
        label: "allow",
        value: "/x",
      });
      expect(parseRobotsRecord("Allow: /x\ny").kind).toBe("invalid");
    },
    heavyTestTimeout,
  );

  it("keeps the regex matches", () => {
    expect(visibleText("a<script>1</script>b<SCRIPT x>2</script>c<script>d")).toBe("a b c d");
    expect(
      jsonLdScripts(`<script>x</script><script data-a type='application/ld+json' b>[1]</script>`),
    ).toEqual(["[1]"]);
  });
});
