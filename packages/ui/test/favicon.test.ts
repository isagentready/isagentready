import { describe, expect, it } from "vite-plus/test";
import { extractDomain } from "../src/hooks/favicon.ts";

describe("extractDomain", () => {
  it("removes each leading `www.` label, as the scan API does", () => {
    expect(extractDomain("www.www.example.org")).toBe("example.org");
    expect(extractDomain("https://www.example.org/x")).toBe("example.org");
    expect(extractDomain("www2.example.org")).toBe("www2.example.org");
  });

  it("keeps the Unicode form in downcase for internationalized domains", () => {
    expect(extractDomain("https://Bücher.example")).toBe("bücher.example");
    expect(extractDomain("https://WWW.www.Bücher.example/path")).toBe("bücher.example");
    expect(extractDomain("https://ΟΔΟΣ.example")).toBe("οδοσ.example");
    expect(extractDomain("https://bücher.рф")).toBe("bücher.рф");
    expect(extractDomain("https://example.भारत")).toBe("example.भारत");
    expect(extractDomain("https://l·l.example")).toBe("l·l.example");
    expect(extractDomain("https://shop.example。com")).toBe("shop.example。com");
    expect(extractDomain("https://bücher。example")).toBe("bücher。example");
    expect(extractDomain("https://%65xample.com")).toBe("example.com");
    expect(extractDomain("https://b%C3%BCcher.example")).toBe("bücher.example");
    expect(extractDomain("https://user:pass@Bücher.example:8443/path?a=1#h")).toBe(
      "bücher.example",
    );
    expect(extractDomain("https://bücher.example.")).toBe("bücher.example");
  });

  it("returns null for invalid, local, or incomplete inputs", () => {
    expect(extractDomain("")).toBeNull();
    expect(extractDomain("localhost")).toBeNull();
    expect(extractDomain("127.0.0.1")).toBeNull();
    expect(extractDomain("https://[::1]/")).toBeNull();
    expect(extractDomain("example.c")).toBeNull();
    expect(extractDomain("https://exa\tmple.com")).toBeNull();
    expect(extractDomain("https://a..b.example")).toBeNull();
  });
});
