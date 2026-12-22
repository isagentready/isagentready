import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { trimTrailingSlashes } from "../src/text.ts";

describe("trimTrailingSlashes", () => {
  it("removes each trailing slash and keeps the others", () => {
    expect(trimTrailingSlashes("")).toBe("");
    expect(trimTrailingSlashes("///")).toBe("");
    expect(trimTrailingSlashes("/docs//")).toBe("/docs");
    expect(trimTrailingSlashes("/a//b")).toBe("/a//b");
  });

  it("reads a long run of slashes that does not end the value in linear time", () => {
    const value = `${Str.repeat("/", 2_000_000)}x`;
    const started = performance.now();
    expect(trimTrailingSlashes(value)).toBe(value);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
