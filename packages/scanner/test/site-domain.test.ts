import { describe, expect, it } from "@effect/vitest";
import { canonicalSiteDomain, siteDomain } from "../src/site-domain.ts";

describe("siteDomain", () => {
  it("removes each leading `www.` label, as `String.replace_leading/3`", () => {
    expect(siteDomain("example.org")).toBe("example.org");
    expect(siteDomain("www.example.org")).toBe("example.org");
    expect(siteDomain("www.www.www.example.org")).toBe("example.org");
  });

  it("keeps a `www` that is not a full leading label", () => {
    expect(siteDomain("www2.example.org")).toBe("www2.example.org");
    expect(siteDomain("shop.www.example.org")).toBe("shop.www.example.org");
    expect(siteDomain("wwwexample.org")).toBe("wwwexample.org");
  });

  it("leaves the case to the caller", () => {
    expect(siteDomain("WWW.Example.org")).toBe("WWW.Example.org");
  });
});

describe("canonicalSiteDomain", () => {
  it("downcases, strips leading `www.` labels, and strips one trailing dot", () => {
    expect(canonicalSiteDomain("WWW.Dotted.Example.")).toBe("dotted.example");
    expect(canonicalSiteDomain("Bücher.example。")).toBe("bücher.example");
    expect(canonicalSiteDomain("dotted.example..")).toBe("dotted.example.");
  });
});
