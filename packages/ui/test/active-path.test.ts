import { describe, expect, it } from "vite-plus/test";
import { activePath } from "../src/layout/site-config.ts";

describe("the active navigation item", () => {
  it.each([
    ["/en/", "/", true],
    ["/en/", "/scan", true],
    ["/en/", "/scan/example.com", true],
    ["/en/", "/scanner-identity", false],
    ["/en/tools", "/tools/robots-txt-tester", true],
    ["/en/tools", "/blog", false],
  ])("compares %s with %s", (path, current, active) => {
    expect(activePath(path, current)).toBe(active);
  });
});
