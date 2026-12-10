import { describe, expect, it } from "vite-plus/test";
import { extractDomain } from "../src/hooks/favicon.ts";

describe("extractDomain", () => {
  it("removes each leading `www.` label, as the scan API does", () => {
    expect(extractDomain("www.www.example.org")).toBe("example.org");
    expect(extractDomain("https://www.example.org/x")).toBe("example.org");
    expect(extractDomain("www2.example.org")).toBe("www2.example.org");
  });
});
