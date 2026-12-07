/** The target cases of `robots_tester_test.exs` (`parse_target/1`), plus the scan URL format rules. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { InvalidTarget } from "../src/Errors.ts";
import { isScanUrlFormat, parseTarget } from "../src/Target.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import { heavyTestTimeout } from "@isagentready/test-support/scaling";

describe("parseTarget", () => {
  it.effect("normalizes a bare domain to an https origin without www", () =>
    Effect.gen(function* () {
      expect(yield* parseTarget("www.example.com")).toMatchObject({
        origin: "https://www.example.com",
        domain: "example.com",
        path: null,
      });
    }),
  );

  it.effect("keeps the fetched host with www for display", () =>
    Effect.gen(function* () {
      expect(yield* parseTarget("https://WWW.Example.com/")).toMatchObject({
        host: "www.example.com",
        domain: "example.com",
      });
      expect((yield* parseTarget("example.com")).host).toBe("example.com");
    }),
  );

  it.effect("keeps the path from a full URL", () =>
    Effect.gen(function* () {
      expect(yield* parseTarget("https://example.com/blog?page=2")).toEqual({
        url: "https://example.com/blog?page=2",
        origin: "https://example.com",
        host: "example.com",
        domain: "example.com",
        path: "/blog?page=2",
      });
    }),
  );

  it.effect("adds a scheme when a URL appears only later in the input", () =>
    Effect.gen(function* () {
      expect((yield* parseTarget("example.com/?next=https://other.example")).url).toBe(
        "https://example.com/?next=https://other.example",
      );
    }),
  );

  it.effect("rejects empty, non-http, local and non-string input", () =>
    Effect.gen(function* () {
      for (const input of ["", "ftp://example.com", "localhost", "  ", null, 42]) {
        expect(yield* Effect.flip(parseTarget(input))).toEqual(new InvalidTarget());
      }
    }),
  );
});

describe("isScanUrlFormat", () => {
  it("refuses a private IP literal and accepts a public one", () => {
    expect(isScanUrlFormat("127.0.0.1")).toBe(false);
    expect(isScanUrlFormat("http://10.1.2.3/x")).toBe(false);
    expect(isScanUrlFormat("[::1]")).toBe(false);
    expect(isScanUrlFormat("8.8.8.8")).toBe(true);
  });

  it(
    "refuses a field over 64 KiB before it trims it",
    () => {
      const huge = `example.com${Str.repeat(" ", 32_000_000)}`;
      // An absolute cap: the field must be refused before a trim, so the work
      // must not depend on the 32 MB of input at all.
      const start = cpuNow();
      expect(isScanUrlFormat(huge)).toBe(false);
      expect(Effect.runSync(Effect.flip(parseTarget(huge)))).toEqual(new InvalidTarget());
      expect(cpuNow() - start).toBeLessThan(200);
      expect(isScanUrlFormat(`example.com${Str.repeat(" ", 60_000)}`)).toBe(true);
    },
    heavyTestTimeout,
  );

  it("refuses input over 2048 bytes", () => {
    expect(isScanUrlFormat(`example.com/${Str.repeat("a", 2036)}`)).toBe(true);
    expect(isScanUrlFormat(`example.com/${Str.repeat("a", 2037)}`)).toBe(false);
  });

  it("refuses a private literal with credentials, a bad port or a space in the path", () => {
    expect(isScanUrlFormat("https://user@127.0.0.1/")).toBe(false);
    expect(isScanUrlFormat("https://127.0.0.1:0/")).toBe(false);
    expect(isScanUrlFormat("127.0.0.1/a b")).toBe(false);
    expect(isScanUrlFormat("https://user@8.8.8.8:0/a b")).toBe(true);
  });
});
